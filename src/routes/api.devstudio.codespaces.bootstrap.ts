import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertPluginConnectionAllowed } from "@/lib/plugin-access-policy.server";
import {
  deriveExpertAgentServerPassword,
  deriveCodespaceTerminalToken,
  deriveCodespaceActionToken,
  encryptCodespaceAccessToken,
} from "@/lib/github-codespaces-secrets.server";

export const Route = createFileRoute("/api/devstudio/codespaces/bootstrap")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
        if (!bearer) return Response.json({ error: "Codespaces runtime authentication is required." }, { status: 401 });

        const url = new URL(request.url);
        const projectId = url.searchParams.get("projectId") ?? "";
        const codespaceName = url.searchParams.get("codespaceName") ?? "";
        const runtimeReady = url.searchParams.get("ready") === "1";
        if (!/^[0-9a-f-]{36}$/i.test(projectId) || !/^[a-z0-9-]{3,128}$/i.test(codespaceName)) {
          return Response.json({ error: "Invalid Codespaces bootstrap identity." }, { status: 400 });
        }

        const githubResponse = await fetch("https://api.github.com/user", {
          headers: {
            Authorization: "Bearer " + bearer,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "ExpertsTeam-DevStudio-ExpertAgent-Bootstrap",
          },
          signal: AbortSignal.timeout(12_000),
        }).catch(() => null);
        if (!githubResponse) return Response.json({ error: "GitHub identity verification is temporarily unavailable." }, { status: 503 });
        if (!githubResponse.ok) return Response.json({ error: "GitHub rejected the Codespaces runtime token." }, { status: githubResponse.status === 401 ? 401 : 403 });
        const githubUser = await githubResponse.json().catch(() => null) as { id?: number; login?: string } | null;
        if (!githubUser?.id || !githubUser.login) return Response.json({ error: "GitHub returned an invalid runtime identity." }, { status: 401 });

        const { data: codespace, error: codespaceError } = await supabaseAdmin
          .from("user_devstudio_codespaces")
          .select("project_id,user_id,codespace_name")
          .eq("project_id", projectId)
          .eq("codespace_name", codespaceName)
          .maybeSingle();
        if (codespaceError) return Response.json({ error: "Could not verify the DevStudio Codespace." }, { status: 503 });
        if (!codespace) return Response.json({ error: "This Codespace is not registered to a DevStudio project." }, { status: 404 });

        const { data: project, error: projectError } = await supabaseAdmin
          .from("agent_projects").select("user_id").eq("id", projectId).maybeSingle();
        if (projectError || !project || project.user_id !== codespace.user_id) {
          return Response.json({ error: "The Codespace project owner could not be verified." }, { status: 403 });
        }

        const { data: connection, error: connectionError } = await supabaseAdmin
          .from("user_plugin_connections")
          .select("provider_account_id,provider_username")
          .eq("user_id", codespace.user_id)
          .eq("provider", "github")
          .eq("status", "connected")
          .maybeSingle();
        if (connectionError) return Response.json({ error: "Could not verify the linked GitHub account." }, { status: 503 });
        if (!connection) return Response.json({ error: "Reconnect GitHub to use this Codespace." }, { status: 403 });
        const accountIdMatches = String(connection.provider_account_id ?? "") === String(githubUser.id);
        const usernameMatches = String(connection.provider_username ?? "").toLowerCase() === githubUser.login.toLowerCase();
        if (!accountIdMatches && !usernameMatches) {
          return Response.json({ error: "This Codespace belongs to a different GitHub account." }, { status: 403 });
        }

        try {
          await assertPluginConnectionAllowed("github", codespace.user_id);
          const ciphertext = encryptCodespaceAccessToken(bearer);
          const { error: saveError } = await supabaseAdmin
            .from("user_devstudio_codespaces")
            .update({ codespace_access_token_ciphertext: ciphertext, kilo_runtime_version: runtimeReady ? 3 : 2, updated_at: new Date().toISOString() })
            .eq("project_id", projectId)
            .eq("user_id", codespace.user_id);
          if (saveError) return Response.json({ error: "Could not securely register the Codespaces runtime." }, { status: 503 });

          return Response.json({
            password: deriveExpertAgentServerPassword(projectId, codespaceName),
            terminalToken: deriveCodespaceTerminalToken(projectId, codespaceName, codespace.user_id),
            actionToken: deriveCodespaceActionToken(projectId, codespaceName, codespace.user_id),
          }, {
            headers: { "cache-control": "no-store, private", "pragma": "no-cache" },
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Could not authorize the Expert Agent runtime.";
          return Response.json({ error: message }, { status: 403, headers: { "cache-control": "no-store" } });
        }
      },
    },
  },
});
