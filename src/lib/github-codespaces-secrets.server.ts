import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

function secretKey(): Buffer {
  const secret = process.env["SUPABASE_SERVICE_ROLE_KEY"] || process.env["SUPABASE_SECRET_KEY"] || process.env["SERVICE_ROLE_KEY"];
  if (!secret) throw new Error("Server-side Codespaces encryption is not configured.");
  return createHash("sha256").update(secret).digest();
}

export function encryptCodespaceAccessToken(token: string): string {
  if (!token || token.length > 16_384) throw new Error("Invalid Codespaces access token.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function decryptCodespaceAccessToken(value: string): string {
  const payload = Buffer.from(value, "base64url");
  if (payload.length < 29 || payload.length > 20_000) throw new Error("Stored Codespaces credential is invalid.");
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", secretKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function deriveExpertAgentServerPassword(projectId: string, codespaceName: string): string {
  return createHmac("sha256", secretKey())
    .update("experts-team-devstudio-expert-agent-v1:" + projectId.toLowerCase() + ":" + codespaceName.toLowerCase())
    .digest("hex");
}

export function deriveCodespaceTerminalToken(projectId: string, codespaceName: string, userId: string): string {
  return createHmac("sha256", secretKey())
    .update("experts-team-devstudio-terminal-v1:" + userId.toLowerCase() + ":" + projectId.toLowerCase() + ":" + codespaceName.toLowerCase())
    .digest("hex");
}

// Preserve the legacy Kilo credential derivation for Codespaces that have not upgraded yet.
export function deriveKiloServerPassword(projectId: string, codespaceName: string): string {
  return createHmac("sha256", secretKey())
    .update("experts-team-devstudio-kilo-v1:" + projectId.toLowerCase() + ":" + codespaceName.toLowerCase())
    .digest("hex");
}


export function deriveCodespaceActionToken(projectId: string, codespaceName: string, userId: string): string {
  return createHmac("sha256", secretKey())
    .update("experts-team-devstudio-actions-v1:" + userId.toLowerCase() + ":" + projectId.toLowerCase() + ":" + codespaceName.toLowerCase())
    .digest("hex");
}
