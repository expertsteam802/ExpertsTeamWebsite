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
  return normalized.split("/").some((part) =>
    INTERNAL_RUNTIME_DIRECTORIES.has(part) || part.startsWith(".experts-"),
  );
}
