import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const secretKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  ?? (Deno.env.get("SUPABASE_SECRET_KEYS") ? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")!)["default"] : undefined);
if (!secretKey) throw new Error("Supabase server secret is not configured.");
const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const corsHeaders = {
  "Access-Control-Allow-Origin": "https://expertsteam.giize.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function constantTimeStringEquals(left: string, right: string): boolean {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

async function readLimitedBody(request: Request, maxBytes: number): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new Error("PAYLOAD_TOO_LARGE");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

async function getVapidKeys() {
  const { data, error } = await admin.rpc("get_web_push_runtime_secrets");
  if (error) throw new Error("Could not load Web Push runtime configuration.");
  let jwk = data?.[0]?.vapid_private_jwk ? JSON.parse(data[0].vapid_private_jwk) : null;
  if (!jwk) {
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    await admin.rpc("store_web_push_vapid_private_jwk", { secret_value: JSON.stringify(jwk) });
    const refreshed = await admin.rpc("get_web_push_runtime_secrets");
    if (refreshed.error || !refreshed.data?.[0]?.vapid_private_jwk) {
      throw new Error("Could not persist the Web Push signing key in Vault.");
    }
    jwk = JSON.parse(refreshed.data[0].vapid_private_jwk);
  }
  if (!jwk?.d || !jwk?.x || !jwk?.y) throw new Error("The stored Web Push signing key is invalid.");
  const publicBytes = new Uint8Array([
    4,
    ...Uint8Array.from(atob(jwk.x.replace(/-/g, "+").replace(/_/g, "/") + "==".slice((jwk.x.length + 2) % 4)), (c) => c.charCodeAt(0)),
    ...Uint8Array.from(atob(jwk.y.replace(/-/g, "+").replace(/_/g, "/") + "==".slice((jwk.y.length + 2) % 4)), (c) => c.charCodeAt(0)),
  ]);
  return { publicKey: base64Url(publicBytes), privateKey: jwk.d };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });

  const { data: secretRows, error: secretError } = await admin.rpc("get_web_push_runtime_secrets");
  const runtime = secretRows?.[0];
  if (secretError || !runtime?.webhook_secret) {
    return Response.json({ error: "Web Push is not initialized" }, { status: 503, headers: corsHeaders });
  }

  const hookKey = request.headers.get("x-webpush-hook-key") ?? "";
  const isDatabaseWebhook = constantTimeStringEquals(hookKey, runtime.webhook_secret);
  if (!isDatabaseWebhook) {
    const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return Response.json({ error: "Sign in required" }, { status: 401, headers: corsHeaders });
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user) return Response.json({ error: "Invalid session" }, { status: 401, headers: corsHeaders });
  }

  let input: Record<string, unknown>;
  try {
    const rawBody = await readLimitedBody(request, 16 * 1024);
    input = JSON.parse(rawBody) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error && error.message === "PAYLOAD_TOO_LARGE") {
      return Response.json({ error: "Payload too large" }, { status: 413, headers: corsHeaders });
    }
    return Response.json({ error: "Invalid JSON" }, { status: 400, headers: corsHeaders });
  }

  if (!isDatabaseWebhook) {
    if (input.action !== "public-key") return Response.json({ error: "Unsupported action" }, { status: 400, headers: corsHeaders });
    const keys = await getVapidKeys();
    return Response.json({ publicKey: keys.publicKey }, { headers: corsHeaders });
  }

  const userId = input.user_id;
  if (
    typeof userId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId) ||
    typeof input.title !== "string" ||
    input.title.trim().length < 1 ||
    input.title.length > 120 ||
    typeof input.body !== "string" ||
    input.body.trim().length < 1 ||
    input.body.length > 1200
  ) {
    return Response.json({ error: "Invalid notification payload" }, { status: 400, headers: corsHeaders });
  }
  const keys = await getVapidKeys();
  webpush.setVapidDetails("https://expertsteam.giize.com", keys.publicKey, keys.privateKey);
  const { data: subscriptions, error } = await admin
    .from("web_push_subscriptions")
    .select("id,endpoint,p256dh,auth")
    .eq("user_id", userId);
  if (error) return Response.json({ error: "Could not load push subscriptions" }, { status: 500, headers: corsHeaders });

  const payload = JSON.stringify({
    title: input.title,
    body: input.body,
    url: typeof input.url === "string" && input.url.startsWith("/") && !input.url.startsWith("//") && !input.url.includes("\\") ? input.url : "/messages",
    tag: typeof input.tag === "string" && input.tag.length <= 80 ? input.tag : "expertsteam-notification",
    kind: input.kind === "call" ? "call" : "message",
  });
  const results = await Promise.all((subscriptions ?? []).map(async (subscription) => {
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, payload, { TTL: 90, urgency: input.kind === "call" ? "high" : "normal" });
      return { id: subscription.id, ok: true, statusCode: 201 };
    } catch (pushError) {
      const statusCode = (pushError as { statusCode?: number }).statusCode ?? 0;
      if (statusCode === 404 || statusCode === 410) {
        await admin.from("web_push_subscriptions").delete().eq("id", subscription.id);
      }
      return { id: subscription.id, ok: false, statusCode };
    }
  }));
  return Response.json({
    delivered: results.filter((item) => item.ok).length,
    removed: results.filter((item) => !item.ok && (item.statusCode === 404 || item.statusCode === 410)).length,
  }, { headers: corsHeaders });
});
