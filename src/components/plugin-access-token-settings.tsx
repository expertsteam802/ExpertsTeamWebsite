import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { StudioButton, StudioField, StudioFormError } from "@/components/studio/studio-ui";
import { connectPluginAccessToken } from "@/lib/plugin-oauth.functions";

export type TokenProvider = "github" | "supabase" | "vercel";

const TOKEN_HELP: Record<TokenProvider, { name: string; placeholder: string; url: string; page: string }> = {
  github: { name: "GitHub", placeholder: "github_pat_… or ghp_…", url: "https://github.com/settings/tokens", page: "GitHub token settings" },
  supabase: { name: "Supabase", placeholder: "sbp_…", url: "https://supabase.com/dashboard/account/tokens", page: "Supabase account tokens" },
  vercel: { name: "Vercel", placeholder: "Your Vercel access token", url: "https://vercel.com/account/settings/tokens", page: "Vercel account tokens" },
};
const MIN_TOKEN_LENGTH = 20;

export function PluginAccessTokenSettings({ provider, onDone, onCancel }: { provider: TokenProvider; onDone: () => void; onCancel: () => void }) {
  const queryClient = useQueryClient();
  const connect = useServerFn(connectPluginAccessToken);
  const [token, setToken] = useState("");
  const [teamId, setTeamId] = useState("");
  const [error, setError] = useState("");
  const help = TOKEN_HELP[provider];
  const mutation = useMutation({
    mutationFn: () => connect({ data: { provider, token: token.trim(), ...(provider === "vercel" && teamId.trim() ? { teamId: teamId.trim() } : {}) } }),
    onSuccess: async (result) => {
      setToken("");
      toast.success(result.displayName + " connected.");
      await queryClient.invalidateQueries({ queryKey: ["plugin-center"] });
      onDone();
    },
    onError: (reason: Error) => setError(reason.message),
  });

  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (token.trim().length < MIN_TOKEN_LENGTH) { setError("That looks too short. Copy the whole token and paste it again."); return; }
      setError("");
      mutation.mutate();
    }}>
      <StudioField label={help.name + " access token"} type="password" autoComplete="new-password" autoFocus placeholder={help.placeholder}
        value={token} onChange={(event) => { setToken(event.target.value); setError(""); }}
        hint={<>Create one in <a href={help.url} target="_blank" rel="noreferrer" className="text-[#93C5FD] underline underline-offset-2">{help.page}</a>. It is checked, then stored encrypted.</>}/>
      {provider === "vercel" && <StudioField label="Team ID (optional)" placeholder="team_…" value={teamId} onChange={(event) => setTeamId(event.target.value)} hint="Leave empty to use your personal account."/>}
      <StudioFormError message={error}/>
      <div className="flex gap-2">
        <StudioButton type="submit" tone="primary" disabled={!token.trim() || mutation.isPending}>{mutation.isPending ? "Checking token" : "Connect"}</StudioButton>
        <StudioButton tone="ghost" onClick={onCancel}>Cancel</StudioButton>
      </div>
    </form>
  );
}
