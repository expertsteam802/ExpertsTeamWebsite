import assert from "node:assert/strict";
import test from "node:test";
import { diffProjectFiles, fingerprintProject, mergeProjectFiles, restoreMergeBase } from "./project-file-merge";
import { applyWorkspaceDraft, readWorkspaceDraft, writeWorkspaceDraft } from "./workspace-draft";
import { createCoalescingQueue } from "./coalescing-queue";
import { injectIntoHead } from "./static-preview-markup";
import { isAgentSessionGone, readAgentSession, rememberAgentSession } from "./agent-session-store";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

test("agent sync keeps unsaved typing and takes the agent's other changes", () => {
  const base = { "a.ts": "1", "b.ts": "1", "c.ts": "1" };
  const result = mergeProjectFiles({
    base, local: { ...base, "a.ts": "typing" }, incoming: { ...base, "b.ts": "agent", "new.ts": "agent" },
  });
  assert.deepEqual(result.files, { "a.ts": "typing", "b.ts": "agent", "c.ts": "1", "new.ts": "agent" });
  assert.deepEqual(result.conflicts, []);
});

test("agent sync reports a conflict instead of discarding the editor version", () => {
  const result = mergeProjectFiles({ base: { a: "1" }, local: { a: "mine" }, incoming: { a: "agent" } });
  assert.equal(result.files.a, "mine");
  assert.deepEqual(result.conflicts, ["a"]);
});

test("a file deleted in the editor is not resurrected by an older snapshot", () => {
  const result = mergeProjectFiles({ base: { a: "1", b: "1" }, local: { b: "1" }, incoming: { a: "1", b: "1" } });
  assert.deepEqual(result.files, { b: "1" });
});

test("agent deletions apply only on an explicit sync and never to edited files", () => {
  const base = { a: "1", b: "1" };
  assert.deepEqual(mergeProjectFiles({ base, local: base, incoming: { b: "1" } }).files, base);
  assert.deepEqual(mergeProjectFiles({ base, local: base, incoming: { b: "1" }, applyIncomingDeletes: true }).files, { b: "1" });
  const edited = mergeProjectFiles({ base, local: { a: "mine", b: "1" }, incoming: { b: "1" }, applyIncomingDeletes: true });
  assert.equal(edited.files.a, "mine");
  assert.deepEqual(edited.conflicts, ["a"]);
});

test("after a reload, edits made while disconnected win over an unchanged machine", () => {
  const known = fingerprintProject({ edited: "1", agent: "1", both: "1" });
  const local = { edited: "2", agent: "1", both: "mine" };
  const incoming = { edited: "1", agent: "2", both: "agent" };
  const result = mergeProjectFiles({ base: restoreMergeBase(local, incoming, known), local, incoming });
  assert.deepEqual(result.files, { edited: "2", agent: "2", both: "mine" });
  assert.deepEqual(result.conflicts, ["both"]);
});

test("diffs list changed, added and deleted files", () => {
  assert.deepEqual(diffProjectFiles({ a: "1", b: "1" }, { a: "2", c: "" }), { changed: { a: "2", c: "" }, deleted: ["b"] });
});

test("an unsaved draft is restored after a reload", () => {
  const storage = memoryStorage();
  const saved = { "a.ts": "1", "b.ts": "1" };
  assert.equal(writeWorkspaceDraft(storage, "u", "p", saved, { "a.ts": "2", "n.ts": "new" }), true);
  const draft = readWorkspaceDraft(storage, "u", "p");
  assert.ok(draft);
  const result = applyWorkspaceDraft(saved, draft);
  assert.deepEqual(result.files, { "a.ts": "2", "n.ts": "new" });
  assert.equal(result.restored.length, 3);
  assert.equal(readWorkspaceDraft(storage, "someone-else", "p"), null);
});

test("a draft never overwrites a file that changed elsewhere", () => {
  const storage = memoryStorage();
  writeWorkspaceDraft(storage, "u", "p", { a: "1" }, { a: "draft" });
  const result = applyWorkspaceDraft({ a: "newer" }, readWorkspaceDraft(storage, "u", "p")!);
  assert.equal(result.files.a, "newer");
  assert.deepEqual(result.stale, ["a"]);
});

test("drafts never contain environment files or credentials", () => {
  const storage = memoryStorage();
  const complete = writeWorkspaceDraft(storage, "u", "p", {}, { ".env": "A=b", "k.ts": 'const apiKey = "abcdefgh12345678"' });
  assert.equal(complete, false);
  assert.equal(storage.values.size, 0);
});

test("bursts of saves collapse to the newest value and never overlap", async () => {
  const seen: number[] = [];
  let active = 0;
  const queue = createCoalescingQueue<number>(async (_key, value) => {
    active += 1;
    assert.equal(active, 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(value);
    active -= 1;
  });
  await Promise.all([1, 2, 3, 4].map((value) => queue.push("p", value)));
  assert.deepEqual(seen, [1, 4]);
  void queue.push("p", 5);
  void queue.push("p", 6);
  await queue.idle("p");
  assert.deepEqual(seen, [1, 4, 5, 6]);
});

test("a failed save rejects its caller and does not block the next one", async () => {
  const seen: string[] = [];
  const queue = createCoalescingQueue<string>(async (_key, value) => {
    if (value === "bad") throw new Error("offline");
    seen.push(value);
  });
  const first = queue.push("p", "bad");
  const second = queue.push("p", "good");
  await assert.rejects(first, /offline/);
  await second;
  await queue.push("p", "later");
  assert.deepEqual(seen, ["good", "later"]);
});

test("preview markup stays behind the doctype", () => {
  assert.equal(injectIntoHead('<!doctype html><html><head lang="en"><title>x</title></head></html>', "[G]"),
    '<!doctype html><html><head lang="en">[G]<title>x</title></head></html>');
  assert.equal(injectIntoHead("<!DOCTYPE html><header>x</header>", "[G]"), "<!DOCTYPE html>[G]<header>x</header>");
  assert.equal(injectIntoHead("<p>$1</p>", "[G]"), "[G]<p>$1</p>");
});

test("agent sessions are remembered per user and project, and expire", () => {
  const storage = memoryStorage();
  const session = { provider: "instabox" as const, sandboxName: "instabox:0123456789abcdef", cli: "opencode", startedAt: 1000 };
  rememberAgentSession(storage, "u", "p", session);
  assert.deepEqual(readAgentSession(storage, "u", "p", 2000), session);
  assert.equal(readAgentSession(storage, "u", "other", 2000), null);
  assert.equal(readAgentSession(storage, "u", "p", 1000 + 25 * 60 * 60 * 1000), null);
});

test("a missing machine is recognised, a network failure is not", () => {
  assert.equal(isAgentSessionGone("This InstaBox terminal session has expired or is no longer available."), true);
  assert.equal(isAgentSessionGone("Your connected Daytona terminal workspace could not be found. Reconnect"), true);
  assert.equal(isAgentSessionGone("InstaBox API 404 [machine_not_found]: machine not found"), true);
  assert.equal(isAgentSessionGone("Failed to fetch"), false);
  assert.equal(isAgentSessionGone("InstaBox API 503: try later"), false);
});
