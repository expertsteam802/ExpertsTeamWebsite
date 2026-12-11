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
export function isInternalRuntimeProjectPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  const fileName = parts.at(-1) ?? "";
  return INTERNAL_RUNTIME_FILES.has(fileName) || parts.some((part) =>
    INTERNAL_RUNTIME_DIRECTORIES.has(part) || part.startsWith(".experts-"),
  );
}
