import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  disconnectUserAiProvider,
  getUserAiProviderStatus,
  saveUserAiProvider,
  testUserAiProvider,
} from "@/lib/agent.functions";

const PROVIDERS = [
  { id: "openai", label: "OpenAI", model: "gpt-4.1-mini" },
  { id: "anthropic", label: "Anthropic", model: "claude-3-7-sonnet-latest" },
  { id: "gemini", label: "Google Gemini", model: "gemini-2.5-flash" },
  { id: "openrouter", label: "OpenRouter", model: "openai/gpt-4.1-mini" },
  { id: "groq", label: "Groq", model: "llama-3.3-70b-versatile" },
  { id: "together", label: "Together AI", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo" },
  { id: "deepseek", label: "DeepSeek", model: "deepseek-chat" },
  { id: "mistral", label: "Mistral", model: "mistral-small-latest" },
  { id: "xai", label: "xAI", model: "grok-3-mini" },
  { id: "custom", label: "Custom OpenAI-compatible", model: "your-model-id" },
] as const;

export function AiProviderSettings() {
  const queryClient = useQueryClient();
  const getStatus = useServerFn(getUserAiProviderStatus);
  const save = useServerFn(saveUserAiProvider);
  const test = useServerFn(testUserAiProvider);
  const disconnect = useServerFn(disconnectUserAiProvider);
  const status = useQuery({ queryKey: ["user-ai-provider"], queryFn: () => getStatus({ data: {} }) });
  const [provider, setProvider] = useState<(typeof PROVIDERS)[number]["id"]>("openai");
  const [model, setModel] = useState("gpt-4.1-mini");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");

  const payload = () => ({ provider, model, apiKey, ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}) });
  const testMutation = useMutation({
    mutationFn: () => test({ data: payload() }),
    onSuccess: (result) => toast.success(result.message),
    onError: (error: Error) => toast.error(error.message),
  });
  const saveMutation = useMutation({
    mutationFn: () => save({ data: payload() }),
    onSuccess: () => {
      setApiKey("");
      toast.success("Your AI provider is securely connected.");
      void queryClient.invalidateQueries({ queryKey: ["user-ai-provider"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const disconnectMutation = useMutation({
    mutationFn: () => disconnect({ data: {} }),
    onSuccess: () => {
      toast.success("Personal AI provider disconnected. ExpertsTeam AI is active again.");
      void queryClient.invalidateQueries({ queryKey: ["user-ai-provider"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Card className="gap-4 p-5">
      <div>
        <h3 className="font-semibold">Your AI provider (optional)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Connect your own API key to use your preferred model. If you leave this empty, ExpertsTeam AI continues working as usual. Your key is stored encrypted and never shown again.
        </p>
      </div>
      {status.data ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
          <div>
            <p className="text-sm font-medium">Connected: {PROVIDERS.find((item) => item.id === status.data?.provider)?.label ?? status.data.provider}</p>
            <p className="text-xs text-muted-foreground">{status.data.model} · API key stored securely</p>
          </div>
          <Button size="sm" variant="outline" disabled={disconnectMutation.isPending} onClick={() => disconnectMutation.mutate()}>
            {disconnectMutation.isPending ? "Disconnecting…" : "Disconnect"}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No personal provider connected. Your existing ExpertsTeam AI gateway remains selected.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-medium">
          Provider
          <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={provider} onChange={(event) => {
            const next = PROVIDERS.find((item) => item.id === event.target.value);
            if (!next) return;
            setProvider(next.id);
            setModel(next.model);
          }}>
            {PROVIDERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-xs font-medium">
          Model ID
          <input className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model identifier" maxLength={160} />
        </label>
      </div>
      {provider === "custom" && (
        <label className="grid gap-1.5 text-xs font-medium">
          API base URL (HTTPS)
          <input className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://your-provider.example/v1" />
        </label>
      )}
      <label className="grid gap-1.5 text-xs font-medium">
        API key
        <input className="h-10 rounded-md border border-input bg-background px-3 text-sm" type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Paste your provider API key" />
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={!apiKey.trim() || testMutation.isPending} onClick={() => testMutation.mutate()}>
          {testMutation.isPending ? "Testing…" : "Test connection"}
        </Button>
        <Button disabled={!apiKey.trim() || !model.trim() || saveMutation.isPending} onClick={() => saveMutation.mutate()}>
          {saveMutation.isPending ? "Saving…" : "Save provider"}
        </Button>
      </div>
    </Card>
  );
}
