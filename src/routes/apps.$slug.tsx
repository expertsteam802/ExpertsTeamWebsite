import { useQuery } from "@tanstack/react-query";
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

      // Keep the visitor on the ExpertsTeam URL while the published files
      // are served by the Edge Function inside this isolated app frame.
      const deployment = new URL(data.deployment_url);
      const storagePrefix = "/storage/v1/object/public/published-apps/";
      const storagePathIndex = deployment.pathname.indexOf(storagePrefix);
      if (storagePathIndex >= 0) {
        const objectPath = deployment.pathname.slice(storagePathIndex + storagePrefix.length);
        deployment.pathname = "/functions/v1/published-app/" + objectPath;
        deployment.search = "";
        deployment.hash = "";
      }
      return { ...data, directUrl: deployment.toString() };
    },
  });

  return (
    <main className="relative min-h-screen w-screen overflow-hidden bg-white text-slate-900">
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
        <iframe
          title={data.name || "Published app"}
          src={data.directUrl}
          className="block h-screen min-h-screen w-full border-0"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
          allow="clipboard-read; clipboard-write; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
        />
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
