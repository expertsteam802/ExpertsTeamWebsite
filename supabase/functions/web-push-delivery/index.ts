import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const secretKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  ?? (Deno.env.get("SUPABASE_SECRET_KEYS") ? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")!)["default"] : undefined);
if (!secretKey) throw new Error("Supabase server secret is not configured.");
const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const vapidPublicKey = "BJKqO5JdZbDXw6R4U0aUZFRqy5xaNiIImgEAdXGu6pwjHpcvWlm89NlQyTGiTgxyPczUFQUAINZvZUSM7p2no1A";
const vapidSubject = "https://expertsteam.giize.com";

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const hookKey = request.headers.get("x-webpush-hook-key");
  const { data: secretRows, error: secretError } = await admin.rpc("get_web_push_runtime_secrets");
  if (secretError || !secretRows?.[0]?.webhook_secret || hookKey !== secretRows[0].webhook_secret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { user_id, title, body, url, tag, kind } = await request.json();
  if (typeof user_id !== "string" || typeof title !== "string" || typeof body !== "string") {
    return Response.json({ error: "Invalid notification payload" }, { status: 400 });
  }
  const { data: secrets, error: keyError } = await admin.rpc("get_web_push_runtime_secrets");
  const vapidPrivateKey = secrets?.[0]?.vapid_private_key;
  if (keyError || !vapidPrivateKey) return Response.json({ error: "VAPID key unavailable" }, { status: 500 });

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const { data: subscriptions, error } = await admin
    .from("web_push_subscriptions")
    .select("id,endpoint,p256dh,auth")
    .eq("user_id", user_id);
  if (error) return Response.json({ error: "Could not load push subscriptions" }, { status: 500 });

  const payload = JSON.stringify({
    title,
    body,
    url: typeof url === "string" && url.startsWith("/") ? url : "/messages",
    tag: typeof tag === "string" ? tag : "expertsteam-notification",
    kind: kind === "call" ? "call" : "message",
  });
  const results = await Promise.all((subscriptions ?? []).map(async (subscription) => {
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, payload, { TTL: 90, urgency: kind === "call" ? "high" : "normal" });
      return { id: subscription.id, ok: true };
    } catch (pushError) {
      const statusCode = (pushError as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await admin.from("web_push_subscriptions").delete().eq("id", subscription.id);
      }
      return { id: subscription.id, ok: false, statusCode };
    }
  }));
  return Response.json({ delivered: results.filter((item) => item.ok).length, removed: results.filter((item) => !item.ok && (item.statusCode === 404 || item.statusCode === 410)).length });
});
