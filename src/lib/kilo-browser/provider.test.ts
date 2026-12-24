import assert from "node:assert/strict";
import test from "node:test";
import { fetchKiloBrowserModels, requestKiloModel } from "./provider";
import type { KiloBrowserMessage, KiloBrowserModel } from "./types";

const originalFetch = globalThis.fetch;

test("Kilo Gateway Anthropic-compatible SSE streams text and native tool calls", async () => {
  const events = [
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1"}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Inspecting project "}}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tool_1","name":"read","input":{}}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"filePath\\":\\"/experts-project/src/App.tsx\\"}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ].join("");
  globalThis.fetch = async () => new Response(events, { status: 200, headers: { "content-type": "text/event-stream" } });
  try {
    const model: KiloBrowserModel = { provider: "kilo", model: "example/model", apiKey: "kilo_pat_test", baseUrl: "https://ai-gateway.kilo.ai/api/v1" };
    const messages: KiloBrowserMessage[] = [{ id: "u1", role: "user", content: "Inspect the project", createdAt: 1 }];
    const streamed: string[] = [];
    const result = await requestKiloModel(model, messages, [], undefined, (chunk) => streamed.push(chunk));
    assert.equal(result.text, "Inspecting project ");
    assert.equal(result.finishReason, "tool_use");
    assert.equal(result.toolCalls.length, 1);
    const toolCall = result.toolCalls[0];
    if (!toolCall) throw new Error("Expected one Kilo tool call.");
    assert.equal(toolCall.name, "read");
    assert.equal(toolCall.arguments.filePath, "/experts-project/src/App.tsx");
    assert.deepEqual(streamed, ["Inspecting project "]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Kilo model catalog omits authorization and returns the full live model metadata", async () => {
  let headers: HeadersInit | undefined;
  globalThis.fetch = async (_input, init) => {
    headers = init?.headers;
    return Response.json({ data: [{ id: "vendor/paid-model", name: "Paid model", context_length: 128000, isFree: false }, { id: "vendor/free-model:free", name: "Free model", context_length: 64000, isFree: true }] });
  };
  try {
    const models = await fetchKiloBrowserModels("kilo", "");
    assert.deepEqual(models, [
      { id: "vendor/free-model:free", name: "Free model", contextLength: 64000, isFree: true },
      { id: "vendor/paid-model", name: "Paid model", contextLength: 128000, isFree: false },
    ]);
    assert.deepEqual(headers ?? {}, {});
  } finally {
    globalThis.fetch = originalFetch;
  }
});
