import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { confirmDialog } from "@/components/studio/studio-dialogs";
import { StudioButton, StudioField, StudioFormError, studioFocus } from "@/components/studio/studio-ui";
import { cn } from "@/lib/utils";
import {
  disconnectUserAiProvider,
  getUserAiProviderStatus,
  saveUserAiProvider,
  testUserAiProvider,
} from "@/lib/agent.functions";

// Suggested models change often. Check each provider's deprecation page before editing.
const PROVIDERS = [
  { id: "openai", label: "OpenAI", model: "gpt-5.4-mini", key: "sk-…" },
  { id: "anthropic", label: "Anthropic", model: "claude-sonnet-5-6", key: "sk-ant-…" },
  { id: "gemini", label: "Google Gemini", model: "gemini-3.8-flash", key: "Your Gemini API key" },
  { id: "openrouter", label: "OpenRouter", model: "openai/gpt-5.4-mini", key: "sk-or-…" },
  { id: "groq", label: "Groq", model: "openai/gpt-oss-120b", key: "gsk_…" },
  { id: "together", label: "Together AI", model: "openai/gpt-oss-120b", key: "Your Together API key" },
  { id: "deepseek", label: "DeepSeek", model: "deepseek-flash", key: "sk-…" },
  { id: "mistral", label: "Mistral", model: "mistral-small-latest", key: "Your Mistral API key" },
  { id: "xai", label: "xAI", model: "grok-4.3", key: "xai-…" },
  { id: "custom", label: "Other (OpenAI-compatible)", model: "", key: "Your API key" },
] as const;
type ProviderId = (typeof PROVIDERS)[number]["id"];

export function useAiProviderStatus(enabled = true) {
  const getStatus = useServerFn(getUserAiProviderStatus);
  return useQuery({ queryKey: ["user-ai-provider"], enabled, queryFn: () => getStatus({ data: {} }) });
}

export function aiProviderLabel(id: string) {
  return PROVIDERS.find((item) => item.id === id)?.label ?? id;
}

export function AiProviderSettings({ onCancel }: { onCancel: () => void }) {
  const queryClient = useQueryClient();
  const save = useServerFn(saveUserAiProvider);
  const test = useServerFn(testUserAiProvider);
  const disconnect = useServerFn(disconnectUserAiProvider);
  const status = useAiProviderStatus();
  const [edits, setEdits] = useState<{ provider?: ProviderId; model?: string }>({});
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const saved = PROVIDERS.find((item) => item.id === status.data?.provider);
  const provider = edits.provider ?? saved?.id ?? "openai";
  const option = PROVIDERS.find((item) => item.id === provider) ?? PROVIDERS[0];
  const model = edits.model ?? (provider === saved?.id ? status.data?.model ?? option.model : option.model);
  const ready = apiKey.trim().length >= 8 && Boolean(model.trim()) && (provider !== "custom" || /^https:\/\/\S+$/.test(baseUrl.trim()));
  // The address belongs to the custom option only. Never send another provider's key to it.
  const payload = () => ({ provider, model: model.trim(), apiKey: apiKey.trim(), ...(provider === "custom" ? { baseUrl: baseUrl.trim() } : {}) });
  const fail = (error: Error) => setResult({ ok: false, message: error.message });

  const testMutation = useMutation({
    mutationFn: () => test({ data: payload() }),
    onSuccess: () => setResult({ ok: true, message: "The key works with this model." }),
    onError: fail,
  });
  const saveMutation = useMutation({
    mutationFn: () => save({ data: payload() }),
    onSuccess: async () => {
      setApiKey("");
      toast.success(option.label + " key saved.");
      await queryClient.invalidateQueries({ queryKey: ["user-ai-provider"] });
      onCancel();
    },
    onError: fail,
  });
  const disconnectMutation = useMutation({
    mutationFn: () => disconnect({ data: {} }),
    onSuccess: () => {
      toast.success("Your AI key was removed. ExpertsTeam AI is active again.");
      setEdits({});
      void queryClient.invalidateQueries({ queryKey: ["user-ai-provider"] });
    },
    onError: fail,
  });
  const busy = testMutation.isPending || saveMutation.isPending;

  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); setResult(null); saveMutation.mutate(); }}>
      <div>
        <label htmlFor="ai-provider" className="text-xs font-medium text-[#CBD5E1]">Provider</label>
        <select id="ai-provider" value={provider} disabled={busy} onChange={(event) => { setEdits({ provider: event.target.value as ProviderId }); setResult(null); }}
          className={cn("mt-1.5 h-9 w-full rounded-lg border border-[#334155] bg-[#0B0F17] px-2.5 text-[13px] text-white max-sm:text-base", studioFocus)}>
          {PROVIDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </div>
      {provider === "custom" && <StudioField label="API address" type="url" placeholder="https://api.example.com/v1" value={baseUrl} onChange={(event) => { setBaseUrl(event.target.value); setResult(null); }} hint="Must start with https://"/>}
      <StudioField label="Model" maxLength={160} spellCheck={false} placeholder="Model ID from your provider" value={model} onChange={(event) => { setEdits({ provider, model: event.target.value }); setResult(null); }}/>
      <StudioField label="API key" type="password" autoComplete="new-password" placeholder={option.key} value={apiKey} onChange={(event) => { setApiKey(event.target.value); setResult(null); }}
        hint={saved ? "A key is already saved. Saving a new one replaces it." : "Stored encrypted and never shown again."}/>
      {result && (result.ok ? <p role="status" className="text-xs leading-5 text-emerald-300">{result.message}</p> : <StudioFormError message={result.message}/>)}
      <div className="flex flex-wrap gap-2">
        <StudioButton type="submit" tone="primary" disabled={!ready || busy}>{saveMutation.isPending ? "Saving" : "Save key"}</StudioButton>
        <StudioButton disabled={!ready || busy} onClick={() => { setResult(null); testMutation.mutate(); }}>{testMutation.isPending ? "Testing" : "Test key"}</StudioButton>
        {status.data
          ? <StudioButton tone="danger" className="ml-auto" disabled={disconnectMutation.isPending} onClick={async () => {
              if (await confirmDialog({ title: "Remove your AI key?", description: "The agent goes back to ExpertsTeam AI and uses your credits.", action: "Remove key", danger: true })) disconnectMutation.mutate();
            }}>Remove key</StudioButton>
          : <StudioButton tone="ghost" onClick={onCancel}>Cancel</StudioButton>}
      </div>
    </form>
  );
}
