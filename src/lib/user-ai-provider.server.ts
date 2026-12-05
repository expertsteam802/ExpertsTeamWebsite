import type { GatewayRequest, GatewayResponse } from "./kilo-gateway.server";

export type UserAiProviderConfig = {
  provider: "openai" | "anthropic" | "gemini" | "openrouter" | "groq" | "together" | "deepseek" | "mistral" | "xai" | "custom";
  model: string;
  baseUrl: string | null;
  apiKey: string;
};

const DEFAULT_URLS: Record<UserAiProviderConfig["provider"], string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  gemini: "https://generativelanguage.googleapis.com",
  openrouter: "https://openrouter.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
  together: "https://api.together.xyz/v1",
  deepseek: "https://api.deepseek.com/v1",
  mistral: "https://api.mistral.ai/v1",
  xai: "https://api.x.ai/v1",
  custom: "",
};

function safeEndpoint(provider: UserAiProviderConfig["provider"], baseUrl: string | null): URL {
  const url = new URL(baseUrl?.trim() || DEFAULT_URLS[provider]);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("AI provider endpoints must use HTTPS.");
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
      host === "::1" || host === "0.0.0.0") {
    throw new Error("Private or local AI provider endpoints are not allowed.");
  }
  return url;
}

function inputMessages(request: GatewayRequest) {
  const system = request.systemInstruction.parts.map((part) => part.text).join("\n").slice(0, 12000);
  const messages: Array<{ role: string; content: string | Array<{ type: string; text?: string; image_url?: { url: string } }> }> = [
    { role: "system", content: system },
  ];
  for (const item of request.contents.slice(-101)) {
    const parts = item.parts.flatMap((part) => {
      const values: Array<{ type: string; text?: string; image_url?: { url: string } }> = [];
      if (part.text) values.push({ type: "text", text: part.text });
      if (part.inlineData?.data) values.push({ type: "image_url", image_url: { url: "data:" + (part.inlineData.mimeType || "image/jpeg") + ";base64," + part.inlineData.data } });
      return values;
    });
    if (parts.length) messages.push({ role: item.role === "model" ? "assistant" : "user", content: parts.length === 1 && parts[0].type === "text" ? parts[0].text! : parts });
  }
  return messages;
}

async function requestJson(url: URL, headers: HeadersInit, body: unknown): Promise<any> {
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  const raw = await response.text();
  let parsed: any;
  try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = {}; }
  if (!response.ok) {
    const message = typeof parsed?.error?.message === "string" ? parsed.error.message :
      typeof parsed?.message === "string" ? parsed.message : raw.slice(0, 700);
    throw new Error("Your AI provider returned HTTP " + response.status + ": " + message);
  }
  return parsed;
}

export async function generateWithUserAiProvider(request: GatewayRequest, config: UserAiProviderConfig): Promise<GatewayResponse> {
  const endpoint = safeEndpoint(config.provider, config.baseUrl);
  const messages = inputMessages(request);
  const maxTokens = Math.min(request.generationConfig?.maxOutputTokens ?? 4096, 16384);
  let answer = "";

  if (config.provider === "anthropic") {
    const system = messages.find((message) => message.role === "system")?.content;
    const conversation = messages.filter((message) => message.role !== "system").map((message) => ({
      role: message.role === "assistant" ? "assistant" : "user",
      content: typeof message.content === "string" ? message.content : message.content.map((part) =>
        part.type === "image_url" ? { type: "image", source: { type: "base64", media_type: part.image_url!.url.slice(5, part.image_url!.url.indexOf(";")), data: part.image_url!.url.split(",")[1] } } : { type: "text", text: part.text }),
    }));
    const url = new URL("/v1/messages", endpoint);
    const data = await requestJson(url, { "Content-Type": "application/json", "x-api-key": config.apiKey, "anthropic-version": "2023-06-01" }, { model: config.model, max_tokens: maxTokens, system, messages: conversation });
    answer = (data.content ?? []).filter((part: any) => part.type === "text").map((part: any) => part.text).join("");
  } else if (config.provider === "gemini") {
    const url = new URL("/v1beta/models/" + encodeURIComponent(config.model) + ":generateContent", endpoint);
    url.searchParams.set("key", config.apiKey);
    const system = messages.find((message) => message.role === "system")?.content;
    const contents = messages.filter((message) => message.role !== "system").map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: typeof message.content === "string" ? [{ text: message.content }] : message.content.map((part) =>
        part.type === "image_url" ? { inline_data: { mime_type: part.image_url!.url.slice(5, part.image_url!.url.indexOf(";")), data: part.image_url!.url.split(",")[1] } } : { text: part.text }),
    }));
    const data = await requestJson(url, { "Content-Type": "application/json" }, { systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens: maxTokens } });
    answer = (data.candidates?.[0]?.content?.parts ?? []).map((part: any) => part.text ?? "").join("");
  } else {
    const url = new URL("/chat/completions", endpoint.toString().replace(/\/$/, "") + "/");
    const data = await requestJson(url, { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey }, {
      model: config.model,
      messages,
      max_tokens: maxTokens,
      ...(request.generationConfig?.responseMimeType === "application/json" ? { response_format: { type: "json_object" } } : {}),
    });
    const raw = data.choices?.[0]?.message?.content;
    answer = typeof raw === "string" ? raw : Array.isArray(raw) ? raw.map((part: any) => part.text ?? "").join("") : "";
  }
  if (!answer.trim()) throw new Error("Your AI provider returned an empty response.");
  return { candidates: [{ finishReason: "STOP", content: { parts: [{ text: answer }] } }] };
}
