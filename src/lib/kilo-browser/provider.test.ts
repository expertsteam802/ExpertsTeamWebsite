import assert from "node:assert/strict";
import test from "node:test";
import { fetchKiloBrowserModels, requestKiloModel } from "./provider";
import type { KiloBrowserMessage, KiloBrowserModel } from "./types";

const originalFetch = globalThis.fetch;

test("Kilo Gateway OpenAI-compatible SSE streams text and native tool calls", async () => {
  const events = [
    `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: "Inspecting project " }, finish_reason: null }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "tool_1", type: "function", function: { name: "read", arguments: JSON.stringify({ filePath: "src/App.tsx" }) } }] }, finish_reason: null }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
    "data: [DONE]\n\n",
  ].join("");
  globalThis.fetch = async () => new Response(events, { status: 200, headers: { "content-type": "text/event-stream" } });
  try {
    const model: KiloBrowserModel = { provider: "kilo", model: "example/model", apiKey: "kilo_pat_test", baseUrl: "https://ai-gateway.kilo.ai/api/v1" };
    const messages: KiloBrowserMessage[] = [{ id: "u1", role: "user", content: "Inspect the project", createdAt: 1 }];
    const streamed: string[] = [];
    const result = await requestKiloModel(model, messages, [], undefined, (chunk) => streamed.push(chunk));
    assert.equal(result.text, "Inspecting project ");
    assert.equal(result.finishReason, "tool_calls");
    assert.equal(result.toolCalls.length, 1);
    const toolCall = result.toolCalls[0];
    if (!toolCall) throw new Error("Expected one Kilo tool call.");
    assert.equal(toolCall.name, "read");
    assert.equal(toolCall.arguments.filePath, "src/App.tsx");
    assert.deepEqual(streamed, ["Inspecting project "]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Kilo model catalog omits authorization and returns the full live model metadata", async () => {
  let headers: HeadersInit | undefined;
  globalThis.fetch = async (_input, init) => {
    headers = init?.headers;
    return Response.json({ data: [
      { id: "vendor/paid-model", name: "Paid model", context_length: 128000, pricing: { prompt: "0.000002", completion: "0.00001" }, preferredIndex: 2, isFree: false, mayTrainOnYourPrompts: false },
      { id: "vendor/free-model:free", name: "Free model", context_length: 64000, pricing: { prompt: "0", completion: "0" }, preferredIndex: 1, isFree: true, mayTrainOnYourPrompts: true },
      { id: "kilo-auto/efficient", name: "Auto Efficient", pricing: { prompt: "-1", completion: "-1" }, preferredIndex: 0, isFree: false },
    ] });
  };
  try {
    const models = await fetchKiloBrowserModels("kilo", "");
    assert.deepEqual(models, [
      { id: "kilo-auto/efficient", name: "Auto Efficient", preferredIndex: 0, isFree: false },
      { id: "vendor/free-model:free", name: "Free model", contextLength: 64000, preferredIndex: 1, inputPricePerMillion: 0, outputPricePerMillion: 0, isFree: true, mayTrainOnYourPrompts: true },
      { id: "vendor/paid-model", name: "Paid model", contextLength: 128000, preferredIndex: 2, inputPricePerMillion: 2, outputPricePerMillion: 10, isFree: false, mayTrainOnYourPrompts: false },
    ]);
    assert.deepEqual(headers ?? {}, {});
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider errors expose useful API response details", async () => {
  globalThis.fetch = async () => Response.json({ error: { message: "Model access is not enabled for this account." } }, { status: 403, statusText: "Forbidden" });
  try {
    await assert.rejects(
      fetchKiloBrowserModels("kilo", ""),
      /kilo request failed \(403\): Model access is not enabled for this account\./,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
