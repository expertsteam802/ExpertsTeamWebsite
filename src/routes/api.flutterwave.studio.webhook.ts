import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";

function matchesFlutterwaveSecret(actual: string, expected: string): boolean {
  const left = Buffer.from(actual, "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

async function handleFlutterwaveStudioWebhook(request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const webhookSecret = process.env["FLW_WEBHOOK_SECRET_HASH"]?.trim();
  const signature = request.headers.get("verif-hash") ?? "";
  if (!webhookSecret || !signature) return Response.json({ error: "Webhook is not configured." }, { status: 503 });
  if (!matchesFlutterwaveSecret(signature, webhookSecret)) {
    return Response.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let event: { event?: string; data?: { id?: number | string; tx_ref?: string } };
  try { event = JSON.parse(await request.text()) as typeof event; }
  catch { return Response.json({ error: "Invalid webhook payload." }, { status: 400 }); }

  const transactionId = String(event.data?.id ?? "");
  const txRef = event.data?.tx_ref ?? "";
  if (!transactionId || !txRef) return Response.json({ received: true, ignored: true });

  const secretKey = process.env["FLW_SECRET_KEY"]?.trim();
  const supabaseUrl = process.env["SUPABASE_URL"] ?? process.env["VITE_SUPABASE_URL"];
  const serviceKey = process.env["SUPABASE_SECRET_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? process.env["SERVICE_ROLE_KEY"];
  if (!secretKey || !supabaseUrl || !serviceKey) {
    return Response.json({ error: "Payment verification is not configured." }, { status: 503 });
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: order, error: orderError } = await supabase.from("studio_subscription_orders")
    .select("id,tx_ref,amount_rwf,status").eq("tx_ref", txRef).maybeSingle();
  if (orderError || !order) return Response.json({ received: true, ignored: true });
  if (order.status === "paid") return Response.json({ received: true, duplicate: true });

  const verificationResponse = await fetch(
    "https://api.flutterwave.com/v3/transactions/" + encodeURIComponent(transactionId) + "/verify",
    { headers: { Authorization: "Bearer " + secretKey, Accept: "application/json" }, signal: AbortSignal.timeout(12_000) },
  );
  const verification = (await verificationResponse.json().catch(() => null)) as {
    status?: string;
    data?: { id?: number; tx_ref?: string; status?: string; currency?: string; amount?: number };
  } | null;
  const payment = verification?.data;
  if (
    !verificationResponse.ok || verification?.status !== "success" || payment?.status !== "successful" ||
    String(payment.id ?? "") !== transactionId || payment.tx_ref !== order.tx_ref ||
    payment.currency?.toUpperCase() !== "RWF" || Number(payment.amount) < Number(order.amount_rwf)
  ) {
    return Response.json({ received: true, pending: true });
  }

  const { data, error } = await supabase.rpc("complete_flutterwave_studio_subscription", {
    p_order_id: order.id,
    p_tx_ref: order.tx_ref,
    p_transaction_id: transactionId,
    p_amount: Number(payment.amount),
    p_currency: payment.currency,
  });
  if (error) {
    console.error("[Flutterwave Dev Studio] Settlement failed:", error.message);
    return Response.json({ error: "Verified payment could not be applied." }, { status: 409 });
  }
  return Response.json({ received: true, result: data });
}

export const Route = createFileRoute("/api/flutterwave/studio/webhook")({
  server: { handlers: { POST: ({ request }) => handleFlutterwaveStudioWebhook(request) } },
});
