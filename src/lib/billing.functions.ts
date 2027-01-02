import { APP_URL } from "@/lib/app-url";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { STUDIO_PLANS } from "@/lib/studio-plans";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const createStripeCreditTopupCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ amount: z.number().min(0.5).max(100000) }).parse(input))
  .handler(async ({ data, context }) => {
    const stripeKey = process.env["STRIPE_SECRET_KEY"]?.trim();
    const appUrl = APP_URL;
    if (!stripeKey || !appUrl) {
      throw new Error("Stripe top-ups are not configured. Add STRIPE_SECRET_KEY and APP_URL to the server environment.");
    }
    const baseUrl = new URL(appUrl);
    if (baseUrl.protocol !== "https:") throw new Error("APP_URL must use HTTPS.");
    const { data: orderData, error: orderError } = await context.supabase.rpc("create_credit_topup_order", {
      p_provider: "stripe",
      p_currency: "USD",
      p_amount: data.amount,
      p_payment_reference: "",
      p_payment_note: "",
    });
    if (orderError) throw new Error(orderError.message);
    const order = orderData as unknown as { id: string; credits: number; amount: number };
    const amountMinor = Math.round(Number(order.amount) * 100);
    if (!order.id || !Number.isSafeInteger(amountMinor) || amountMinor < 50) {
      throw new Error("Stripe checkout requires a valid top-up amount of at least $0.50.");
    }

    const form = new URLSearchParams();
    form.set("mode", "payment");
    form.set("success_url", baseUrl.origin + "/earn?topup=success&session_id={CHECKOUT_SESSION_ID}");
    form.set("cancel_url", baseUrl.origin + "/earn?topup=cancelled");
    form.set("client_reference_id", context.userId);
    form.set("line_items[0][price_data][currency]", "usd");
    form.set("line_items[0][price_data][unit_amount]", String(amountMinor));
    form.set("line_items[0][price_data][product_data][name]", "ExpertsTeam AI credits");
    form.set("line_items[0][quantity]", "1");
    form.set("metadata[order_id]", order.id);
    form.set("metadata[user_id]", context.userId);
    form.set("metadata[credits]", String(order.credits));

    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + stripeKey,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    const session = (await response.json().catch(() => null)) as { id?: string; url?: string; error?: { message?: string } } | null;
    if (!response.ok || !session?.id || !session.url) {
      await supabaseAdmin.from("credit_topup_orders").update({ status: "rejected", updated_at: new Date().toISOString() }).eq("id", order.id);
      throw new Error(session?.error?.message || "Stripe could not create a checkout session.");
    }
    const checkoutUrl = new URL(session.url);
    if (checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "checkout.stripe.com") {
      await supabaseAdmin.from("credit_topup_orders").update({ status: "rejected", updated_at: new Date().toISOString() }).eq("id", order.id);
      throw new Error("Stripe returned an untrusted checkout URL.");
    }
    const { error: updateError } = await supabaseAdmin
      .from("credit_topup_orders")
      .update({
        checkout_url: checkoutUrl.toString(),
        stripe_checkout_session_id: session.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .eq("user_id", context.userId);
    if (updateError) throw new Error("Checkout was created but the top-up order could not be linked. Contact support before paying.");
    return { checkoutUrl: checkoutUrl.toString(), orderId: order.id, credits: order.credits };
  });

export const createFlutterwaveStudioCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ planCode: z.enum(["starter", "pro"]) }).parse(input))
  .handler(async ({ data, context }) => {
    const secretKey = process.env["FLW_SECRET_KEY"]?.trim();
    const appUrl = APP_URL;
    const email = typeof context.claims["email"] === "string" ? context.claims["email"] : "";
    if (!secretKey || !appUrl) {
      throw new Error("Rwanda checkout is not configured yet. Add FLW_SECRET_KEY and APP_URL to the server environment.");
    }
    if (!email) throw new Error("Your account needs a verified email address before checkout.");

    const baseUrl = new URL(appUrl);
    if (baseUrl.protocol !== "https:") throw new Error("APP_URL must use HTTPS.");

    const { data: orderData, error: orderError } = await context.supabase.rpc("create_studio_subscription_order", {
      p_plan_code: data.planCode,
    });
    if (orderError) throw new Error(orderError.message);
    const order = orderData as unknown as {
      id: string; plan_code: "starter" | "pro"; plan_name: string; amount_rwf: number;
      credits_granted: number; daily_credits: number; tx_ref: string; checkout_url: string | null;
    };
    if (!order?.id || !order.tx_ref || Number(order.amount_rwf) !== STUDIO_PLANS[data.planCode].priceRwf) {
      throw new Error("Could not prepare a valid Dev Studio payment order.");
    }
    if (order.checkout_url) return { checkoutUrl: order.checkout_url, orderId: order.id };

    const { data: profile } = await context.supabase.from("profiles")
      .select("display_name,username").eq("id", context.userId).maybeSingle();
    const fullName = profile?.display_name || profile?.username || "ExpertsTeam member";

    const response = await fetch("https://api.flutterwave.com/v3/payments", {
      method: "POST",
      headers: { Authorization: "Bearer " + secretKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        tx_ref: order.tx_ref,
        amount: String(order.amount_rwf),
        currency: "RWF",
        redirect_url: baseUrl.origin + "/pricing?payment=return",
        payment_options: "card, mobilemoneyrwanda",
        customer: { email, name: fullName },
        meta: [
          { metaname: "order_id", metavalue: order.id },
          { metaname: "plan_code", metavalue: order.plan_code },
        ],
        customizations: {
          title: "ExpertsTeam Technologies · DevStudio",
          description: order.plan_name + " · 30 days · " + order.daily_credits + " credits every day + " + order.credits_granted.toLocaleString("en-US") + " extra",
          logo: baseUrl.origin + "/logo.svg?v=20261228-1",
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response.json().catch(() => null)) as { status?: string; data?: { link?: string } } | null;
    if (!response.ok || payload?.status !== "success" || !payload.data?.link) {
      throw new Error("Flutterwave could not start checkout. Check the merchant account and enabled Rwanda payment methods.");
    }

    let checkoutUrl: URL;
    try { checkoutUrl = new URL(payload.data.link); }
    catch { throw new Error("Flutterwave returned an invalid checkout link."); }
    if (checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "checkout.flutterwave.com") {
      throw new Error("Flutterwave returned an untrusted checkout destination.");
    }

    const { error: saveError } = await supabaseAdmin.from("studio_subscription_orders")
      .update({ checkout_url: checkoutUrl.toString(), updated_at: new Date().toISOString() })
      .eq("id", order.id).eq("user_id", context.userId);
    if (saveError) throw new Error("Checkout was created but the order could not be linked. Contact support before paying.");
    return { checkoutUrl: checkoutUrl.toString(), orderId: order.id };
  });

export const verifyFlutterwaveStudioReturn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({
    transactionId: z.string().min(1).max(100),
    txRef: z.string().min(1).max(100),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const secretKey = process.env["FLW_SECRET_KEY"]?.trim();
    if (!secretKey) throw new Error("Flutterwave verification is not configured.");

    const { data: order, error: orderError } = await context.supabase
      .from("studio_subscription_orders")
      .select("id,tx_ref,amount_rwf,currency,status")
      .eq("user_id", context.userId)
      .eq("tx_ref", data.txRef)
      .maybeSingle();
    if (orderError || !order) throw new Error("This payment does not belong to your account.");
    if (order.status === "paid") return { ok: true, duplicate: true };

    const response = await fetch(
      "https://api.flutterwave.com/v3/transactions/" + encodeURIComponent(data.transactionId) + "/verify",
      {
        headers: { Authorization: "Bearer " + secretKey, Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      },
    );
    const verification = (await response.json().catch(() => null)) as {
      status?: string;
      data?: { id?: number; tx_ref?: string; status?: string; currency?: string; amount?: number };
    } | null;
    const payment = verification?.data;
    if (
      !response.ok || verification?.status !== "success" || payment?.status !== "successful" ||
      String(payment.id ?? "") !== data.transactionId || payment.tx_ref !== order.tx_ref ||
      payment.currency?.toUpperCase() !== order.currency ||
      Number(payment.amount) < Number(order.amount_rwf)
    ) {
      throw new Error("Flutterwave has not confirmed this payment yet. Your plan will activate after verification.");
    }

    const { data: settlement, error: settlementError } = await supabaseAdmin.rpc(
      "complete_flutterwave_studio_subscription",
      {
        p_order_id: order.id,
        p_tx_ref: order.tx_ref,
        p_transaction_id: data.transactionId,
        p_amount: Number(payment.amount),
        p_currency: payment.currency,
      },
    );
    if (settlementError) throw new Error("Payment verified, but plan activation needs support review.");
    return { ok: true, duplicate: false, settlement };
  });

