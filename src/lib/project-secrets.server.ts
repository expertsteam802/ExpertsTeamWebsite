import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";

function encryptionKey(): Buffer {
  const configured =
    process.env["PROJECT_SECRET_ENCRYPTION_KEY"] ??
    process.env["SUPABASE_SERVICE_ROLE_KEY"] ??
    process.env["SUPABASE_SECRET_KEY"] ??
    process.env["SERVICE_ROLE_KEY"] ??
    "";
  if (!configured) {
    throw new Error("Project secrets are unavailable: configure the server-side Supabase service-role/secret key.");
  }
  if (/^[a-f0-9]{64}$/i.test(configured)) return Buffer.from(configured, "hex");
  try {
    const decoded = Buffer.from(configured, "base64");
    if (decoded.byteLength === 32) return decoded;
  } catch {
    // Derive a fixed-length key from the existing server secret below.
  }
  return createHash("sha256").update(configured).digest();
}

export function encryptProjectSecret(value: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), nonce);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    encrypted_value: encrypted.toString("base64"),
    nonce: nonce.toString("base64"),
    auth_tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptProjectSecret(row: {
  encrypted_value: string;
  nonce: string;
  auth_tag: string;
}): string {
  const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(row.nonce, "base64"));
  decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.encrypted_value, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** Server-only helper. Never return its result from a browser-callable server function. */
export async function loadProjectEnvironment(
  supabase: { from: (table: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  userId: string,
  projectId: string,
): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from("agent_project_env_vars")
    .select("key, encrypted_value, nonce, auth_tag")
    .eq("project_id", projectId)
    .eq("user_id", userId);
  if (error) throw new Error("Could not load project environment variables: " + error.message);
  return Object.fromEntries((data ?? []).map((row: any) => [row.key, decryptProjectSecret(row)])); // eslint-disable-line @typescript-eslint/no-explicit-any
}

const PUBLIC_BUILD_KEYS = new Set([
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
]);

const RESERVED_ENVIRONMENT_KEYS = new Set([
  "NODE_ENV", "PORT", "HOST", "HOME", "PATH", "CI",
]);

/** Validate keys before they enter encrypted project storage or a browser build. */
export function assertSafeProjectEnvironmentKey(key: string): void {
  if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(key)) {
    throw new Error("Environment variable names must use uppercase letters, numbers, and underscores.");
  }
  if (RESERVED_ENVIRONMENT_KEYS.has(key) || key.startsWith("VERCEL_")) {
    throw new Error("That environment variable name is reserved by the runtime or hosting provider.");
  }
  if ((key.startsWith("VITE_") || key.startsWith("NEXT_PUBLIC_")) && !PUBLIC_BUILD_KEYS.has(key)) {
    throw new Error("Only the approved public Supabase URL and publishable-key variables may use browser-exposed prefixes.");
  }
}

/** Save an Agent/UI supplied value as authenticated project ciphertext. */
export async function saveProjectEnvironmentVariable(
  supabase: { from: (table: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  userId: string,
  projectId: string,
  key: string,
  value: string,
): Promise<void> {
  assertSafeProjectEnvironmentKey(key);
  if (typeof value !== "string" || value.length < 1 || Buffer.byteLength(value, "utf8") > 32_768) {
    throw new Error("Environment variable values must be between 1 byte and 32 KB.");
  }
  const { error } = await supabase.from("agent_project_env_vars").upsert({
    project_id: projectId,
    user_id: userId,
    key,
    ...encryptProjectSecret(value),
    updated_at: new Date().toISOString(),
  }, { onConflict: "project_id,user_id,key" });
  if (error) throw new Error("Could not securely save the environment variable: " + error.message);
}

/** Remove one encrypted project environment variable by its exact key. */
export async function deleteProjectEnvironmentVariable(
  supabase: { from: (table: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  userId: string,
  projectId: string,
  key: string,
): Promise<void> {
  assertSafeProjectEnvironmentKey(key);
  const { error } = await supabase.from("agent_project_env_vars")
    .delete().eq("project_id", projectId).eq("user_id", userId).eq("key", key);
  if (error) throw new Error("Could not remove the project environment variable: " + error.message);
}

/** Only explicitly approved public configuration is passed to browser builds. */
export async function loadProjectPublicEnvironment(
  supabase: { from: (table: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  userId: string,
  projectId: string,
): Promise<Record<string, string>> {
  const all = await loadProjectEnvironment(supabase, userId, projectId);
  const { data: project, error: projectError } = await supabase
    .from("agent_projects")
    .select("cloud_connection_id")
    .eq("id", projectId)
    .eq("user_id", userId)
    .maybeSingle();
  if (projectError) throw new Error("Could not load the project's Supabase connection: " + projectError.message);

  let connectedProjectEnvironment: Record<string, string> = {};
  if (project?.cloud_connection_id) {
    const { getUserSupabaseConnectionCredentials } = await import("./cloud-connections.server");
    const credentials = await getUserSupabaseConnectionCredentials(project.cloud_connection_id, userId);
    connectedProjectEnvironment = {
      VITE_SUPABASE_URL: credentials.project_url,
      VITE_SUPABASE_PUBLISHABLE_KEY: credentials.publishable_key,
      NEXT_PUBLIC_SUPABASE_URL: credentials.project_url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: credentials.publishable_key,
    };
  }

  // Explicit project environment entries override the connection defaults.
  return {
    ...connectedProjectEnvironment,
    ...Object.fromEntries(Object.entries(all).filter(([key]) => PUBLIC_BUILD_KEYS.has(key)).sort(([left], [right]) => left.localeCompare(right))),
  };
}
