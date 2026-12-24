import { APP_URL } from "@/lib/app-url";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export type PluginOAuthState = {
  provider: "github" | "supabase" | "vercel" | "netlify" | "google_drive" | "instabox";
  userId: string;
  issuedAt: number;
  nonce: string;
  codeVerifier?: string;
  returnTo?: string;
  installationId?: string;
};

function stateSecret(): string {
  const value =
    process.env["PLUGIN_OAUTH_STATE_SECRET"] ??
    process.env["SUPABASE_SERVICE_ROLE_KEY"] ??
    process.env["SUPABASE_SECRET_KEY"] ??
    process.env["SERVICE_ROLE_KEY"];
  if (!value || value.length < 32) {
    throw new Error("Configure the existing Supabase server-side service-role/secret key before enabling OAuth connections.");
  }
  return value;
}

function stateEncryptionKey(): Buffer {
  return createHash("sha256").update(stateSecret()).digest();
}

export function createPluginOAuthState(provider: PluginOAuthState["provider"], userId: string, codeVerifier?: string, returnTo?: string, installationId?: string): string {
  const payload: PluginOAuthState = {
    provider,
    userId,
    issuedAt: Date.now(),
    nonce: randomBytes(24).toString("base64url"),
    ...(codeVerifier ? { codeVerifier } : {}),
    ...(returnTo && (returnTo === "/devstudio" || /^\/(?:agent|studio)\/[0-9a-f-]{36}$/i.test(returnTo)) ? { returnTo } : {}),
    ...(installationId && /^icfg_[A-Za-z0-9]+$/.test(installationId) ? { installationId } : {}),
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", stateEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function verifyPluginOAuthState(value: string, expectedProvider: PluginOAuthState["provider"]): PluginOAuthState {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("OAuth state is invalid.");
  const [, encodedIv, encodedTag, encodedCiphertext] = parts;
  if (!encodedIv || !encodedTag || !encodedCiphertext) throw new Error("OAuth state is invalid.");

  let payload: PluginOAuthState;
  try {
    const iv = Buffer.from(encodedIv, "base64url");
    const tag = Buffer.from(encodedTag, "base64url");
    const ciphertext = Buffer.from(encodedCiphertext, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) throw new Error("Invalid encrypted state.");
    const decipher = createDecipheriv("aes-256-gcm", stateEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    payload = JSON.parse(plaintext.toString("utf8")) as PluginOAuthState;
  } catch {
    throw new Error("OAuth state is invalid or has been tampered with.");
  }

  if (payload.provider !== expectedProvider || !payload.userId || !payload.nonce || !Number.isFinite(payload.issuedAt) || Date.now() - payload.issuedAt > 10 * 60 * 1000 || payload.issuedAt > Date.now() + 30_000) {
    throw new Error("OAuth request expired or does not match this provider. Please connect again.");
  }
  return payload;
}

export function supabaseOAuthChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function pluginOAuthRedirect(provider: "github" | "supabase" | "vercel" | "netlify" | "google_drive" | "instabox"): string {
  const base = APP_URL;
  return base + "/api/plugins/" + provider + "/callback";
}
