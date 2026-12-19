const INTERNAL_RUNTIME_FILES = new Set([
  ".bash_logout", ".bashrc", ".bash_profile", ".bash_history", ".face",
  ".profile", ".zshrc", ".zprofile", ".zlogin", ".zlogout", ".zsh_history",
  ".lesshst", ".wget-hsts", ".python_history", ".node_repl_history",
  ".selected_editor", ".sudo_as_admin_successful",
]);

const INTERNAL_RUNTIME_DIRECTORIES = new Set([
  ".git", ".local", ".daytona", ".opencode", ".kilo", ".kilocode", ".config",
  ".npm", ".cache", ".turbo", ".vite", ".parcel-cache", ".svelte-kit", ".next",
  ".nuxt", ".astro", ".angular", ".output", ".vercel", ".wrangler", ".firebase",
  ".expo", ".gradle", ".pytest_cache", "__pycache__", ".venv", "venv",
  "node_modules", "dist", "build", "out", "coverage", "test-results",
  "playwright-report", "storybook-static", "target", "vendor",
  ".experts-terminal-bridge",
]);

/**
 * Runtime state, caches, credentials, and generated tool databases are not
 * project source or user assets. Never persist, restore, or sync these paths.
 */
const SENSITIVE_PROJECT_FILE_NAME = /^(?:\.env(?:$|\.(?!.*(?:example|sample|template)$).*)|\.envrc(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.ssh|\.aws|\.azure|\.gcloud|\.kube|\.docker|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|id_ed25519_sk(?:\.pub)?|id_ecdsa(?:\.pub)?|id_dsa(?:\.pub)?|credentials?(?:\..*)?|secrets?(?:\..*)?|.*\.(?:pem|key|p8|p12|pfx|jks|keystore|asc)|service[-_]?account(?:\..*)?|firebase-adminsdk.*\.json)$/i;

/** Paths that can contain credentials must never be copied into AI CLI workspaces. */
export function isSensitiveProjectPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.split("/").filter(Boolean).some((part) => SENSITIVE_PROJECT_FILE_NAME.test(part));
}

export function isInternalRuntimeProjectPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  const fileName = parts.at(-1) ?? "";
  return INTERNAL_RUNTIME_FILES.has(fileName) || parts.some((part) =>
    INTERNAL_RUNTIME_DIRECTORIES.has(part) || part.startsWith(".experts-"),
  );
}
