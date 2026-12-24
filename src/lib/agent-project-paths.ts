const INTERNAL_RUNTIME_FILES = new Set([
  ".bash_logout", ".bashrc", ".bash_profile", ".bash_history", ".face",
  ".profile", ".zshrc", ".zprofile", ".zlogin", ".zlogout", ".zsh_history",
  ".lesshst", ".wget-hsts", ".python_history", ".node_repl_history",
  ".selected_editor", ".sudo_as_admin_successful",
]);

const INTERNAL_RUNTIME_DIRECTORIES = new Set([
  ".git", ".ssh", ".local", ".daytona", ".opencode", ".kilo", ".kilocode", ".expert-agent", ".config",
  ".npm", ".cache", ".turbo", ".vite", ".parcel-cache", ".svelte-kit", ".next",
  ".nuxt", ".astro", ".angular", ".output", ".vercel", ".wrangler", ".firebase",
  ".expo", ".gradle", ".pytest_cache", "__pycache__", ".venv", "venv",
  "node_modules", "dist", "build", "out", "coverage", "test-results",
  "playwright-report", "storybook-static", "target", "vendor",
  ".experts-terminal-bridge",
]);

const SENSITIVE_PROJECT_SEGMENT = /^(?:\.env(?:$|\.(?!.*(?:example|sample|template)$).*)|\.npmrc|\.netrc|\.pypirc|\.yarnrc(?:\.yml)?|\.pnpmrc|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|credentials?(?:\..*)?|secrets?(?:\..*)?|service-account(?:-key)?\.json|firebase-adminsdk[^/]*\.json|.*\.(?:pem|key|p12|pfx|jks|keystore))$/i;

/** Paths that may contain credentials and must never be exposed to the coding agent. */
export function isSensitiveProjectPath(filePath: string): boolean {
  return filePath.replace(/\\/g, "/").split("/").some((segment) => SENSITIVE_PROJECT_SEGMENT.test(segment));
}

/**
 * Runtime state, caches, credentials, and generated tool databases are not
 * project source or user assets. Never persist, restore, or sync these paths.
 */
export function isInternalRuntimeProjectPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  const fileName = parts.at(-1) ?? "";
  const devStudioCodespacesBootstrap = parts.some((part, index) =>
    part === ".devcontainer" && /^codespaces-[a-z0-9-]+$/i.test(parts[index + 1] ?? ""),
  );
  return devStudioCodespacesBootstrap || INTERNAL_RUNTIME_FILES.has(fileName) || parts.some((part) =>
    INTERNAL_RUNTIME_DIRECTORIES.has(part) || part.startsWith(".experts-"),
  );
}
