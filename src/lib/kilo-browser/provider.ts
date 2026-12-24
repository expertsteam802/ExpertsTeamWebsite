import type { KiloBrowserMessage, KiloBrowserModel, KiloBrowserProvider, KiloBrowserToolCall } from "./types";

export type KiloBrowserCatalogModel = {
  id: string;
  name: string;
  description?: string;
  contextLength?: number;
  preferredIndex?: number;
  inputPricePerMillion?: number;
  outputPricePerMillion?: number;
  isFree?: boolean;
  mayTrainOnYourPrompts?: boolean;
};

export type KiloProviderTool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

type KiloSsePayload = {
  type?: string;
  index?: number;
  message?: string;
  error?: { message?: string };
  choices?: Array<{
    finish_reason?: string | null;
    delta?: {
      content?: string;
      tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
    };
  }>;
  content_block?: { type?: string; id?: string; name?: string; input?: Record<string, unknown> };
  delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string | null };
};

export type KiloProviderResponse = {
  text: string;
  toolCalls: KiloBrowserToolCall[];
  finishReason: string;
  streamed?: boolean;
};

const DEFAULT_BASE_URL: Record<string, string> = {
  kilo: "https://ai-gateway.kilo.ai/api/v1",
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

async function assertResponse(response: Response, provider: string): Promise<void> {
  if (response.ok) return;
  let detail = response.statusText || "Provider error";
  try {
    const payload = await response.clone().json() as { error?: { message?: string } | string; message?: string; detail?: string };
    const nested = typeof payload.error === "string" ? payload.error : payload.error?.message;
    detail = nested || payload.message || payload.detail || detail;
  } catch {
    try { detail = (await response.clone().text()).slice(0, 400) || detail; } catch { /* retain status text */ }
  }
  detail = String(detail).replace(/Bearer\\s+[^\\s,;]+/gi, "Bearer [redacted]").replace(/(?:sk-[A-Za-z0-9_-]{12,}|kilo_pat_[A-Za-z0-9_-]{8,})/g, "[redacted]").slice(0, 400);
  throw new Error(`${provider} request failed (${response.status}): ${detail}`);
}

function timedSignal(signal: AbortSignal | undefined, timeoutMs: number) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, timeout };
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
      ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {}),
      ...(model.provider === "openrouter" ? { "HTTP-Referer": location.origin, "X-Title": "ExpertsTeam DevStudio" } : {}),
      ...(model.provider === "kilo" ? { "X-KILOCODE-EDITORNAME": "ExpertsTeam DevStudio", "X-KILOCODE-FEATURE": "devstudio" } : {}),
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
    ...(signal ? { signal } : {}),
  });
  await assertResponse(response, model.provider);
  if (!response.body) throw new Error("The provider returned no response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName = "";
  let dataLines: string[] = [];
  let text = "";
  let finishReason = "stop";
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  const consume = (payload: string, event: string) => {
    if (!payload || payload === "[DONE]") return;
    let data: KiloSsePayload;
    try { data = JSON.parse(payload); } catch { return; }

    // OpenAI-compatible SSE (OpenAI, OpenRouter, Groq, etc.).
    const choice = data.choices?.[0];
    if (choice) {
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta ?? {};
      if (typeof delta.content === "string" && delta.content) {
        text += delta.content;
        onText?.(delta.content);
      }
      for (const part of delta.tool_calls ?? []) {
        const index = Number(part.index ?? 0);
        const current = calls.get(index) ?? { id: "", name: "", arguments: "" };
        if (part.id) current.id = part.id;
        if (part.function?.name) current.name += part.function.name;
        if (part.function?.arguments) current.arguments += part.function.arguments;
        calls.set(index, current);
      }
      return;
    }

    // Kilo Gateway streams Anthropic-compatible message/content-block events.
    const type = String(data.type ?? event);
    if (type === "content_block_start") {
      const block = data.content_block ?? {};
      if (block.type === "tool_use") {
        const index = Number(data.index ?? calls.size);
        calls.set(index, {
          id: String(block.id ?? `kilo-tool-${index}`),
          name: String(block.name ?? ""),
          arguments: block.input && Object.keys(block.input).length ? JSON.stringify(block.input) : "",
        });
      }
      return;
    }
    if (type === "content_block_delta") {
      const delta = data.delta ?? {};
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        text += delta.text;
        onText?.(delta.text);
      } else if (delta.type === "input_json_delta") {
        const index = Number(data.index ?? Math.max(0, calls.size - 1));
        const current = calls.get(index);
        if (current && typeof delta.partial_json === "string") current.arguments += delta.partial_json;
      }
      return;
    }
    if (type === "message_delta") {
      const reason = data.delta?.stop_reason;
      if (reason) finishReason = String(reason);
      return;
    }
    if (type === "error") {
      const message = data.error?.message ?? data.message ?? "The Kilo Gateway stream failed.";
      throw new Error(String(message));
    }
  };
  const flushEvent = () => {
    if (dataLines.length) consume(dataLines.join("\n"), eventName);
    dataLines = [];
    eventName = "";
  };
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const raw of lines) {
        const line = raw.replace(/\r$/, "");
        if (!line) { flushEvent(); continue; }
        if (line.startsWith(":")) continue;
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      if (buffer.startsWith("data:")) dataLines.push(buffer.slice(5).trimStart());
      else if (buffer.startsWith("event:")) eventName = buffer.slice(6).trim();
    }
    flushEvent();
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
    ...(signal ? { signal } : {}),
  });
  await assertResponse(response, "Anthropic");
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
    ...(signal ? { signal } : {}),
  });
  await assertResponse(response, "Google Gemini");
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
  if (!model.apiKey.trim() && model.provider !== "kilo") throw new Error("Connect a model provider before chatting with the browser agent.");
  if (!model.model.trim()) throw new Error("Choose a model before starting the browser agent.");
  const request = timedSignal(signal, 45_000);
  try {
    if (model.provider === "anthropic") return await callAnthropic(model, messages, tools, request.signal);
    if (model.provider === "gemini") return await callGemini(model, messages, tools, request.signal);
    return await callOpenAICompatible(model, messages, tools, request.signal, onText);
  } catch (error) {
    if (request.timeout.aborted && !signal?.aborted) {
      throw new Error(`${model.provider} did not respond within 45 seconds. Check the selected model, API key, and provider availability, then retry.`);
    }
    throw error;
  }
}

export async function fetchKiloBrowserModels(provider: KiloBrowserProvider, apiKey: string, baseUrl?: string): Promise<KiloBrowserCatalogModel[]> {
  // Kilo Gateway explicitly publishes its complete model catalogue without authentication.
  // Do not hide paid models or invent a static shortlist: the gateway owns availability,
  // pricing, aliases, and free-tier status.
  const base = (baseUrl || defaultProviderBaseUrl(provider)).replace(/\/+$/, "");
  if (!base) throw new Error("Add a provider API base URL before loading models.");
  const request = timedSignal(undefined, 15_000);
  let response: Response;
  try {
    response = await fetch(`${base}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: request.signal,
    });
  } catch (error) {
    if (request.timeout.aborted) throw new Error(`${provider} model catalogue did not respond within 15 seconds.`);
    throw error;
  }
  await assertResponse(response, provider);
  const data = await response.json() as { data?: Array<{ id?: string; name?: string; description?: string; context_length?: number; contextLength?: number; pricing?: { prompt?: string | number; completion?: string | number }; preferredIndex?: number; isFree?: boolean; mayTrainOnYourPrompts?: boolean }> };
  return (data.data ?? [])
    .filter((item): item is typeof item & { id: string } => typeof item.id === "string" && item.id.length > 0)
    .map((item) => ({
      id: item.id,
      name: item.name || item.id,
      ...(item.description ? { description: item.description } : {}),
      ...(typeof (item.context_length ?? item.contextLength) === "number" ? { contextLength: item.context_length ?? item.contextLength } : {}),
      ...(typeof item.preferredIndex === "number" ? { preferredIndex: item.preferredIndex } : {}),
      ...(Number.isFinite(Number(item.pricing?.prompt)) && Number(item.pricing?.prompt) >= 0 ? { inputPricePerMillion: Number(item.pricing?.prompt) * 1_000_000 } : {}),
      ...(Number.isFinite(Number(item.pricing?.completion)) && Number(item.pricing?.completion) >= 0 ? { outputPricePerMillion: Number(item.pricing?.completion) * 1_000_000 } : {}),
      ...(typeof item.isFree === "boolean" ? { isFree: item.isFree } : {}),
      ...(typeof item.mayTrainOnYourPrompts === "boolean" ? { mayTrainOnYourPrompts: item.mayTrainOnYourPrompts } : {}),
    }))
    .sort((a, b) => (a.preferredIndex ?? Number.MAX_SAFE_INTEGER) - (b.preferredIndex ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
}
