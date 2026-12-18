import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { connectPluginAccessToken } from "@/lib/plugin-oauth.functions";

export function PluginAccessTokenSettings({ initialProvider = "github" }: { initialProvider?: "github" | "supabase" | "vercel" }) {
  const queryClient = useQueryClient();
  const connect = useServerFn(connectPluginAccessToken);
  const [provider, setProvider] = useState<"github" | "supabase" | "vercel">(initialProvider);
  const [token, setToken] = useState("");
  const [teamId, setTeamId] = useState("");
  const mutation = useMutation({
    mutationFn: () => connect({
      data: {
        provider,
        token,
        ...(provider === "vercel" && teamId.trim() ? { teamId: teamId.trim() } : {}),
      },
    }),
    onSuccess: (result) => {
      setToken("");
      toast.success(result.displayName + " connected securely.");
      void queryClient.invalidateQueries({ queryKey: ["plugin-center"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Card className="gap-3 p-5">
      <div>
        <h3 className="font-semibold">Connect with an API token</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Use a GitHub Personal Access Token, Supabase Personal Access Token, or Vercel Access Token instead of configuring an OAuth app. Tokens are validated server-side and stored in Supabase Vault.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-medium">
          Service
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            value={provider}
            onChange={(event) => setProvider(event.target.value as typeof provider)}
          >
            <option value="github">GitHub</option>
            <option value="supabase">Supabase</option>
            <option value="vercel">Vercel</option>
          </select>
        </label>
        {provider === "vercel" && (
          <label className="grid gap-1.5 text-xs font-medium">
            Optional Vercel Team ID
            <input
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              value={teamId}
              onChange={(event) => setTeamId(event.target.value)}
              placeholder="team_… (leave blank for personal account)"
            />
          </label>
        )}
      </div>
      <label className="grid gap-1.5 text-xs font-medium">
        API token
        <input
          className="h-10 rounded-md border border-input bg-background px-3 text-sm"
          type="password"
          autoComplete="new-password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder={"Paste your " + (provider === "github" ? "GitHub" : provider === "supabase" ? "Supabase" : "Vercel") + " token"}
        />
      </label>
      <div className="flex justify-end">
        <Button
          disabled={!token.trim() || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? "Validating and connecting…" : "Connect API token"}
        </Button>
      </div>
    </Card>
  );
}
