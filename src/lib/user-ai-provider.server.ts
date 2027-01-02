import { isIP } from "node:net";
import type { GatewayRequest, GatewayResponse } from "./kilo-gateway.server";
import { SYSTEM_TEXT_BUDGET } from "./smart-processing.server";

export type UserAiProviderConfig = {
  provider: "openai" | "anthropic" | "gemini" | "openrouter" | "groq" | "together" | "deepseek" | "mistral" | "xai" | "custom";
  model: string;
  baseUrl: string | null;
  apiKey: string;
};

type TextPart = { type: "text"; text: string };
type ImagePart = { type: "image_url"; image_url: { url: string } };
type ChatContent = string | Array<TextPart | ImagePart>;
type ChatMessage = { role: string; content: ChatContent };
type JsonRecord = Record<string, unknown>;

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

function asRecord(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function safeEndpoint(provider: UserAiProviderConfig["provider"], baseUrl: string | null): URL {
  const url = new URL(baseUrl?.trim() || DEFAULT_URLS[provider]);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("AI provider endpoints must use HTTPS.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    isIP(host) !== 0 ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".test") ||
    host.endsWith(".example") ||
    host.endsWith(".invalid") ||
    host.endsWith(".onion") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
    host === "::1" ||
    host === "0.0.0.0"
  ) {
    throw new Error("Private or local AI provider endpoints are not allowed.");
  }
  return url;
}

function inputMessages(request: GatewayRequest): ChatMessage[] {
  const system = request.systemInstruction.parts.map((part) => part.text).join("\n").slice(0, SYSTEM_TEXT_BUDGET);
  const messages: ChatMessage[] = [{ role: "system", content: system }];
  for (const item of request.contents.slice(-101)) {
    const parts: Array<TextPart | ImagePart> = item.parts.flatMap((part) => {
      const values: Array<TextPart | ImagePart> = [];
      if (part.text) values.push({ type: "text", text: part.text });
      if (part.inlineData?.data) {
        values.push({
          type: "image_url",
          image_url: {
            url: "data:" + (part.inlineData.mimeType || "image/jpeg") + ";base64," + part.inlineData.data,
          },
        });
      }
      return values;
    });
    if (parts.length) {
      const firstPart = parts[0];
      messages.push({
        role: item.role === "model" ? "assistant" : "user",
        content: parts.length === 1 && firstPart?.type === "text" ? firstPart.text : parts,
      });
    }
  }
  return messages;
}

async function requestJson(url: URL, headers: HeadersInit, body: unknown, signal?: AbortSignal): Promise<JsonRecord> {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000),
  });
  const raw = await response.text();
  let parsed: JsonRecord = {};
  try {
    parsed = asRecord(raw ? JSON.parse(raw) as unknown : {});
  } catch {
    parsed = {};
  }
  if (!response.ok) {
    const error = asRecord(parsed.error);
    const message = asText(error.message) || asText(parsed.message) || raw.slice(0, 700);
    throw new Error("Your AI provider returned HTTP " + response.status + ": " + message);
  }
  return parsed;
}

function imageDataUrl(value: string) {
  const comma = value.indexOf(",");
  const mimeType = value.slice(5, value.indexOf(";"));
  return { mimeType, data: value.slice(comma + 1) };
}

export async function generateWithUserAiProvider(
  request: GatewayRequest,
  config: UserAiProviderConfig,
  signal?: AbortSignal,
): Promise<GatewayResponse> {
  const endpoint = safeEndpoint(config.provider, config.baseUrl);
  const messages = inputMessages(request);
  const maxTokens = Math.min(request.generationConfig?.maxOutputTokens ?? 4096, 16384);
  let answer = "";

  if (config.provider === "anthropic") {
    const system = asText(messages.find((message) => message.role === "system")?.content);
    const conversation = messages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "assistant" : "user",
        content: typeof message.content === "string"
          ? message.content
          : message.content.map((part) => {
              if (part.type === "image_url") {
                const image = imageDataUrl(part.image_url.url);
                return {
                  type: "image",
                  source: { type: "base64", media_type: image.mimeType, data: image.data },
                };
              }
              return { type: "text", text: part.text };
            }),
      }));
    const url = new URL("/v1/messages", endpoint);
    const data = await requestJson(
      url,
      {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
      },
      { model: config.model, max_tokens: maxTokens, system, messages: conversation },
      signal,
    );
    answer = asArray(data.content)
      .map(asRecord)
      .filter((part) => part.type === "text")
      .map((part) => asText(part.text))
      .join("");
  } else if (config.provider === "gemini") {
    const url = new URL("/v1beta/models/" + encodeURIComponent(config.model) + ":generateContent", endpoint);
    const system = asText(messages.find((message) => message.role === "system")?.content);
    const contents = messages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: typeof message.content === "string"
          ? [{ text: message.content }]
          : message.content.map((part) => {
              if (part.type === "image_url") {
                const image = imageDataUrl(part.image_url.url);
                return { inline_data: { mime_type: image.mimeType, data: image.data } };
              }
              return { text: part.text };
            }),
      }));
    const data = await requestJson(
      url,
      { "Content-Type": "application/json", "x-goog-api-key": config.apiKey },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: {
          maxOutputTokens: maxTokens,
          ...(request.generationConfig?.responseMimeType === "application/json"
            ? { responseMimeType: "application/json" }
            : {}),
        },
      },
      signal,
    );
    const candidate = asRecord(asArray(data.candidates)[0]);
    const candidateContent = asRecord(candidate.content);
    answer = asArray(candidateContent.parts).map(asRecord).map((part) => asText(part.text)).join("");
  } else {
    const baseUrl = endpoint.href.endsWith("/") ? endpoint.href : endpoint.href + "/";
    const url = new URL("chat/completions", baseUrl);
    const data = await requestJson(
      url,
      { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
      {
        model: config.model,
        messages,
        // Current OpenAI models reject max_tokens.
        ...(config.provider === "openai" ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
        ...(request.generationConfig?.responseMimeType === "application/json"
          ? { response_format: { type: "json_object" } }
          : {}),
      },
      signal,
    );
    const choice = asRecord(asArray(data.choices)[0]);
    const message = asRecord(choice.message);
    const raw = message.content;
    answer = typeof raw === "string"
      ? raw
      : asArray(raw).map(asRecord).map((part) => asText(part.text)).join("");
  }

  if (!answer.trim()) throw new Error("Your AI provider returned an empty response.");
  return { candidates: [{ finishReason: "STOP", content: { parts: [{ text: answer }] } }] };
}
