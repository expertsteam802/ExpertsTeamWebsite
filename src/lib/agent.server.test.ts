import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { executeAgentCommands, repairMissingStylesheetImports, runAgent, runAgentChat, runAgentPlan } from "./agent.server";
import { generateExpertAiContent } from "./kilo-gateway.server";
import { buildAgentLaunchContext, EXPERTS_AGENT_BEHAVIOR_CONFIG, EXPERTS_AGENT_BEHAVIOR_GUIDE } from "./agent-behavior.config";
import { AI_SYSTEM_PROMPT, AI_WORKSPACE_PROMPT, EXPERTAI_FAITH_GUIDANCE, EXPERTSTEAM_CREATOR_GUIDANCE, EXPERTSTEAM_SITE_GUIDANCE } from "./ai-prompt";
import { compactSmartContents, estimateSmartTokens, SYSTEM_TEXT_BUDGET } from "./smart-processing.server";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const input = { prompt: "Build a game", files: {}, history: [] };

test("Kilo Gateway retries a rate-limited request once using Retry-After", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) return new Response("rate limited", {
      status: 429,
      headers: { "retry-after": "0.01" },
    });
    return new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: "Recovered response" } }],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const response = await generateExpertAiContent({
    systemInstruction: { parts: [{ text: "test" }] },
    contents: [{ role: "user", parts: [{ text: "hello" }] }],
  });
  assert.equal(calls, 2);
  assert.equal(response.candidates?.[0]?.content?.parts?.[0]?.text, "Recovered response");
});

test("agent file tools list, read, search, write and delete project files", () => {
  const initial = {
    "src/App.tsx": "export default function App() { return <main>Hello</main>; }",
    "src/index.css": "body { color: black; }",
    "README.md": "# Project",
  };
  const result = executeAgentCommands(initial, [
    { tool: "list_files", prefix: "src/" },
    { tool: "read_file", path: "src/App.tsx" },
    { tool: "search_files", query: "Hello" },
    { tool: "write_file", path: "src/App.tsx", content: "export default function App() { return <main>Updated</main>; }" },
    { tool: "delete_file", path: "README.md" },
  ]);
  assert.equal(result.changedFiles["src/App.tsx"], "export default function App() { return <main>Updated</main>; }");
  assert.equal(result.changedFiles["README.md"], null);
  assert.equal(result.results.length, 5);
  assert.match(result.results[0] ?? "", /src\/App.tsx/);
  assert.match(result.results[1] ?? "", /Hello/);
  assert.match(result.results[2] ?? "", /src\/App.tsx/);
});

test("agent file tools refuse locked and sensitive files", () => {
  const result = executeAgentCommands(
    { "src/App.tsx": "safe", ".env": "secret" },
    [
      { tool: "write_file", path: "src/App.tsx", content: "changed" },
      { tool: "read_file", path: ".env" },
    ],
    new Set(["src/App.tsx"]),
  );
  assert.equal(result.changedFiles["src/App.tsx"], undefined);
  assert.match(result.results[0] ?? "", /locked/);
  const unsafe = executeAgentCommands({}, [
    { tool: "write_file", path: "../outside.ts", content: "unsafe" },
  ]);
  assert.match(unsafe.results[0] ?? "", /unsafe path/i);
});

test("agent repairs a missing stylesheet import by reusing style.css", () => {
  const files = repairMissingStylesheetImports({
    "src/main.tsx": 'import "./index.css";',
    "style.css": "body { background: #111; }",
  });
  assert.match(files["src/index.css"] ?? "", /@import "..\/style.css"/);
});

test("agent creates a minimal stylesheet when an imported CSS entry is missing", () => {
  const files = repairMissingStylesheetImports({ "src/main.tsx": 'import "./index.css";' });
  assert.match(files["src/index.css"] ?? "", /box-sizing: border-box/);
});

test("Agent chat forwards attached visual references to ExpertAI", async () => {
  let sawImage = false;
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      messages?: { content?: { type?: string; image_url?: { url?: string } }[] }[];
    };
    sawImage = Boolean(body.messages?.some((message) =>
      Array.isArray(message.content) && message.content.some((part) =>
        part.type === "image_url" && part.image_url?.url?.startsWith("data:image/webp;base64,"),
      ),
    ));
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: "I can see the screenshot." } }] });
  }) as typeof fetch;

  const result = await runAgentChat({
    prompt: "What is in this screenshot?",
    files: {},
    history: [],
    referenceImages: [{ name: "screen.webp", mimeType: "image/webp", data: "aGVsbG8=" }],
  });
  assert.match(result.message, /see the screenshot/i);
  assert.equal(sawImage, true);
});

test("ExpertAI anonymous gateway receives a larger output budget and returns normalized text", async () => {
  let requestBody: { model?: string; max_tokens?: number } | undefined;
  let authorization: string | null = null;
  globalThis.fetch = (async (url, init) => {
    assert.match(String(url), /ai-gateway\.kilo\.ai\/api\/v1\/chat\/completions$/);
    authorization = new Headers(init?.headers).get("authorization");
    requestBody = JSON.parse(String(init?.body ?? "{}")) as typeof requestBody;
    return Response.json({
      choices: [{ finish_reason: "stop", message: { content: "Hello from ExpertAI" } }],
    });
  }) as typeof fetch;

  const response = await generateExpertAiContent({
    systemInstruction: { parts: [{ text: "You are ExpertAI." }] },
    contents: [{ role: "user", parts: [{ text: "Say hello." }] }],
    generationConfig: { maxOutputTokens: 8192 },
  });
  assert.equal(requestBody?.model, "kilo-auto/free");
  assert.equal(requestBody?.max_tokens, 8192);
  assert.equal(authorization, null);
  assert.equal(response.candidates?.[0]?.content?.parts?.[0]?.text, "Hello from ExpertAI");
});

test("ExpertAI adapter forwards image attachments in OpenAI-compatible format", async () => {
  let sawImage = false;
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      messages?: { content?: { type?: string; image_url?: { url?: string } }[] }[];
    };
    sawImage = Boolean(body.messages?.some((message) =>
      Array.isArray(message.content) && message.content.some((part) =>
        part.type === "image_url" && part.image_url?.url?.startsWith("data:image/png;base64,"),
      ),
    ));
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: "Image received." } }] });
  }) as typeof fetch;

  await generateExpertAiContent({
    systemInstruction: { parts: [{ text: "You are ExpertAI." }] },
    contents: [{ role: "user", parts: [
      { text: "Describe this image." },
      { inlineData: { mimeType: "image/png", data: "aGVsbG8=" } },
    ] }],
  });
  assert.equal(sawImage, true);
});

test("ExpertAI hard shared free-model IP quota is identified and never retried", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return Response.json({ error: { message: "Rate limit exceeded for free models per IP address." } }, { status: 429 });
  }) as typeof fetch;
  await assert.rejects(
    generateExpertAiContent({
      systemInstruction: { parts: [{ text: "You are ExpertAI." }] },
      contents: [{ role: "user", parts: [{ text: "Help." }] }],
    }),
    /shared IP quota is exhausted/i,
  );
  assert.equal(calls, 1);
});

test("temporary Kilo 429 retries and recovers without retrying a hard quota", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) return Response.json({ error: { message: "Temporary upstream rate limit. Retry shortly." } }, { status: 429, headers: { "retry-after": "0.01" } });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: "Recovered." } }] });
  }) as typeof fetch;
  const result = await generateExpertAiContent({
    systemInstruction: { parts: [{ text: "test" }] },
    contents: [{ role: "user", parts: [{ text: "hello" }] }],
  });
  assert.equal(calls, 2);
  assert.equal(result.candidates?.[0]?.content?.parts?.[0]?.text, "Recovered.");
});

test("ExpertAI upstream provider 429 is not mislabeled as the shared IP quota", async () => {
  process.env.OPENAPIS_API_KEY = "test-openapis-key";
  globalThis.fetch = (async () =>
    Response.json({ error: { message: "The selected upstream model is temporarily rate limited." } }, { status: 429 })
  ) as typeof fetch;
  await assert.rejects(
    generateExpertAiContent({
      systemInstruction: { parts: [{ text: "You are ExpertAI." }] },
      contents: [{ role: "user", parts: [{ text: "Help." }] }],
    }, { provider: "openapis", fallbackToKilo: false }),
    /temporarily busy/i,
  );
});

test("coding agent sends 8192 output tokens to ExpertAI and returns complete files", async () => {
  let model = "";
  let outputBudget = 0;
  globalThis.fetch = (async (url, init) => {
    assert.match(String(url), /ai-gateway\.kilo\.ai/);
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string; max_tokens?: number };
    model = body.model ?? "";
    outputBudget = body.max_tokens ?? 0;
    return Response.json({
      choices: [{
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            message: "Created the game.",
            files: { "index.html": "<h1>Game</h1>" },
            complete: true,
          }),
        },
      }],
    });
  }) as typeof fetch;

  const result = await runAgent(input);
  assert.equal(model, "kilo-auto/free");
  assert.equal(outputBudget, 6144);
  assert.equal(result.files["index.html"], "<h1>Game</h1>");
});

test("Supabase build requests send the project file inventory without source contents", async () => {
  let requestBody = "";
  globalThis.fetch = (async (_url, init) => {
    requestBody = String(init?.body ?? "");
    return Response.json({
      choices: [{
        finish_reason: "stop",
        message: { content: JSON.stringify({
          message: "Prepared the database change.",
          files: { "supabase/schema.sql": "create table public.example_items (id uuid primary key);" },
          complete: true,
        }) },
      }],
    });
  }) as typeof fetch;

  await runAgent({
    prompt: "Create a Supabase database table for saved items.",
    files: {
      "src/App.tsx": "SOURCE_BODY_MUST_NOT_BE_SENT_TO_THE_MODEL",
      "supabase/migrations/20261224000100_existing.sql": "EXISTING_MIGRATION_BODY_MUST_NOT_BE_SENT",
    },
    history: [],
    pluginTools: [{
      connectionId: "123e4567-e89b-12d3-a456-426614174000",
      provider: "supabase",
      displayName: "Supabase",
      actions: ["schemas.read", "sql.read", "sql.write", "tables.create", "tables.alter"],
      projectContext: { projectRef: "abcdefghijklmnopqrst", projectName: "Customer DB" },
    }],
  });

  assert.match(requestBody, /src\/App\.tsx/);
  assert.match(requestBody, /supabase\/migrations\/20261224000100_existing\.sql/);
  assert.doesNotMatch(requestBody, /SOURCE_BODY_MUST_NOT_BE_SENT_TO_THE_MODEL/);
  assert.doesNotMatch(requestBody, /EXISTING_MIGRATION_BODY_MUST_NOT_BE_SENT/);
  assert.match(requestBody, /folder paths and filenames only/);
});

test("Supabase schema changes use exactly one complete migration action", async () => {
  let modelCalls = 0;
  const executed: Array<{ action: string; payload: Record<string, unknown> }> = [];
  const migrationSql = [
    "create table public.saved_items (id uuid primary key, user_id uuid not null);",
    "alter table public.saved_items enable row level security;",
    "create policy saved_items_owner on public.saved_items for all using (auth.uid() = user_id) with check (auth.uid() = user_id);",
  ].join("\n");
  globalThis.fetch = (async () => {
    modelCalls += 1;
    const responseContent = modelCalls === 1
      ? JSON.stringify({
          message: "Applying the complete schema migration.",
          commands: [
            {
              tool: "plugin_action",
              connectionId: "123e4567-e89b-12d3-a456-426614174000",
              action: "tables.create",
              payload: { projectRef: "abcdefghijklmnopqrst", sql: "create table public.saved_items (id uuid primary key)" },
            },
            {
              tool: "plugin_action",
              connectionId: "123e4567-e89b-12d3-a456-426614174000",
              action: "sql.write",
              payload: { projectRef: "abcdefghijklmnopqrst", sql: "create table public.bypass_items (id uuid primary key);" },
            },
            {
              tool: "plugin_action",
              connectionId: "123e4567-e89b-12d3-a456-426614174000",
              action: "migrations.apply",
              payload: { projectRef: "abcdefghijklmnopqrst", name: "create_saved_items", sql: migrationSql },
            },
            {
              tool: "plugin_action",
              connectionId: "123e4567-e89b-12d3-a456-426614174000",
              action: "migrations.apply",
              payload: { projectRef: "abcdefghijklmnopqrst", name: "duplicate_attempt", sql: "create table public.other_items (id uuid primary key);" },
            },
          ],
          complete: false,
        })
      : JSON.stringify({
          message: "Migration applied and verified.",
          files: { "README.md": "Database migration verified." },
          complete: true,
        });
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: responseContent } }] });
  }) as typeof fetch;

  const result = await runAgent({
    prompt: "Create saved items with owner-only RLS.",
    files: {},
    history: [],
    pluginTools: [{
      connectionId: "123e4567-e89b-12d3-a456-426614174000",
      provider: "supabase",
      displayName: "Supabase",
      actions: ["schemas.read", "migrations.apply"],
      projectContext: { projectRef: "abcdefghijklmnopqrst", projectName: "Customer DB" },
    }],
    executePluginAction: async ({ action, payload }) => {
      executed.push({ action, payload });
      return { ok: true, result: { migration: "applied", verification: { status: "verified" } } };
    },
  });

  assert.equal(modelCalls, 2);
  assert.equal(executed.length, 1);
  assert.equal(executed[0]?.action, "migrations.apply");
  assert.equal(executed[0]?.payload.sql, migrationSql);
  assert.equal(executed[0]?.payload.projectRef, "abcdefghijklmnopqrst");
  assert.equal(executed[0]?.payload.name, "create_saved_items");
  assert.match(result.message, /Migration applied and verified/);
});
test("coding agent never completes a Supabase table request without a verified migration", async () => {
  let modelCalls = 0;
  globalThis.fetch = (async () => {
    modelCalls += 1;
    return Response.json({
      choices: [{
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            message: "The application files are ready.",
            files: { "README.md": "Prepared application files." },
            complete: true,
          }),
        },
      }],
    });
  }) as typeof fetch;

  const result = await runAgent({
    ...input,
    prompt: "Create a new products table in Supabase with owner-only RLS.",
    pluginTools: [{
      connectionId: "123e4567-e89b-12d3-a456-426614174000",
      provider: "supabase",
      displayName: "Supabase",
      actions: ["schemas.read", "migrations.apply"],
      projectContext: { projectRef: "abcdefghijklmnopqrst", projectName: "Customer DB" },
    }],
  });

  assert.equal(modelCalls, 3);
  assert.match(result.message, /did not apply a verified Supabase migration/i);
  assert.match(result.message, /database schema is unchanged/i);
});

test("coding agent stops immediately when ExpertAI's IP quota is exhausted", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return Response.json({ error: { message: "Rate limit exceeded for free models per IP address." } }, { status: 429 });
  }) as typeof fetch;
  await assert.rejects(runAgent(input), /shared IP quota is exhausted/i);
  assert.equal(calls, 1);
});

test("agent rejects unsafe generated file paths", async () => {
  globalThis.fetch = (async () =>
    Response.json({
      choices: [{
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            message: "Bad path",
            files: { "../outside.html": "not safe" },
            complete: true,
          }),
        },
      }],
    })) as typeof fetch;
  await assert.rejects(runAgent(input), /Invalid file path/i);
});

test("Smart Processing keeps the newest request while compacting old history", () => {
  const compacted = compactSmartContents([
    { role: "user", parts: [{ text: "old".repeat(1200) }] },
    { role: "model", parts: [{ text: "answer".repeat(1200) }] },
    { role: "user", parts: [{ text: "Build checkout and preserve the existing layout." }] },
  ]);
  const combined = compacted.flatMap((item) => item.parts.map((part) => part.text ?? "")).join("\n");
  assert.match(combined, /Build checkout and preserve the existing layout/);
  assert.ok(compacted.length <= 5);
});

test("Smart Processing preserves image payloads in the latest user request", () => {
  const image = { mimeType: "image/png", data: "aGVsbG8=" };
  const compacted = compactSmartContents([
    { role: "user", parts: [{ text: "Inspect this." }, { inlineData: image }] },
  ]);
  assert.deepEqual(compacted[0]?.parts[1], { inlineData: image });
});

test("Smart token estimate is conservative", () => {
  assert.equal(estimateSmartTokens("a".repeat(1000)), 500);
});

test("ExpertAI adapter drops unsupported JSON response mode and retries", async () => {
  process.env.OPENAPIS_API_KEY = "test-openapis-key";
  let calls = 0;
  const sawFormats: boolean[] = [];
  globalThis.fetch = (async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body ?? "{}")) as { response_format?: unknown };
    sawFormats.push(Boolean(body.response_format));
    if (calls === 1) return new Response("unsupported parameter response_format", { status: 400 });
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ ok: true }) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const response = await generateExpertAiContent({
    systemInstruction: { parts: [{ text: "Return JSON." }] },
    contents: [{ role: "user", parts: [{ text: "Return ok true." }] }],
    generationConfig: { responseMimeType: "application/json", maxOutputTokens: 1024 },
   }, { provider: "openapis", fallbackToKilo: false });
  assert.equal(calls, 2);
  assert.deepEqual(sawFormats, [true, false]);
  assert.equal(response.candidates?.[0]?.content?.parts?.[0]?.text, "{\"ok\":true}");
});

test("ExpertAI platform guidance directs users to embedded preview controls, never localhost", () => {
  assert.match(EXPERTS_AGENT_BEHAVIOR_GUIDE, /Preview tab/);
  assert.match(EXPERTS_AGENT_BEHAVIOR_GUIDE, /Reload preview button/);
  assert.match(EXPERTS_AGENT_BEHAVIOR_GUIDE, /click Run/);
  assert.match(EXPERTS_AGENT_BEHAVIOR_GUIDE, /Never tell the user to open localhost/i);
  assert.match(EXPERTS_AGENT_BEHAVIOR_CONFIG.runtime.instabox, /disposable Expert Agent CLI machine/i);
  assert.match(EXPERTS_AGENT_BEHAVIOR_CONFIG.environment.terminal, /InstaBox/i);
  assert.match(EXPERTS_AGENT_BEHAVIOR_CONFIG.environment.terminal, /browser-based WebContainer shell/i);
});


test("ExpertAI applies Christian Bible-informed guidance across its AI experiences", () => {
  assert.match(EXPERTAI_FAITH_GUIDANCE, /Jesus Christ is Lord/i);
  assert.match(EXPERTAI_FAITH_GUIDANCE, /Bible/i);
  assert.match(EXPERTAI_FAITH_GUIDANCE, /Never invent Bible quotations/i);
  assert.match(EXPERTAI_FAITH_GUIDANCE, /Do not insult, threaten, dehumanize, or discriminate/i);
  assert.match(EXPERTAI_FAITH_GUIDANCE, /Do not promote Satanism, occult worship/i);
});


test("agent launch context detects TanStack Start and teaches the real Studio controls", () => {
  const context = buildAgentLaunchContext({
    projectId: "project-1",
    files: {
      "package.json": JSON.stringify({
        scripts: { dev: "vinxi dev", build: "vinxi build" },
        dependencies: { "@tanstack/react-start": "1.0.0", "@tanstack/react-router": "1.0.0", vite: "6.0.0" },
      }),
      "src/routes/__root.tsx": "export default function Root(){return null}",
      "src/routes/index.tsx": "export default function Index(){return null}",
      ".env": "SECRET=never-show",
    },
    pluginTools: [{ provider: "github", displayName: "GitHub", actions: ["repositories.read", "files.write"] }],
  });
  assert.match(context, /Detected framework: TanStack Start/);
  assert.match(context, /dev: vinxi dev/);
  assert.match(context, /Run in the top workspace toolbar/);
  assert.match(context, /Deploy ↑ in the top workspace toolbar/);
  assert.match(context, /Deploy project/);
  assert.match(context, /Do not assume index.html exists/);
  assert.doesNotMatch(context, /SECRET=never-show/);
});



test("Expert Intelligence chat prompts share the official creator profiles and ExpertsTeam site guide", () => {
  for (const prompt of [AI_SYSTEM_PROMPT, AI_WORKSPACE_PROMPT, EXPERTSTEAM_CREATOR_GUIDANCE]) {
    assert.match(prompt, /Created by ExpertsTeam, ChrisExpert/);
    assert.match(prompt, /MUCYO Chris Thecla/);
    assert.match(prompt, /instagram\.com\/m_chris_t/);
    assert.match(prompt, /youtube\.com\/@chrisexpertmusic/);
    assert.match(prompt, /youtube\.com\/@chrisexpertdev/);
    assert.match(prompt, /youtube\.com\/@chrisexpertgaming/);
  }
  for (const route of ["/learn", "/community", "/entertainment", "/devstudio", "/chat", "/showcase", "/messages", "/explore", "/projects", "/videos", "/vault", "/dashboard", "/earn", "/connections", "/creator", "/admin"]) {
    assert.ok(EXPERTSTEAM_SITE_GUIDANCE.includes(route), "missing site route: " + route);
    assert.ok(AI_SYSTEM_PROMPT.includes(route), "chat prompt is missing site route: " + route);
  }
  assert.match(EXPERTAI_FAITH_GUIDANCE, /created by ExpertsTeam, ChrisExpert/);
});

test("the agent's own instructions reach the model whole in build, chat and plan", async () => {
  const sent: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
    sent.push(body.messages.find((message) => message.role === "system")?.content ?? "");
    return new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({ message: "Done", files: { "index.html": "<h1>Game</h1>" }, complete: true }),
            },
          },
        ],
      }),
    );
  }) as typeof fetch;

  await runAgent(input);
  await runAgentChat(input);
  await runAgentPlan(input);

  const [build = "", chat = "", plan = ""] = sent;
  assert.equal(sent.length, 3);
  for (const text of sent) {
    assert.doesNotMatch(text, /middle of this message compacted/);
    assert.ok(text.length < SYSTEM_TEXT_BUDGET * 0.75, "instructions are close to the limit: " + text.length);
  }
  // Rules from the middle and the very end, which the old limit dropped.
  assert.ok(build.includes(EXPERTS_AGENT_BEHAVIOR_GUIDE));
  assert.match(build, /SUPABASE MANAGEMENT WORKFLOW[\s\S]*Never drop tables[\s\S]*runtime verification remains outstanding\.$/);
  for (const text of [chat, plan]) assert.ok(text.includes(EXPERTSTEAM_SITE_GUIDANCE));
});
