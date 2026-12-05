import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/apps/$slug")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "Published app — ExpertsTeam" },
      {
        name: "description",
        content: "A standalone app published from the ExpertsTeam development workspace.",
      },
      { property: "og:title", content: "Published app — ExpertsTeam" },
      {
        property: "og:description",
        content: "An application built and published with ExpertsTeam.",
      },
      { property: "og:type", content: "website" },
    ],
  }),
  component: LiveApp,
});

function LiveApp() {
  const { slug } = Route.useParams();
  const lastView = useRef("");
  const lastError = useRef("");
  const { data, isLoading, error } = useQuery({
    queryKey: ["public-live-app", slug],
    enabled: Boolean(slug),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("agent_projects")
        .select("name,deployment_url")
        .eq("slug", slug)
        .eq("published", true)
        .maybeSingle();
      if (error) throw error;
      if (!data?.deployment_url) return data ? { ...data, directUrl: null as string | null } : null;
      // Supabase Storage serves HTML as a download/plain-text response on hosted
      // projects. Route every published asset through the isolated static-file
      // delivery function, which restores the correct MIME type and SPA fallback.
      const deployment = new URL(data.deployment_url);
      const storagePrefix = "/storage/v1/object/public/published-apps/";
      const storagePathIndex = deployment.pathname.indexOf(storagePrefix);
      if (storagePathIndex < 0) {
        return { ...data, directUrl: data.deployment_url };
      }
      const objectPath = deployment.pathname.slice(storagePathIndex + storagePrefix.length);
      deployment.pathname = "/functions/v1/published-app/" + objectPath;
      deployment.search = "";
      deployment.hash = "";
      return { ...data, directUrl: deployment.toString() };
    },
  });

  useEffect(() => {
    if (!data?.directUrl || lastView.current === slug) return;
    lastView.current = slug;
    void supabase.rpc("record_public_project_event", { p_slug: slug, p_event_type: "view", p_route_path: "/" });
  }, [data?.directUrl, slug]);

  useEffect(() => {
    if (!error || lastError.current === slug) return;
    lastError.current = slug;
    void supabase.rpc("record_public_project_event", { p_slug: slug, p_event_type: "error", p_route_path: "/" });
  }, [error, slug]);

  return (
    <main className="min-h-screen w-screen overflow-hidden bg-white text-slate-900">
      {isLoading ? (
        <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
          Loading published app…
        </div>
      ) : error ? (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
          <h1 className="text-xl font-semibold">Could not load this app</h1>
          <p className="max-w-md text-sm text-slate-600">
            The published app could not be loaded. Please try again in a moment.
          </p>
          <Link to="/" className="text-sm font-semibold text-blue-700 underline">Back to ExpertsTeam</Link>
        </div>
      ) : data?.directUrl ? (
        <>
          <iframe
            title={data.name}
            src={data.directUrl}
            sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads allow-same-origin"
            allow="clipboard-read; clipboard-write; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            className="fixed inset-0 h-screen w-screen border-0 bg-white"
          />
          <a
            href="/ai"
            className="fixed bottom-4 right-4 z-50 inline-flex items-center gap-2 rounded-full border border-cyan-300/25 bg-slate-950/90 px-3.5 py-2.5 text-xs font-semibold text-white shadow-xl shadow-slate-950/20 backdrop-blur transition hover:border-cyan-200/60 hover:bg-slate-900"
            aria-label="Built with ExpertsTeam. Start building your own app."
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-400/15 text-cyan-200">⚡</span>
            <span>Built with ExpertsTeam</span>
            <span className="text-cyan-200">· Build yours</span>
          </a>
        </>
      ) : (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
          <h1 className="text-2xl font-semibold">This app is not published</h1>
          <p className="max-w-md text-sm text-slate-600">
            The owner may have unpublished it or the link may be incorrect.
          </p>
          <Link to="/" className="text-sm font-semibold text-blue-700 underline">Back to ExpertsTeam</Link>
        </div>
      )}
    </main>
  );
}
