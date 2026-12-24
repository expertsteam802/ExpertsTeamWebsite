import type { KiloBrowserMessage, KiloBrowserModel, KiloBrowserToolCall } from "./types";

export type KiloProviderTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type KiloProviderResponse = {
  text: string;
  toolCalls: KiloBrowserToolCall[];
  finishReason: string;
  streamed?: boolean;
};

const DEFAULT_BASE_URL: Record<string, string> = {\n  kilo: "https://ai-gateway.kilo.ai/api/v1",
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  deepseek: "https://api.deepseek.com/v1",
  mistral: "https://api.mistral.ai/v1",
  xai: "https://api.x.ai/v1",
  custom: "",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
};

export function defaultProviderBaseUrl(provider: string) {
  return DEFAULT_BASE_URL[provider] ?? "";
}

function assertResponse(response: Response, provider: string): void {
  if (response.ok) return;
  throw new Error(`${provider} request failed (${response.status}): ${(response.statusText || "Provider error").slice(0, 180)}`);
}

function parseToolArguments(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* invalid tool arguments are returned as an empty object and reported by tool validation */ }
  }
  return {};
}

function toOpenAIMessages(messages: KiloBrowserMessage[]) {
  return messages.map((message) => {
    if (message.role === "tool") {
      return { role: "tool", tool_call_id: message.toolCallId, name: message.toolName, content: message.content };
    }
    if (message.role === "assistant" && message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }
    return { role: message.role, content: message.content };
  });
}

async function callOpenAICompatible(
  model: KiloBrowserModel,
  messages: KiloBrowserMessage[],
  tools: KiloProviderTool[],
  signal?: AbortSignal,
  onText?: (text: string) => void,
): Promise<KiloProviderResponse> {
  const baseUrl = (model.baseUrl || defaultProviderBaseUrl(model.provider)).replace(/\/+$/, "");
  if (!baseUrl) throw new Error("Add a provider API base URL before starting the browser agent.");
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${model.apiKey}`,
      ...(model.provider === "openrouter" ? { "HTTP-Referer": location.origin, "X-Title": "ExpertsTeam DevStudio" } : {}),\n      ...(model.provider === "kilo" ? { "X-KILOCODE-EDITORNAME": "ExpertsTeam DevStudio", "X-KILOCODE-FEATURE": "devstudio" } : {}),
    },
    body: JSON.stringify({
      model: model.model,
      messages: toOpenAIMessages(messages),
      tools,
      tool_choice: "auto",
      parallel_tool_calls: false,
      temperature: 0.2,
      stream: true,
    }),
    signal,
  });
  assertResponse(response, model.provider);
  if (!response.body) throw new Error("The provider returned no response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let finishReason = "stop";
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let data: { choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> }; finish_reason?: string }> };
        try { data = JSON.parse(payload); } catch { continue; }
        const choice = data.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta;
        if (delta?.content) { text += delta.content; onText?.(delta.content); }
        for (const part of delta?.tool_calls ?? []) {
          const index = part.index ?? 0;
          const current = calls.get(index) ?? { id: "", name: "", arguments: "" };
          if (part.id) current.id = part.id;
          if (part.function?.name) current.name += part.function.name;
          if (part.function?.arguments) current.arguments += part.function.arguments;
          calls.set(index, current);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([index, call]) => ({
    id: call.id || `call-${Date.now()}-${index}`,
    name: call.name,
    arguments: parseToolArguments(call.arguments),
  })).filter((call) => call.name);
  return { text, toolCalls, finishReason, streamed: true };
}

async function callAnthropic(
  model: KiloBrowserModel,
  messages: KiloBrowserMessage[],
  tools: KiloProviderTool[],
  signal?: AbortSignal,
): Promise<KiloProviderResponse> {
  const baseUrl = (model.baseUrl || defaultProviderBaseUrl("anthropic")).replace(/\/+$/, "");
  const system = messages.filter((item) => item.role === "system").map((item) => item.content).join("\n\n");
  const conversation = messages.filter((item) => item.role !== "system").map((item) => {
    if (item.role === "tool") return { role: "user", content: [{ type: "tool_result", tool_use_id: item.toolCallId, content: item.content }] };
    if (item.role === "assistant" && item.toolCalls?.length) return {
      role: "assistant",
      content: [
        ...(item.content ? [{ type: "text", text: item.content }] : []),
        ...item.toolCalls.map((call) => ({ type: "tool_use", id: call.id, name: call.name, input: parseToolArguments(call.arguments) })),
      ],
    };
    return { role: item.role === "assistant" ? "assistant" : "user", content: item.content };
  });
  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": model.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: model.model,
      max_tokens: 8192,
      system,
      messages: conversation,
      tools: tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, input_schema: tool.function.parameters })),
    }),
    signal,
  });
  assertResponse(response, "Anthropic");
  const data = await response.json() as { content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: unknown }>; stop_reason?: string };
  const parts = data.content ?? [];
  return {
    text: parts.filter((part) => part.type === "text").map((part) => part.text ?? "").join(""),
    toolCalls: parts.filter((part) => part.type === "tool_use").map((part, index) => ({
      id: part.id || `anthropic-${Date.now()}-${index}`,
      name: part.name || "",
      arguments: parseToolArguments(part.input),
    })).filter((call) => call.name),
    finishReason: data.stop_reason ?? "end_turn",
  };
}

async function callGemini(
  model: KiloBrowserModel,
  messages: KiloBrowserMessage[],
  tools: KiloProviderTool[],
  signal?: AbortSignal,
): Promise<KiloProviderResponse> {
  const baseUrl = (model.baseUrl || defaultProviderBaseUrl("gemini")).replace(/\/+$/, "");
  const contents = messages.filter((item) => item.role !== "system").map((item) => ({
    role: item.role === "assistant" ? "model" : "user",
    parts: item.role === "tool"
      ? [{ functionResponse: { name: item.toolName, response: { output: item.content } } }]
      : item.role === "assistant" && item.toolCalls?.length
        ? [
            ...(item.content ? [{ text: item.content }] : []),
            ...item.toolCalls.map((call) => ({ functionCall: { name: call.name, args: parseToolArguments(call.arguments) } })),
          ]
        : [{ text: item.content }],
  }));
  const systemInstruction = messages.find((item) => item.role === "system")?.content;
  const declarations = tools.map((tool) => ({
    name: tool.function.name,
    description: tool.function.description,
    parameters: tool.function.parameters,
  }));
  const response = await fetch(`${baseUrl}/models/${encodeURIComponent(model.model)}:generateContent?key=${encodeURIComponent(model.apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
      contents,
      tools: [{ functionDeclarations: declarations }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 8192 },
    }),
    signal,
  });
  assertResponse(response, "Google Gemini");
  const data = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; functionCall?: { name?: string; args?: unknown } }> }; finishReason?: string }> };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return {
    text: parts.map((part) => part.text ?? "").join(""),
    toolCalls: parts.filter((part) => part.functionCall?.name).map((part, index) => ({
      id: `gemini-${Date.now()}-${index}`,
      name: part.functionCall?.name ?? "",
      arguments: parseToolArguments(part.functionCall?.args),
    })),
    finishReason: data.candidates?.[0]?.finishReason ?? "STOP",
  };
}

export async function requestKiloModel(
  model: KiloBrowserModel,
  messages: KiloBrowserMessage[],
  tools: KiloProviderTool[],
  signal?: AbortSignal,
  onText?: (text: string) => void,
): Promise<KiloProviderResponse> {
  if (!model.apiKey.trim()) throw new Error("Connect a model provider before chatting with the browser agent.");
  if (!model.model.trim()) throw new Error("Choose a model before starting the browser agent.");
  if (model.provider === "anthropic") return callAnthropic(model, messages, tools, signal);
  if (model.provider === "gemini") return callGemini(model, messages, tools, signal);
  return callOpenAICompatible(model, messages, tools, signal, onText);
}

export async function fetchKiloBrowserModels(provider: KiloBrowserProvider, apiKey: string, baseUrl?: string) {
  if (provider === "anthropic" || provider === "gemini") {
    throw new Error("This provider's model list is not exposed by the browser catalog yet. Enter a model ID from the provider console.");
  }
  const base = (baseUrl || defaultProviderBaseUrl(provider)).replace(/\/+$/, "");
  const response = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  assertResponse(response, provider);
  const data = await response.json() as { data?: Array<{ id?: string; name?: string }> };
  return (data.data ?? []).map((item) => item.id).filter((id): id is string => Boolean(id)).sort();
}
