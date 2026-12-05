import { compactSmartRequest } from "./smart-processing.server";
import { generateWithUserAiProvider, type UserAiProviderConfig } from "./user-ai-provider.server";
export type GatewayRequest = {
  systemInstruction: { parts: { text: string }[] };
  contents: { role: "user" | "model"; parts: { text?: string; inlineData?: { mimeType?: string; data?: string } }[] }[];
  generationConfig?: { responseMimeType?: "application/json"; maxOutputTokens?: number };
};
export type GatewayResponse = {
  providerUsed?: "user" | "experts";
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
};

type GatewayPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

type GatewayMessage = {
  role: "system" | "user" | "assistant";
  content: string | GatewayPart[];
};

type Provider = "openapis" | "kilo";

const KILO_GATEWAY_URL = "https://ai-gateway.kilo.ai/api/v1/chat/completions";
const DEFAULT_KILO_MODEL = "kilo-auto/free";
const OPENAPIS_GATEWAY_URL = "https://api.openapis.online/openai/v1/chat/completions";
const DEFAULT_OPENAPIS_MODEL = "gpt-5.4-mini";

function toMessages(request: GatewayRequest): GatewayMessage[] {
  const system = request.systemInstruction.parts.map((part) => part.text).join("\n").slice(0, 12000);
  const messages: GatewayMessage[] = [{ role: "system", content: system }];
  for (const item of request.contents.slice(-101)) {
    const parts: GatewayPart[] = [];
    for (const part of item.parts) {
      if (part.text) parts.push({ type: "text", text: part.text });
      if (part.inlineData?.data) {
        parts.push({
          type: "image_url",
          image_url: { url: "data:" + (part.inlineData.mimeType || "image/jpeg") + ";base64," + part.inlineData.data },
        });
      }
    }
    if (!parts.length) continue;
    const hasImage = parts.some((part) => part.type === "image_url");
    messages.push({
      role: item.role === "model" ? "assistant" : "user",
      content: hasImage ? parts : parts.map((part) => part.type === "text" ? part.text : "").join("\n"),
    });
  }
  return messages;
}

function providerLabel(provider: Provider) {
  return provider === "openapis" ? "OpenAPIs" : "Kilo Gateway";
}

function isRetryableOpenApisFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /HTTP (429|5\d\d)|timed out|could not be reached|temporarily unavailable|empty response/i.test(message);
}

async function callKilo(request: GatewayRequest): Promise<GatewayResponse> {
  const payload = {
    model: DEFAULT_KILO_MODEL,
    messages: toMessages(request),
    max_tokens: Math.min(request.generationConfig?.maxOutputTokens ?? 4096, 16384),
  };
  let response: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    response = await fetch(KILO_GATEWAY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60000),
    });
    if (response.status !== 429) break;

    // Read the provider's diagnostic before deciding whether a retry can help.
    // A shared free-model IP quota is a hard stop: retrying from this same server
    // only adds load and can make the cooldown worse.
    const detail = (await response.text()).slice(0, 1200);
    const hardQuota = /free.{0,30}models?.{0,40}(?:per\s+)?ip|(?:per\s+)?ip.{0,40}free.{0,30}models?|quota\s+(?:is\s+)?exhausted|daily\s+(?:request|token)\s+limit|insufficient\s+credits/i.test(detail);
    if (hardQuota) {
      console.warn("[Kilo Gateway] Hard free-tier quota response; skipping retries:", detail);
      throw new Error("Kilo free-model shared IP quota is exhausted (HTTP 429). Normal chat and Agent Builder share this server IP, so retrying immediately will not help. Wait for the provider's quota window to reset.");
    }
    if (attempt === 2) {
      console.error("[Kilo Gateway] HTTP 429 after temporary-rate-limit retries:", detail);
      throw new Error("Kilo Gateway is temporarily rate-limiting requests (HTTP 429) after two retries. Wait briefly before trying again.");
    }
    const retryAfterHeader = response.headers.get("retry-after");
    const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
    const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1000, 4000)
      : 750 * (attempt + 1);
    console.warn("[Kilo Gateway] Temporary 429; retrying after", delayMs, "ms (attempt", attempt + 1, "of 2).");
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  if (!response) throw new Error("Kilo Gateway did not return a response.");
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    console.error("[Kilo Gateway] HTTP", response.status, detail);
    if (response.status >= 500) throw new Error("Kilo Gateway is temporarily unavailable (HTTP " + response.status + ").");
    throw new Error("Kilo Gateway request failed (HTTP " + response.status + "): " + detail);
  }
  const data = await response.json() as {
    choices?: { finish_reason?: string; message?: { content?: string | { text?: string }[] | null } }[];
    error?: { message?: string };
  };
  if (data.error?.message) throw new Error("Kilo Gateway: " + data.error.message);
  const raw = data.choices?.[0]?.message?.content;
  const text = typeof raw === "string" ? raw : raw?.map((part) => part.text ?? "").join("");
  if (!text?.trim()) throw new Error("Kilo Gateway returned an empty response.");
  return {
    candidates: [{
      finishReason: data.choices?.[0]?.finish_reason === "length" ? "MAX_TOKENS" : "STOP",
      content: { parts: [{ text }] },
    }],
  };
}

/**
 * OpenAPIs is called with genuine upstream SSE. We consume its events here and
 * adapt the completed text to the existing Gemini-shaped server contract.
 * This qualifies as a streaming request at the provider while keeping callers stable.
 */
async function callOpenApis(request: GatewayRequest): Promise<GatewayResponse> {
  const apiKey = process.env["OPENAPIS_API_KEY"]?.trim();
  if (!apiKey) throw new Error("OpenAPIs is selected but OPENAPIS_API_KEY is not configured on the server.");
  const payload: Record<string, unknown> = {
    model: (process.env["OPENAPIS_MODEL"] || DEFAULT_OPENAPIS_MODEL).trim(),
    messages: toMessages(request),
    stream: true,
    max_completion_tokens: Math.min(request.generationConfig?.maxOutputTokens ?? 4096, 16384),
  };
  if (request.generationConfig?.responseMimeType === "application/json") {
    payload.response_format = { type: "json_object" };
  }

  let response: Response;
  try {
    response = await fetch(OPENAPIS_GATEWAY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + apiKey,
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90000),
    });
  } catch (error) {
    console.error("[OpenAPIs] Streaming request failed:", error);
    throw new Error(error instanceof Error && error.name === "TimeoutError"
      ? "OpenAPIs timed out."
      : "OpenAPIs could not be reached.");
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1200);
    console.error("[OpenAPIs] HTTP", response.status, detail);
    if (response.status === 401 || response.status === 403) {
      throw new Error("OpenAPIs rejected the configured API key or model access (HTTP " + response.status + ").");
    }
    if (response.status === 429) throw new Error("OpenAPIs is temporarily busy (HTTP 429).");
    if (response.status >= 500) {
      const statusLabel = response.statusText ? " " + response.statusText : "";
      const diagnostic = detail.replace(/\\s+/g, " ").slice(0, 700);
      throw new Error(
        "OpenAPIs is temporarily unavailable (HTTP " + response.status + statusLabel + ")." +
        (diagnostic ? " Upstream detail: " + diagnostic : " The upstream gateway returned no error details."),
      );
    }
    // Some OpenAI-compatible gateways reject response_format or
    // max_completion_tokens. Drop the unsupported optional field and retry once.
    if (response.status === 400 && /response_format|json_object/i.test(detail) && "response_format" in payload) {
      delete payload.response_format;
      response = await fetch(OPENAPIS_GATEWAY_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
          Accept: "text/event-stream",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000),
      });
      if (!response.ok) {
        const retryDetail = (await response.text()).slice(0, 1000);
        throw new Error("OpenAPIs request failed (HTTP " + response.status + "): " + retryDetail);
      }
    } else if (response.status === 400 && /max_completion_tokens|unsupported parameter/i.test(detail)) {
      delete payload.max_completion_tokens;
      payload.max_tokens = Math.min(request.generationConfig?.maxOutputTokens ?? 4096, 16384);
      response = await fetch(OPENAPIS_GATEWAY_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
          Accept: "text/event-stream",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000),
      });
      if (!response.ok) {
        const retryDetail = (await response.text()).slice(0, 1000);
        throw new Error("OpenAPIs request failed (HTTP " + response.status + "): " + retryDetail);
      }
    } else {
      throw new Error("OpenAPIs request failed (HTTP " + response.status + "): " + detail);
    }
  }

  if (!response.body) throw new Error("OpenAPIs returned no streaming response body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answer = "";
  let finishReason = "STOP";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
      const events = buffer.split("\n\n");
      buffer = events.pop() ?? "";
      for (const event of events) {
        const dataLine = event.split("\n").find((line) => line.startsWith("data:"));
        if (!dataLine) continue;
        const data = dataLine.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let chunk: {
          choices?: { delta?: { content?: string | { text?: string }[] | null }; finish_reason?: string | null }[];
          error?: { message?: string };
        };
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.error?.message) throw new Error("OpenAPIs: " + chunk.error.message);
        const choice = chunk.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === "string") answer += delta;
        else if (Array.isArray(delta)) answer += delta.map((part) => part.text ?? "").join("");
        if (choice?.finish_reason === "length") finishReason = "MAX_TOKENS";
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const dataLine = buffer.split("\n").find((line) => line.startsWith("data:"));
      const data = dataLine?.slice(5).trim();
      if (data && data !== "[DONE]") {
        try {
          const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string }; finish_reason?: string | null }[] };
          answer += chunk.choices?.[0]?.delta?.content ?? "";
          if (chunk.choices?.[0]?.finish_reason === "length") finishReason = "MAX_TOKENS";
        } catch { /* Ignore a final incomplete SSE frame. */ }
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!answer.trim()) throw new Error("OpenAPIs returned an empty streaming response.");
  return { candidates: [{ finishReason, content: { parts: [{ text: answer }] } }] };
}



type KiloToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type KiloChatMessage = { role: string; content?: string | GatewayPart[] | null; tool_calls?: KiloToolCall[]; tool_call_id?: string };

function decodeSearchHtml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
}

function stripWebHtml(html: string): string {
  return decodeSearchHtml(html.replace(/<(script|style|noscript|svg|nav|footer|header|form)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).trim().slice(0, 14000);
}

async function runExpertAiWebSearch(query: string): Promise<string> {
  const url = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query.slice(0, 300));
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; ExpertAI/1.0; +https://expertsteam.giize.com)" },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Web search service returned HTTP " + response.status + ".");
  const html = await response.text();
  const results: { title: string; url: string; snippet: string }[] = [];
  const blocks = html.match(/<div class="result[^"]*"[\s\S]*?(?=<div class="result[^"]*"|<\/body>)/gi) ?? [];
  for (const block of blocks) {
    const link = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    let resultUrl = decodeSearchHtml(link[1]);
    try {
      const parsed = new URL(resultUrl, "https://duckduckgo.com");
      const redirected = parsed.searchParams.get("uddg");
      if (redirected) resultUrl = redirected;
    } catch { /* Keep the returned result URL. */ }
    if (!/^https?:\/\//i.test(resultUrl)) continue;
    const title = stripWebHtml(link[2]).slice(0, 240);
    const snippetMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/i);
    const snippet = snippetMatch ? stripWebHtml(snippetMatch[1]).slice(0, 500) : "";
    results.push({ title, url: resultUrl, snippet });
    if (results.length >= 8) break;
  }
  if (!results.length) return "No search results were returned. Tell the user the live search did not return results; do not invent sources.";
  return JSON.stringify({ searchedAt: new Date().toISOString(), results }, null, 2);
}

async function runExpertAiWebFetch(rawUrl: string): Promise<string> {
  const assertPublicUrl = (candidate: URL) => {
    const host = candidate.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const privateIpv4 = /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|224\.|240\.)/;
    if ((candidate.protocol !== "https:" && candidate.protocol !== "http:") || candidate.username || candidate.password ||
      !host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:") || privateIpv4.test(host)) {
      throw new Error("Only public HTTP and HTTPS pages can be opened.");
    }
  };
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error("The requested page URL is invalid."); }
  assertPublicUrl(url);
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; ExpertAI/1.0; +https://expertsteam.giize.com)", Accept: "text/html,text/plain,application/xhtml+xml" },
    redirect: "follow",
    signal: AbortSignal.timeout(12000),
  });
  assertPublicUrl(new URL(response.url));
  if (!response.ok) throw new Error("The page returned HTTP " + response.status + ".");
  const type = response.headers.get("content-type") ?? "";
  if (!/text\/html|text\/plain|application\/xhtml\+xml/i.test(type)) return "The page is not an HTML or plain-text document.";
  const html = (await response.text()).slice(0, 1_000_000);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? url.hostname;
  return JSON.stringify({ title: stripWebHtml(title).slice(0, 240), url: response.url, content: stripWebHtml(html) }, null, 2);
}

/**
 * Gives the regular ExpertAI chat endpoint real server-side search and page-fetch
 * tools. These are app-owned functions, not Kilo Code desktop tools.
 */
export async function* streamExpertAiWithWebSearch(
  request: GatewayRequest,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const activeRequest = compactSmartRequest(request);
  const messages: KiloChatMessage[] = toMessages(activeRequest);
  const tools = [
    { type: "function", function: { name: "search_web", description: "Search the live public internet for current facts, recent events, documentation, prices, releases, and sources. Use this whenever the answer may have changed or the user explicitly asks for a live search.", parameters: { type: "object", properties: { query: { type: "string", description: "A focused web search query." } }, required: ["query"], additionalProperties: false } } },
    { type: "function", function: { name: "open_webpage", description: "Read the contents of a public HTTP or HTTPS webpage returned by search_web.", parameters: { type: "object", properties: { url: { type: "string", description: "Exact URL returned by search_web." } }, required: ["url"], additionalProperties: false } } },
  ];
  const initial = await fetch(KILO_GATEWAY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: DEFAULT_KILO_MODEL, messages, tools, tool_choice: "auto", max_tokens: 4096 }),
    signal: signal ?? AbortSignal.timeout(60000),
  });
  if (!initial.ok) throw new Error("Kilo Gateway request failed (HTTP " + initial.status + ").");
  const initialData = await initial.json() as { choices?: { message?: { content?: string | null; tool_calls?: KiloToolCall[] }; finish_reason?: string }[]; error?: { message?: string } };
  if (initialData.error?.message) throw new Error(initialData.error.message);
  const assistant = initialData.choices?.[0]?.message;
  const toolCalls = assistant?.tool_calls ?? [];
  if (!toolCalls.length) {
    if (assistant?.content) yield assistant.content;
    else throw new Error("Kilo Gateway returned an empty response.");
    return;
  }
  messages.push({ role: "assistant", content: assistant?.content ?? null, tool_calls: toolCalls });
  const allowedCalls = toolCalls.slice(0, 4);
  const toolResults = await Promise.all(allowedCalls.map(async (call) => {
    let result: string;
    try {
      const args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
      if (call.function.name === "search_web" && typeof args.query === "string") result = await runExpertAiWebSearch(args.query);
      else if (call.function.name === "open_webpage" && typeof args.url === "string") result = await runExpertAiWebFetch(args.url);
      else result = "Unsupported web tool call or invalid arguments.";
    } catch (error) {
      result = "Tool error: " + (error instanceof Error ? error.message : String(error));
    }
    return { role: "tool", tool_call_id: call.id, content: result } as KiloChatMessage;
  }));
  messages.push(...toolResults);
  if (toolCalls.length > allowedCalls.length) messages.push({ role: "system", content: "Only four web tool calls were executed for this turn. Continue with the available results and do not claim additional pages were read." });
  const finalResponse = await fetch(KILO_GATEWAY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ model: DEFAULT_KILO_MODEL, messages, max_tokens: Math.min(request.generationConfig?.maxOutputTokens ?? 4096, 8192), stream: true }),
    signal: signal ?? AbortSignal.timeout(90000),
  });
  if (!finalResponse.ok) throw new Error("Kilo Gateway final response failed (HTTP " + finalResponse.status + ").");
  if (!finalResponse.body) throw new Error("Kilo Gateway returned no streaming response body.");
  const reader = finalResponse.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) {
        const data = event.split(/\r?\n/).find((line) => line.startsWith("data:"))?.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string | { text?: string }[] | null } }[]; error?: { message?: string } };
        if (chunk.error?.message) throw new Error(chunk.error.message);
        const delta = chunk.choices?.[0]?.delta?.content;
        const text = typeof delta === "string" ? delta : Array.isArray(delta) ? delta.map((part) => part.text ?? "").join("") : "";
        if (text) yield text;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** Stream genuine Kilo Gateway SSE deltas for conversational chat. */
export async function* streamExpertAiText(
  request: GatewayRequest,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const activeRequest = compactSmartRequest(request);
  const response = await fetch(KILO_GATEWAY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({
      model: DEFAULT_KILO_MODEL,
      messages: toMessages(activeRequest),
      max_tokens: Math.min(request.generationConfig?.maxOutputTokens ?? 4096, 16384),
      stream: true,
    }),
    signal: signal ?? AbortSignal.timeout(90000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1200);
    if (response.status === 429) {
      const hardQuota = /free.{0,30}models?.{0,40}(?:per\s+)?ip|(?:per\s+)?ip.{0,40}free.{0,30}models?|quota\s+(?:is\s+)?exhausted|daily\s+(?:request|token)\s+limit|insufficient\s+credits/i.test(detail);
      throw new Error(hardQuota ? "Kilo free-model shared IP quota is exhausted (HTTP 429)." : "Kilo Gateway is temporarily rate-limiting requests (HTTP 429).");
    }
    throw new Error("Kilo Gateway request failed (HTTP " + response.status + "): " + detail);
  }
  if (!response.body) throw new Error("Kilo Gateway returned no streaming response body.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) {
        const data = event.split(/\r?\n/).find((line) => line.startsWith("data:"))?.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        const chunk = JSON.parse(data) as {
          choices?: { delta?: { content?: string | { text?: string }[] | null } }[];
          error?: { message?: string };
        };
        if (chunk.error?.message) throw new Error("Kilo Gateway: " + chunk.error.message);
        const delta = chunk.choices?.[0]?.delta?.content;
        const text = typeof delta === "string" ? delta : Array.isArray(delta) ? delta.map((part) => part.text ?? "").join("") : "";
        if (text) yield text;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const data = buffer.split(/\r?\n/).find((line) => line.startsWith("data:"))?.slice(5).trim();
      if (data && data !== "[DONE]") {
        const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string } }[] };
        const text = chunk.choices?.[0]?.delta?.content;
        if (text) yield text;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** Shared server-side AI transport. Provider selection and credentials are server-only. */
export async function generateExpertAiContent(
  request: GatewayRequest,
  options: { provider?: Provider; fallbackToKilo?: boolean; userProvider?: UserAiProviderConfig } = {},
): Promise<GatewayResponse> {
  const activeRequest = compactSmartRequest(request);
  const provider = options.provider ?? "kilo";
  if (options.userProvider) {
    try {
      const response = await generateWithUserAiProvider(activeRequest, options.userProvider);
      return { ...response, providerUsed: "user" };
    } catch (error) {
      console.warn("[ExpertAI] User-owned provider failed; falling back to ExpertsTeam AI:", error);
      if (options.fallbackToKilo === false) throw error;
      const fallback = provider === "openapis"
        ? await callOpenApis(activeRequest).catch(() => callKilo(activeRequest))
        : await callKilo(activeRequest);
      return { ...fallback, providerUsed: "experts" };
    }
  }
  if (provider !== "kilo" && provider !== "openapis") {
    throw new Error("Unknown ExpertAI provider. Set EXPERTS_AI_PROVIDER to kilo or openapis.");
  }

  if (provider === "kilo") return { ...(await callKilo(activeRequest)), providerUsed: "experts" };

  try {
    return { ...(await callOpenApis(activeRequest)), providerUsed: "experts" };
  } catch (error) {
    // Chat can disable fallback during provider validation so test results cannot be masked.
    if (options.fallbackToKilo === false || !isRetryableOpenApisFailure(error)) throw error;
    console.warn("[ExpertAI] OpenAPIs failed transiently; falling back to Kilo Gateway:", error);
    return { ...(await callKilo(activeRequest)), providerUsed: "experts" };
  }
}
