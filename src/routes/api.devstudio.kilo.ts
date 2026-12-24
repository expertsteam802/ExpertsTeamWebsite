import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getGitHubAccessToken } from "@/lib/github-token.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";
import { DEVSTUDIO_KILO_SERVER_PORT } from "@/lib/github-codespaces-config";

const MAX_KILO_REQUEST_BYTES = 20 * 1024 * 1024;
const ALLOWED_METHODS = new Set(["GET", "POST", "PATCH", "PUT", "DELETE"]);

function errorResponse(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "cache-control": "no-store" } });
}

function safeKiloPath(value: string | null): URL | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /(^|\/)\.\.(?:\/|$)/.test(value)) return null;
  try {
    const target = new URL(value, "https://kilo.invalid");
    if (target.origin !== "https://kilo.invalid" || target.username || target.password) return null;
    if (!/^\/(?:global\/|session(?:\/|$)|provider(?:\/|$)|config(?:\/|$)|agent(?:\/|$)|command(?:\/|$)|file(?:\/|$)|find(?:\/|$)|formatter(?:\/|$)|mcp(?:\/|$)|permission(?:\/|$)|project(?:\/|$)|pty(?:\/|$)|skill(?:\/|$)|worktree(?:\/|$)|experimental\/)/.test(target.pathname)) return null;
    return target;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/devstudio/kilo")({
  server: {
    handlers: {
      GET: ({ request }) => proxyKiloRequest(request),
      POST: ({ request }) => proxyKiloRequest(request),
      PATCH: ({ request }) => proxyKiloRequest(request),
      PUT: ({ request }) => proxyKiloRequest(request),
      DELETE: ({ request }) => proxyKiloRequest(request),
    },
  },
});

async function proxyKiloRequest(request: Request): Promise<Response> {
  const authorization = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim() ?? "";
  if (!bearer || bearer.split(".").length !== 3) return errorResponse("Sign in to use the Kilo workspace.", 401);

  const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(bearer);
  if (authError || !auth.user) return errorResponse("Your session expired. Sign in again.", 401);

  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId") ?? "";
  const targetPath = safeKiloPath(url.searchParams.get("path"));
  if (!/^[0-9a-f-]{36}$/i.test(projectId) || !targetPath) {
    return errorResponse("Invalid Kilo workspace request.", 400);
  }
  if (!ALLOWED_METHODS.has(request.method)) return errorResponse("This Kilo operation is not supported.", 405);

  const { data: project, error: projectError } = await supabaseAdmin
    .from("agent_projects").select("id,user_id").eq("id", projectId).maybeSingle();
  if (projectError) return errorResponse("Could not verify project access.", 503);
  if (!project || project.user_id !== auth.user.id) return errorResponse("Project not found or access denied.", 404);

  const { data: codespace, error: codespaceError } = await supabaseAdmin
    .from("user_devstudio_codespaces")
    .select("codespace_name,repo_full_name,state,user_id,project_id")
    .eq("project_id", projectId).eq("user_id", auth.user.id).maybeSingle();
  if (codespaceError) return errorResponse("Could not load this project's Codespace.", 503);
  if (!codespace) return errorResponse("Launch a GitHub Codespace for this project first.", 409);
  if (!/^[a-z0-9-]{3,128}$/i.test(codespace.codespace_name)) return errorResponse("The saved Codespace name is invalid.", 502);

  try {
    await assertPluginConnectionAllowed("github", auth.user.id);
    const githubToken = await getGitHubAccessToken(auth.user.id);
    const repositoryName = String(codespace.repo_full_name).split("/").at(-1) || "";
    if (!/^[a-z0-9._-]{1,100}$/i.test(repositoryName)) return errorResponse("The linked repository name is invalid.", 502);

    const upstreamUrl = new URL(targetPath.pathname + targetPath.search, `https://${codespace.codespace_name.toLowerCase()}-${DEVSTUDIO_KILO_SERVER_PORT}.app.github.dev`);
    upstreamUrl.searchParams.set("directory", "/workspaces/" + repositoryName);

    const headers = new Headers({
      "X-Github-Token": githubToken,
      "Accept": request.headers.get("accept") || "application/json",
    });
    const contentType = request.headers.get("content-type");
    if (contentType) headers.set("Content-Type", contentType);
    const isEventStream = targetPath.pathname.endsWith("/event");
    const init: RequestInit = {
      method: request.method,
      headers,
      redirect: "manual",
      ...(isEventStream ? { cache: "no-store" } : { signal: AbortSignal.timeout(45_000) }),
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX_KILO_REQUEST_BYTES) return errorResponse("This Kilo request is too large. Keep it under 20 MB.", 413);
      init.body = body;
    }

    let upstream: Response;
    try {
      upstream = await fetch(upstreamUrl, init);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.warn("[DevStudio Kilo] Codespace port request failed:", detail);
      return errorResponse("Kilo is not reachable yet. Make sure the Codespace is running; its private Kilo service starts automatically. Try again in a few seconds.", 503);
    }

    if (upstream.status === 401 || upstream.status === 403) {
      return errorResponse("GitHub denied access to the private Kilo port. Reconnect GitHub with Codespaces access, then resume this Codespace.", 403);
    }
    if (upstream.status === 404 && targetPath.pathname === "/global/health") {
      return errorResponse("The Kilo service is still starting in your Codespace. Try again in a few seconds.", 503);
    }

    const responseHeaders = new Headers();
    const upstreamContentType = upstream.headers.get("content-type");
    if (upstreamContentType) responseHeaders.set("content-type", upstreamContentType);
    responseHeaders.set("cache-control", isEventStream ? "no-cache, no-transform" : "no-store");
    if (isEventStream) {
      responseHeaders.set("x-accel-buffering", "no");
      responseHeaders.set("connection", "keep-alive");
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not connect to the Kilo workspace.";
    return errorResponse(message, /reconnect|authorization|github/i.test(message) ? 403 : 502);
  }
}
