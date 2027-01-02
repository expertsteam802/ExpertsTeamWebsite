import assert from "node:assert/strict";
import test from "node:test";
import {
  buildChatHistory,
  ChatRequestError,
  createThoughtFilter,
  isAssistantOrSiteQuestion,
  readChatStream,
  type ChatStreamEvent,
} from "./chat-stream";
import {
  codeFileName,
  dateGroup,
  joinAttachments,
  splitAttachments,
  toSpeakableText,
} from "./chat-format";
import { parseInline, parseMarkdown } from "./chat-markdown";
import { streamExpertAiWithWebSearch, type ChatTurnOptions } from "./kilo-gateway.server";

const stream = (...chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
const textChunk = (text: string) =>
  "data: " + JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) + "\n\n";
const gatewayChunk = (content: string, finish?: string) =>
  "data: " +
  JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish ?? null }] }) +
  "\n\n";

test("chat stream keeps blank pieces and events split across reads", async () => {
  const wire =
    textChunk("One") +
    ": keep-alive\n\n" +
    textChunk("\n\n") +
    "data: " +
    JSON.stringify({ event: { type: "status", label: "Searching the web" } }) +
    "\n\n" +
    textChunk("Two") +
    "data: [DONE]\n\n";
  let text = "";
  const events: ChatStreamEvent[] = [];
  await readChatStream(stream(wire.slice(0, 25), wire.slice(25, 90), wire.slice(90)), {
    onText: (part) => {
      text += part;
    },
    onEvent: (event) => events.push(event),
  });
  assert.equal(text, "One\n\nTwo");
  assert.deepEqual(events, [{ type: "status", label: "Searching the web" }]);
});

test("chat stream keeps the text received before a server error", async () => {
  let text = "";
  await assert.rejects(
    readChatStream(
      stream(
        textChunk("Half"),
        "data: " + JSON.stringify({ error: "Busy", code: "busy" }) + "\n\n",
      ),
      {
        onText: (part) => {
          text += part;
        },
      },
    ),
    (error: unknown) => error instanceof ChatRequestError && error.code === "busy",
  );
  assert.equal(text, "Half");
});

test("private reasoning is removed and ordinary text is untouched", () => {
  const thought = createThoughtFilter();
  assert.equal(
    ["<th", "ink>secret", "</think>\n\nHi", " there"].map((part) => thought.push(part)).join("") +
      thought.flush(),
    "Hi there",
  );
  const plain = createThoughtFilter();
  assert.equal(
    ["<", "div>", " ok"].map((part) => plain.push(part)).join("") + plain.flush(),
    "<div> ok",
  );
});

test("history stays inside the endpoint limits and keeps the newest turns", () => {
  const history = buildChatHistory(
    Array.from({ length: 90 }, (_, index) => ({
      role: "user",
      content: index + "x".repeat(30_000),
    })),
  );
  assert.ok(history.reduce((total, item) => total + item.content.length, 0) <= 200_000);
  assert.ok(history.at(-1)?.content.startsWith("89"));
});

test("attachments round trip and stay out of the visible message", () => {
  const content = joinAttachments("Read this", [
    { name: "a.txt", text: "first\n\nsecond" },
    { name: "b.md", text: "# B" },
  ]);
  assert.deepEqual(splitAttachments(content), {
    text: "Read this",
    files: [
      { name: "a.txt", text: "first\n\nsecond" },
      { name: "b.md", text: "# B" },
    ],
  });
});

test("speech text drops markup, code and addresses", () => {
  assert.equal(
    toSpeakableText("## Title\n\n- **Bold** [link](https://a.test)\n\n```js\nx\n```"),
    "Title. Bold link. (code is shown in the chat)",
  );
});

test("dates are grouped by calendar day", () => {
  const now = new Date(2027, 0, 10, 1);
  assert.equal(dateGroup(new Date(2027, 0, 10, 0, 30).toISOString(), now), "Today");
  assert.equal(dateGroup(new Date(2027, 0, 9, 23).toISOString(), now), "Yesterday");
  assert.equal(dateGroup(new Date(2026, 10, 1).toISOString(), now), "Older");
  assert.equal(codeFileName("python"), "snippet.py");
});

test("markdown keeps nested lists, numbering, tables and unfinished code", () => {
  const blocks = parseMarkdown(
    "3. One\n   - inner\n     ```js\n     let a = `b`;\n     ```\n4. Two\n\n| A | B |\n|:-:|--:|\n| 1 | x \\| y |\n\n```html\n<p>",
  );
  const [list, table, code] = blocks;
  assert.equal(blocks.length, 3);
  assert.ok(list?.type === "list" && list.start === 3 && list.items.length === 2);
  const inner = list.items[0]?.children[0];
  assert.ok(
    inner?.type === "list" &&
      inner.items[0]?.children[0]?.type === "code" &&
      inner.items[0].children[0].code === "let a = `b`;",
  );
  assert.ok(
    table?.type === "table" &&
      table.rows[0]?.[1] === "x | y" &&
      table.align.join() === "center,right",
  );
  assert.ok(code?.type === "code" && !code.closed && code.language === "html");
});

test("inline markdown leaves names and sums alone and refuses unsafe links", () => {
  assert.deepEqual(parseInline("snake_case_name and 2 * 3 * 4"), [
    { type: "text", text: "snake_case_name and 2 * 3 * 4" },
  ]);
  assert.ok(!parseInline("[x](javascript:alert(1))").some((node) => node.type === "link"));
  const link = parseInline("See https://a.test/b.")[1];
  assert.ok(link?.type === "link" && link.url === "https://a.test/b");
});

test("site and assistant questions do not need the web", () => {
  assert.ok(isAssistantOrSiteQuestion("who are you?"));
  assert.ok(isAssistantOrSiteQuestion("What is DevStudio"));
  assert.ok(!isAssistantOrSiteQuestion("who is the president of Rwanda"));
});

async function askGateway(text: string, chat: ChatTurnOptions, systemText = "Rules.") {
  const original = globalThis.fetch;
  const calls: { url: string; body: string }[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? "") });
    if (!String(url).includes("kilo")) throw new Error("offline");
    return new Response(
      gatewayChunk("Hello") +
        gatewayChunk("\n\n") +
        gatewayChunk("- item", "length") +
        "data: [DONE]\n\n",
    );
  }) as typeof fetch;
  try {
    let answer = "";
    for await (const part of streamExpertAiWithWebSearch(
      {
        systemInstruction: { parts: [{ text: systemText }] },
        contents: [{ role: "user", parts: [{ text }] }],
      },
      undefined,
      undefined,
      undefined,
      chat,
    ))
      answer += part;
    return { answer, calls };
  } finally {
    globalThis.fetch = original;
  }
}

test("a greeting is one request, keeps line breaks and sends the full instructions", async () => {
  const events: ChatStreamEvent[] = [];
  const { answer, calls } = await askGateway(
    "hi",
    { onEvent: (event) => events.push(event) },
    "START " + "rule ".repeat(5000) + "END",
  );
  assert.equal(answer, "Hello\n\n- item");
  assert.equal(calls.length, 1);
  assert.ok(
    calls[0]?.body.includes("START") &&
      calls[0].body.includes("END") &&
      !calls[0].body.includes("compacted"),
  );
  assert.deepEqual(events.at(-1), { type: "finish", reason: "length" });
});

test("web search follows the switch, and words inside pasted code do not start it", async () => {
  const code = "Explain this\n```js\nconst current = latest;\n```";
  assert.equal((await askGateway(code, {})).calls.length, 1);
  assert.equal((await askGateway("latest news today", { webSearch: "off" })).calls.length, 1);
  const events: ChatStreamEvent[] = [];
  await askGateway("hi", { webSearch: "on", onEvent: (event) => events.push(event) });
  assert.deepEqual(events[0], { type: "status", label: "Searching the web" });
});

test("the chat endpoint streams text and events, keeps preferences out of the question and saves file text", async () => {
  process.env.SUPABASE_URL = "https://db.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "public";
  const { Route } = await import("../routes/api.ai.stream");
  const handlers = (
    Route.options as unknown as {
      server: { handlers: { POST: (input: { request: Request }) => Promise<Response> } };
    }
  ).server.handlers;
  const original = globalThis.fetch;
  const asked: { messages: { role: string; content: string }[] }[] = [];
  const saved: string[] = [];
  let status = 200;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/auth/v1/user"))
      return Response.json({ id: "11111111-1111-4111-8111-111111111111", aud: "authenticated" });
    if (url.includes("/rest/v1/")) {
      if (init?.method === "PATCH") saved.push(String(init.body));
      return Response.json([]);
    }
    asked.push(JSON.parse(String(init?.body)));
    return status === 200
      ? new Response(
          gatewayChunk("Hi") + gatewayChunk("\n") + gatewayChunk("there") + "data: [DONE]\n\n",
        )
      : new Response("no", { status });
  }) as typeof fetch;
  const post = (body: unknown) =>
    handlers.POST({
      request: new Request("https://site.test/api/ai/stream", {
        method: "POST",
        headers: { Authorization: "Bearer a.b.c", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  try {
    const response = await post({
      prompt: "Read it",
      customInstructions: "Call me Sam",
      messageId: "22222222-2222-4222-8222-222222222222",
      attachments: [{ name: "a.txt", mimeType: "text/plain", text: "the latest current news" }],
    });
    let text = "";
    await readChatStream(response.body!, {
      onText: (part) => {
        text += part;
      },
    });
    assert.equal(text, "Hi\nthere");
    assert.equal(asked.length, 1);
    assert.ok(
      asked[0]?.messages[0]?.content.includes("Call me Sam") &&
        asked[0].messages[0].content.includes("Never use faith language to shame"),
    );
    assert.ok(
      asked[0]?.messages.at(-1)?.content.startsWith("Read it") &&
        !asked[0]?.messages.at(-1)?.content.includes("Sam"),
    );
    assert.ok(saved[0]?.includes("Attachment a.txt"));
    status = 400;
    const failed = await post({ prompt: "hello" });
    await assert.rejects(
      readChatStream(failed.body!, { onText: () => undefined }),
      (error: unknown) => error instanceof ChatRequestError && !/kilo/i.test(error.message),
    );
  } finally {
    globalThis.fetch = original;
  }
});
