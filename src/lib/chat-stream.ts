/** Shared by the chat endpoint and the chat page. Keep it free of server-only imports. */
export type ChatSource = { title: string; url: string };

export type ChatStreamEvent =
  | { type: "status"; label: string }
  | { type: "sources"; sources: ChatSource[] }
  | { type: "finish"; reason: "length" };

export type ChatErrorCode = "guest_limit" | "signin" | "busy" | "unavailable" | "invalid";

export class ChatRequestError extends Error {
  constructor(
    message: string,
    readonly code: ChatErrorCode = "unavailable",
  ) {
    super(message);
    this.name = "ChatRequestError";
  }
}

/**
 * Some models print their private reasoning inside a leading <think> block.
 * Hold text back only while it could still be that tag, then drop the block.
 */
export function createThoughtFilter() {
  const open = "<think>";
  const close = "</think>";
  let held = "";
  let mode: "start" | "thinking" | "visible" = "start";
  const advance = (): string => {
    if (mode === "start") {
      const lead = held.trimStart();
      if (lead.length < open.length && open.startsWith(lead)) return "";
      mode = lead.startsWith(open) ? "thinking" : "visible";
    }
    if (mode === "thinking") {
      const end = held.indexOf(close);
      if (end < 0) return "";
      held = held.slice(end + close.length).trimStart();
      mode = "visible";
    }
    const text = held;
    held = "";
    return text;
  };
  return {
    push(text: string): string {
      if (mode === "visible" && !held) return text;
      held += text;
      return advance();
    },
    /** Release text that only looked like the start of a tag. */
    flush(): string {
      const text = mode === "start" ? held : "";
      held = "";
      return text;
    },
  };
}

/** Questions the built-in guide answers; a web search would only add noise. */
export function isAssistantOrSiteQuestion(text: string): boolean {
  const value = text.trim();
  if (value.length > 300) return false;
  return /\bwho\s+(?:are|r)\s+(?:you|u)\b|\btell me (?:more )?about (?:yourself|you|this (?:site|website|app|platform))\b|\bwho (?:created|made|built|owns?) (?:you|this (?:site|website|app|platform))\b|\b(?:expertsteam|experts team|devstudio|dev studio|expert intelligence|chrisexpert)\b/i.test(
    value,
  );
}

type WireChunk = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  event?: ChatStreamEvent;
  error?: string;
  code?: ChatErrorCode;
};

/** Read one chat response. Throws on a server-sent error; text already received was passed on. */
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  handlers: { onText: (text: string) => void; onEvent?: (event: ChatStreamEvent) => void },
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const consume = (block: string) => {
    const payload = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    if (!payload || payload === "[DONE]") return;
    let chunk: WireChunk;
    try {
      chunk = JSON.parse(payload) as WireChunk;
    } catch {
      return;
    }
    if (chunk.error) throw new ChatRequestError(chunk.error, chunk.code);
    if (chunk.event) handlers.onEvent?.(chunk.event);
    const text = (chunk.candidates?.[0]?.content?.parts ?? [])
      .filter((part) => !part.thought)
      .map((part) => part.text ?? "")
      .join("");
    if (text) handlers.onText(text);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = done ? "" : (blocks.pop() ?? "");
      for (const block of blocks) consume(block);
      if (done) break;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

const HISTORY_MESSAGES = 60;
const HISTORY_MESSAGE_CHARS = 24_000;
const HISTORY_TOTAL_CHARS = 200_000;

/** Newest turns first within the endpoint's size limits, returned in reading order. */
export function buildChatHistory(
  messages: { role: string; content: string }[],
): { role: string; content: string }[] {
  const kept: { role: string; content: string }[] = [];
  let total = 0;
  for (const message of messages.slice(-HISTORY_MESSAGES).reverse()) {
    const content =
      message.content.length > HISTORY_MESSAGE_CHARS
        ? message.content.slice(0, HISTORY_MESSAGE_CHARS / 2) +
          "\n[…]\n" +
          message.content.slice(-HISTORY_MESSAGE_CHARS / 2)
        : message.content;
    if (total + content.length > HISTORY_TOTAL_CHARS) break;
    total += content.length;
    kept.unshift({ role: message.role, content });
  }
  return kept;
}
