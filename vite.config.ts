// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    ...(process.env.KILO_BROWSER_SMOKE === "1"
      ? {
          server: {
            headers: {
              "Cross-Origin-Embedder-Policy": "credentialless",
              "Cross-Origin-Opener-Policy": "same-origin",
            },
          },
        }
      : {}),
    define: {
      __APP_URL__: JSON.stringify(process.env.APP_URL || "https://expertsteam.us.ci"),
      // Explicitly inject only the public Supabase client settings. Vercel exposes
      // project variables to the build process; this also supports legacy unprefixed
      // aliases without exposing any server-only secrets to the browser.
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
        process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "",
      ),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "",
      ),
    },
    build: {
      cssCodeSplit: true,
      assetsInlineLimit: 4096,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            if (id.includes("@supabase/")) return "vendor-supabase";
            if (id.includes("@tanstack/")) return "vendor-tanstack";
            if (id.includes("codemirror") || id.includes("@lezer/")) return "vendor-editor";
            if (id.includes("@xterm/") || id.includes("xterm")) return "vendor-terminal";
            if (id.includes("recharts")) return "vendor-charts";
            if (id.includes("lucide-react")) return "vendor-icons";
            if (id.includes("@radix-ui/")) return "vendor-ui";
            if (id.includes("react-dom") || id.includes("/react/") || id.includes("scheduler")) {
              return "vendor-react";
            }
            return undefined;
          },
        },
      },
    },
  },
});
