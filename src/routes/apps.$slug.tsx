import { appUrl } from "@/lib/app-url";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { APP_STORAGE_MESSAGE, appStorageScript, readAppStorage, writeAppStorage } from "@/lib/app-storage";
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

function getPublicStorageUrl(deploymentUrl: string): string | null {
  try {
    const deployment = new URL(deploymentUrl);
    const markers = [
      "/storage/v1/object/public/published-apps/",
      "/functions/v1/published-app/",
      "/published-app/",
    ];
    const marker = markers.find((candidate) => deployment.pathname.includes(candidate));
    if (!marker) return null;

    const markerIndex = deployment.pathname.indexOf(marker);
    const encodedObjectPath = deployment.pathname.slice(markerIndex + marker.length);
    const pathSegments = encodedObjectPath
      .split("/")
      .filter(Boolean)
      .map((segment) => decodeURIComponent(segment));
    // Older releases stored the deployment directory rather than index.html.
    // Resolve directory URLs to the app entry point instead of requesting a
    // Storage "folder" object (which returns HTTP 400).
    if (pathSegments.length === 3) pathSegments.push("index.html");
    if (
      pathSegments.length < 4 ||
      pathSegments.some((segment) =>
        !segment || segment === "." || segment === ".." || segment.includes("/") ||
        segment.includes(String.fromCharCode(92)) || segment.includes(String.fromCharCode(0))
      )
    ) {
      return null;
    }
    const objectPath = pathSegments.join("/");
    return supabase.storage.from("published-apps").getPublicUrl(objectPath).data.publicUrl;
  } catch {
    return null;
  }
}

function LiveApp() {
  const { slug } = Route.useParams();
  const [htmlDocument, setHtmlDocument] = useState<string | null>(null);
  const [htmlError, setHtmlError] = useState<string | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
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

      // New normal-user releases are served through the same-origin Drive proxy.
      // Existing Supabase releases retain their original public-storage delivery URL.
      const driveProxyUrl = data.deployment_url.startsWith("/api/published-app/")
        ? new URL(data.deployment_url, window.location.origin).toString()
        : null;
      return { ...data, directUrl: driveProxyUrl || getPublicStorageUrl(data.deployment_url) };
    },
  });

  // Members on a paid plan publish without the badge. It shows until we know for sure.
  const badge = useQuery({
    queryKey: ["public-live-app-badge", slug],
    enabled: Boolean(slug),
    staleTime: 300_000,
    queryFn: async () => {
      const { data: hidden, error } = await supabase.rpc("studio_app_hides_badge", { p_slug: slug });
      if (error) throw error;
      return { hidden: hidden === true };
    },
  });

  useEffect(() => {
    let cancelled = false;
    setHtmlDocument(null);
    setHtmlError(null);
    const directUrl = data?.directUrl;
    if (!directUrl) return;

    // Fetch the published HTML and place it in srcDoc. This avoids browsers
    // treating a mislabelled Storage response as downloadable/plain source.
    void fetch(directUrl, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Published HTML returned HTTP ${response.status}`);
        const html = await response.text();
        const baseUrl = new URL(".", directUrl).href;
        const baseTag = `<base href="${baseUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">` + appStorageScript(readAppStorage(slug));
        const headOpening = /<head\b[^>]*>/i;
        const htmlOpening = /<html\b[^>]*>/i;
        const bodyOpening = /<body\b[^>]*>/i;
        let withBase: string;
        if (headOpening.test(html)) {
          withBase = html.replace(headOpening, (head) => head + baseTag);
        } else if (htmlOpening.test(html)) {
          withBase = html.replace(htmlOpening, (htmlTag) => htmlTag + "<head>" + baseTag + "</head>");
        } else if (bodyOpening.test(html)) {
          withBase = html.replace(bodyOpening, (body) => "<head>" + baseTag + "</head>" + body);
        } else {
          const doctype = /<!doctype\b[^>]*>/i;
          withBase = doctype.test(html)
            ? html.replace(doctype, (tag) => tag + "<html><head>" + baseTag + "</head><body>") + "</body></html>"
            : "<!doctype html><html><head>" + baseTag + "</head><body>" + html + "</body></html>";
        }
        if (!cancelled) setHtmlDocument(withBase);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setHtmlError(cause instanceof Error ? cause.message : "Could not fetch published HTML");
      });

    return () => { cancelled = true; };
  }, [data?.directUrl, slug]);

  // The app saves through this page, because its sandbox has no storage of its own.
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow || event.origin !== "null") return;
      if (event.data?.type === APP_STORAGE_MESSAGE) writeAppStorage(slug, event.data.data);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [slug]);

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
          <Link to="/" className="text-sm font-semibold text-blue-700 underline">
            Back to ExpertsTeam
          </Link>
        </div>
      ) : data?.directUrl ? (
        <>
          {htmlError ? (
            <div className="flex min-h-screen items-center justify-center px-6 text-center text-sm text-red-700">
              Published app could not be loaded: {htmlError}
            </div>
          ) : htmlDocument === null ? (
            <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Loading published app…</div>
          ) : (
          <iframe
            ref={frameRef}
            title={data.name || "Published app"}
            srcDoc={htmlDocument}
            className="block h-screen min-h-screen w-full border-0"
            sandbox="allow-scripts allow-forms allow-popups allow-downloads"
            allow="clipboard-read; clipboard-write; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
          />
          )}
          {badge.data?.hidden || badge.isLoading ? null : <a
            href={appUrl("/devstudio")}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Built with ExpertsTeam — build your own app"
            className="fixed bottom-4 right-4 z-[2147483647] inline-flex items-center gap-2.5 rounded-full border border-blue-300/25 bg-slate-950/95 px-3.5 py-2.5 text-xs font-semibold text-white shadow-xl shadow-slate-950/30 backdrop-blur-xl transition hover:border-blue-200/60 hover:bg-slate-900"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-blue-300/15 text-blue-200">
              ⚡
            </span>
            <span>Built with ExpertsTeam</span>
            <span className="text-blue-200">· Build yours</span>
          </a>}
        </>
      ) : (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
          <h1 className="text-2xl font-semibold">This app is not published</h1>
          <p className="max-w-md text-sm text-slate-600">
            The owner may have unpublished it or the link may be incorrect.
          </p>
          <Link to="/" className="text-sm font-semibold text-blue-700 underline">
            Back to ExpertsTeam
          </Link>
        </div>
      )}
    </main>
  );
}
