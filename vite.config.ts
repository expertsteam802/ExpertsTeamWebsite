// @lovable.dev/vite-tanstack-config supplies the shared TanStack, React, Tailwind,
// path-alias, and development-preview configuration. Production hosting is Netlify.
import netlify from "@netlify/vite-plugin-tanstack-start";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  // The wrapper's default Nitro build targets Cloudflare. Netlify's official
  // TanStack Start plugin owns the server build and emits Netlify Functions.
  // @ts-expect-error The wrapper supports this runtime option before its public type exposes it.
  nitro: false,
  tanstackStart: {
    server: { entry: "server" },
  },
  vite: {
    plugins: [netlify()],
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
