import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const STORAGE_PREFIX = "/storage/v1/object/public/published-apps/";
const MIME_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  cjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  webm: "video/webm",
  ogg: "audio/ogg",
  pdf: "application/pdf",
};

function headersFor(contentType: string, cacheControl: string) {
  return {
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Accept-Ranges": "bytes",
    "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors *",
  };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: headersFor("text/plain", "public, max-age=86400"),
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD, OPTIONS" },
    });
  }

  const url = new URL(request.url);
  const markers = ["/functions/v1/published-app/", "/published-app/"];
  let encodedPath = "";

  for (const marker of markers) {
    const markerIndex = url.pathname.indexOf(marker);
    if (markerIndex >= 0) {
      encodedPath = url.pathname.slice(markerIndex + marker.length);
      break;
    }
  }

  if (!encodedPath) {
    return new Response("Not found", { status: 404 });
  }

  let segments: string[];
  try {
    const encodedSegments = encodedPath.split("/");
    if (encodedSegments.at(-1) === "") encodedSegments.pop();
    segments = encodedSegments.map((part) => decodeURIComponent(part));
  } catch {
    return new Response("Invalid path", { status: 400 });
  }

  if (
    segments.length < 3 ||
    segments.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        part.includes("/") ||
        part.includes(String.fromCharCode(92)) ||
        part.includes(String.fromCharCode(0)),
    )
  ) {
    return new Response("Invalid path", { status: 400 });
  }

  // Only serve a published project when the requested release is the current production release.
  // Accept both project UUIDs and legacy slugs in existing public URLs.
  const [userId, projectRef, releaseId] = segments[0] === "Published_Apps" ? segments.slice(1, 4) : segments.slice(0, 3);
  if (!SERVICE_ROLE_KEY || !userId || !/^[0-9a-f-]{36}$/i.test(userId) ||
      !projectRef || !releaseId || !/^[a-zA-Z0-9-]{8,80}$/.test(releaseId)) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const serviceHeaders = new Headers({ apikey: SERVICE_ROLE_KEY });
  if (!SERVICE_ROLE_KEY.startsWith("sb_secret_")) serviceHeaders.set("Authorization", "Bearer " + SERVICE_ROLE_KEY);
  const apiBase = SUPABASE_URL.endsWith("/") ? SUPABASE_URL.slice(0, -1) : SUPABASE_URL;
  const projectLookup = new URL("/rest/v1/agent_projects", apiBase);
  projectLookup.searchParams.set("select", "id");
  projectLookup.searchParams.set("user_id", "eq." + userId);
  projectLookup.searchParams.set("published", "eq.true");
  if (/^[0-9a-f-]{36}$/i.test(projectRef)) projectLookup.searchParams.set("id", "eq." + projectRef);
  else projectLookup.searchParams.set("slug", "eq." + projectRef);
  const projectResponse = await fetch(projectLookup, { headers: serviceHeaders, cache: "no-store" });
  if (!projectResponse.ok) return new Response("Published project verification unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
  const projects = await projectResponse.json() as Array<{ id?: string }>;
  const projectId = projects[0]?.id;
  if (!projectId) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const deploymentLookup = new URL("/rest/v1/agent_project_deployments", apiBase);
  deploymentLookup.searchParams.set("select", "id");
  deploymentLookup.searchParams.set("project_id", "eq." + projectId);
  deploymentLookup.searchParams.set("user_id", "eq." + userId);
  deploymentLookup.searchParams.set("release_id", "eq." + releaseId);
  deploymentLookup.searchParams.set("environment", "eq.production");
  deploymentLookup.searchParams.set("is_current", "eq.true");
  const deploymentResponse = await fetch(deploymentLookup, { headers: serviceHeaders, cache: "no-store" });
  if (!deploymentResponse.ok) return new Response("Published release verification unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
  const deployments = await deploymentResponse.json() as Array<{ id?: string }>;
  if (!deployments.length) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

  const extension = (path: string) => path.split("/").pop()?.split(".").pop()?.toLowerCase() ?? "";
  const makeStorageUrl = (path: string) =>
    (SUPABASE_URL.endsWith("/") ? SUPABASE_URL.slice(0, -1) : SUPABASE_URL) +
    STORAGE_PREFIX +
    path.split("/").map(encodeURIComponent).join("/");
  const requestHeaders = request.headers.get("Range")
    ? { Range: request.headers.get("Range")! }
    : undefined;

  const storageHeaders = new Headers(requestHeaders);
  if (SERVICE_ROLE_KEY) {
    storageHeaders.set("apikey", SERVICE_ROLE_KEY);
    if (!SERVICE_ROLE_KEY.startsWith("sb_secret_")) {
      storageHeaders.set("Authorization", "Bearer " + SERVICE_ROLE_KEY);
    }
  }

  const authenticatedStorageUrl = (path: string) =>
    SUPABASE_URL.replace(/\/$/, "") +
    "/storage/v1/object/published-apps/" +
    path.split("/").map(encodeURIComponent).join("/");
  const storageUrlFor = (path: string) =>
    SERVICE_ROLE_KEY ? authenticatedStorageUrl(path) : makeStorageUrl(path);

  // Older publishers stored files under Published_Apps/, while the original
  // edge function used the unprefixed user/project/release path. Support both
  // layouts so existing public links keep working after storage migrations.
  const requestedObjectPath = segments.join("/");
  const candidates = requestedObjectPath.startsWith("Published_Apps/")
    ? [requestedObjectPath]
    : [requestedObjectPath, "Published_Apps/" + requestedObjectPath];
  const objectPaths =
    segments.length === 3 ? candidates.map((candidate) => candidate + "/index.html") : candidates;
  let objectPath = objectPaths[0]!;
  let upstream = await fetch(storageUrlFor(objectPath), {
    method: request.method,
    headers: storageHeaders,
  });
  for (const candidate of objectPaths.slice(1)) {
    if (upstream.status !== 404) break;
    objectPath = candidate;
    upstream = await fetch(storageUrlFor(objectPath), {
      method: request.method,
      headers: storageHeaders,
    });
  }

  if (upstream.status === 404 && !extension(objectPath) && segments.length > 3) {
    const rootCandidates = segments.slice(0, 3).join("/");
    const fallbackPaths = [
      rootCandidates + "/index.html",
      "Published_Apps/" + rootCandidates + "/index.html",
    ];
    for (const candidate of fallbackPaths) {
      upstream = await fetch(storageUrlFor(candidate), {
        method: request.method,
        headers: storageHeaders,
      });
      if (upstream.status !== 404) {
        objectPath = candidate;
        break;
      }
    }
  }

  if (!upstream.ok) {
    return new Response(
      upstream.status === 404 ? "Published file not found" : "Could not load published file",
      {
        status: upstream.status === 404 ? 404 : 502,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }

  const ext = extension(objectPath);
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
  const cacheControl =
    ext === "html" || ext === "htm"
      ? "public, max-age=60, stale-while-revalidate=300"
      : "public, max-age=31536000, immutable";
  const headers = new Headers(headersFor(contentType, cacheControl));
  const length = upstream.headers.get("content-length");
  const range = upstream.headers.get("content-range");

  if (length) headers.set("Content-Length", length);
  if (range) headers.set("Content-Range", range);

  let responseBody: BodyInit | null = null;
  if (request.method !== "HEAD") {
    if (ext === "html" || ext === "htm") {
      let html = await upstream.text();
      html = html.replaceAll(
        "/storage/v1/object/public/published-apps/",
        "/functions/v1/published-app/",
      );

      // Published HTML is delivered as a top-level document (not a sandboxed
      // iframe), so the app's scripts execute normally. Keep the ExpertsTeam
      // attribution inside the published document itself.
      if (!html.includes('data-expertsteam-published-badge="true"')) {
        const appUrl = (Deno.env.get("APP_URL") ?? "https://expertsteam.us.ci").replace(/\/+$/, "");
        const badge = `<a data-expertsteam-published-badge="true" href="${appUrl}/devstudio" target="_blank" rel="noopener noreferrer" aria-label="Built with ExpertsTeam — build your own app" style="position:fixed;right:16px;bottom:16px;z-index:2147483647;display:inline-flex;align-items:center;gap:9px;padding:10px 14px;border:1px solid rgba(103,232,249,.28);border-radius:999px;background:rgba(2,6,23,.94);color:#fff;font:600 12px/1.2 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;text-decoration:none;box-shadow:0 12px 36px rgba(2,6,23,.28);backdrop-filter:blur(12px)"><span style="display:inline-flex;width:24px;height:24px;align-items:center;justify-content:center;border-radius:50%;background:rgba(34,211,238,.16);color:#a5f3fc">⚡</span><span>Built with ExpertsTeam</span><span style="color:#a5f3fc">· Build yours</span></a>`;
        html = /<\/body\s*>/i.test(html)
          ? html.replace(/<\/body\s*>/i, badge + "</body>")
          : html + badge;
      }

      headers.set("Content-Type", "text/html; charset=utf-8");
      headers.set("Content-Disposition", "inline");
      headers.delete("Content-Length");
      responseBody = html;
    } else {
      responseBody = upstream.body;
    }
  }

  return new Response(responseBody, {
    status: upstream.status,
    headers,
  });
});
