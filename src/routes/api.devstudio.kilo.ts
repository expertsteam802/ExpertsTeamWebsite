import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";
import { decryptCodespaceAccessToken, deriveKiloServerPassword } from "@/lib/github-codespaces-secrets.server";
import { buildCodespaceKiloTarget } from "@/lib/github-codespaces-kilo";

const MAX_KILO_REQUEST_BYTES = 20 * 1024 * 1024;
const ALLOWED_METHODS = new Set(["GET", "POST", "PATCH", "PUT", "DELETE"]);

function errorResponse(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "cache-control": "no-store" } });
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
  const requestedPath = url.searchParams.get("path") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(projectId) || !requestedPath) {
    return errorResponse("Invalid Kilo workspace request.", 400);
  }
  if (!ALLOWED_METHODS.has(request.method)) return errorResponse("This Kilo operation is not supported.", 405);

  const { data: project, error: projectError } = await supabaseAdmin
    .from("agent_projects").select("id,user_id").eq("id", projectId).maybeSingle();
  if (projectError) return errorResponse("Could not verify project access.", 503);
  if (!project || project.user_id !== auth.user.id) return errorResponse("Project not found or access denied.", 404);

  const { data: codespace, error: codespaceError } = await supabaseAdmin
    .from("user_devstudio_codespaces")
    .select("codespace_name,repo_full_name,state,user_id,project_id,codespace_access_token_ciphertext")
    .eq("project_id", projectId).eq("user_id", auth.user.id).maybeSingle();
  if (codespaceError) return errorResponse("Could not load this project's Codespace.", 503);
  if (!codespace) return errorResponse("Launch a GitHub Codespace for this project first.", 409);
  if (!/^[a-z0-9-]{3,128}$/i.test(codespace.codespace_name)) return errorResponse("The saved Codespace name is invalid.", 502);

  try {
    await assertPluginConnectionAllowed("github", auth.user.id);
    if (!codespace.codespace_access_token_ciphertext) return errorResponse("The Codespace has not completed its secure Kilo bootstrap yet. Resume the Codespace and try again.", 409);
    const codespaceToken = decryptCodespaceAccessToken(codespace.codespace_access_token_ciphertext);
    const kiloPassword = deriveKiloServerPassword(projectId, codespace.codespace_name);
    const snapshotUrl = requestedPath.startsWith("/_devstudio/snapshot") ? new URL(requestedPath, "https://devstudio.invalid") : null;
    if (snapshotUrl && (snapshotUrl.pathname !== "/_devstudio/snapshot" || request.method !== "GET")) {
      return errorResponse("The requested DevStudio Kilo snapshot path is invalid.", 400);
    }
    const sessionId = snapshotUrl?.searchParams.get("sessionId") || "";
    if (snapshotUrl && !/^[a-z0-9_-]{1,128}$/i.test(sessionId)) {
      return errorResponse("A valid Kilo session is required for a snapshot.", 400);
    }
    const upstreamUrl = snapshotUrl ? null : buildCodespaceKiloTarget(codespace.codespace_name, codespace.repo_full_name, requestedPath);
    if (!snapshotUrl && !upstreamUrl) return errorResponse("The requested Kilo API path is not allowed.", 400);

    const headers = new Headers({
      "X-GitHub-Token": codespaceToken,
      "Authorization": "Basic " + Buffer.from("kilo:" + kiloPassword).toString("base64"),
      "Accept": request.headers.get("accept") || "application/json",
    });
    const contentType = request.headers.get("content-type");
    if (contentType) headers.set("Content-Type", contentType);
    const repositoryName = String(codespace.repo_full_name).split("/").at(-1) || "";
    headers.set("x-kilo-directory", "/workspaces/" + repositoryName);
    if (snapshotUrl) {
      const snapshotPaths = [
        "/session/" + encodeURIComponent(sessionId) + "/message?limit=100",
        "/permission",
        "/question",
      ];
      let snapshotResponses: Response[];
      try {
        snapshotResponses = await Promise.all(snapshotPaths.map((path) => {
          const target = buildCodespaceKiloTarget(codespace.codespace_name, codespace.repo_full_name, path);
          if (!target) throw new Error("Kilo snapshot path validation failed.");
          return fetch(target, {
            method: "GET",
            headers: new Headers(headers),
            redirect: "manual",
            signal: AbortSignal.timeout(45_000),
          });
        }));
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        console.warn("[DevStudio Kilo] Snapshot request failed:", detail);
        return errorResponse("Kilo is not reachable yet. Make sure the Codespace is running and try again.", 503);
      }
      const authFailure = snapshotResponses.find((response) => response.status === 401 || response.status === 403);
      if (authFailure) {
        await supabaseAdmin.from("user_devstudio_codespaces")
          .update({ codespace_access_token_ciphertext: null, updated_at: new Date().toISOString() })
          .eq("project_id", projectId).eq("user_id", auth.user.id);
        return errorResponse("The private Kilo service rejected its runtime credentials. Resume the Codespace to refresh its secure connection.", 403);
      }
      const failedResponse = snapshotResponses.find((response) => !response.ok);
      if (failedResponse) return errorResponse("Kilo could not load the current chat snapshot.", failedResponse.status);
      const [messages, permissions, questions] = await Promise.all(snapshotResponses.map((response) => response.json()));
      return Response.json({ messages, permissions, questions }, { headers: { "cache-control": "no-store" } });
    }
    const isEventStream = upstreamUrl!.pathname.endsWith("/event");
    const init: RequestInit = {
      method: request.method,
      headers,
      redirect: "manual",
      ...(isEventStream ? { cache: "no-store", signal: request.signal } : { signal: AbortSignal.timeout(45_000) }),
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX_KILO_REQUEST_BYTES) return errorResponse("This Kilo request is too large. Keep it under 20 MB.", 413);
      init.body = body;
    }

    let upstream: Response;
    try {
      upstream = await fetch(upstreamUrl!, init);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.warn("[DevStudio Kilo] Codespace port request failed:", detail);
      return errorResponse("Kilo is not reachable yet. Make sure the Codespace is running; its private Kilo service starts automatically. Try again in a few seconds.", 503);
    }

    if (upstream.status === 401 || upstream.status === 403) {
      await supabaseAdmin.from("user_devstudio_codespaces")
        .update({ codespace_access_token_ciphertext: null, updated_at: new Date().toISOString() })
        .eq("project_id", projectId).eq("user_id", auth.user.id);
      return errorResponse("The private Kilo service rejected its runtime credentials. Resume the Codespace to refresh its secure connection.", 403);
    }
    if (upstream.status === 404 && upstreamUrl!.pathname === "/global/health") {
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
