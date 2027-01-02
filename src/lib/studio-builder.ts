import { supabase } from "@/integrations/supabase/client";
import { runAgentSelfHeal, runCodingAgent } from "@/lib/agent.functions";
import type { AgentFramework } from "@/lib/framework-scaffolds";
import { mergeProjectFiles, type ProjectFileMap } from "@/lib/project-file-merge";
import { loadProjectFiles, saveProjectFiles } from "@/lib/project-files";
import {
  appendMessage,
  builderHistory,
  buildProposal,
  explainBuilderError,
  parseBuilderMessages,
  previousContents,
  type BuilderMessage,
  type BuilderMode,
  type BuilderTier,
} from "@/lib/studio-builder-messages";

/**
 * Runs builder requests outside React, so that a change keeps going and is saved
 * when the person looks at another page of the site while it is being made.
 */
export interface BuilderJob {
  mode: BuilderMode;
  startedAt: number;
}

export interface BuilderState {
  status: "idle" | "loading" | "ready" | "error";
  messages: BuilderMessage[];
  job: BuilderJob | null;
  /** Only the newest change can be undone, and only until the page is reloaded. */
  undo: {
    messageId: string;
    before: Record<string, string | null>;
    after: Record<string, string | null>;
  } | null;
  /** Counts finished changes, so the workspace knows when to show the preview. */
  builds: number;
}

/** The open workspace. It owns unsaved typing, so changes go through it when it is there. */
export interface BuilderHost {
  readFiles: () => ProjectFileMap;
  writeFiles: (next: ProjectFileMap) => Promise<void>;
}

export interface BuilderImage {
  name: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  data: string;
}

const IDLE: BuilderState = { status: "idle", messages: [], job: null, undo: null, builds: 0 };
const states = new Map<string, BuilderState>();
const hosts = new Map<string, BuilderHost>();
const listeners = new Set<() => void>();

export const readBuilder = (projectId: string): BuilderState => states.get(projectId) ?? IDLE;

export function subscribeBuilder(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(projectId: string, change: Partial<BuilderState>) {
  states.set(projectId, { ...readBuilder(projectId), ...change });
  listeners.forEach((listener) => listener());
}

export function attachBuilderHost(projectId: string, host: BuilderHost): () => void {
  hosts.set(projectId, host);
  return () => {
    if (hosts.get(projectId) === host) hosts.delete(projectId);
  };
}

async function saveChat(projectId: string, ownerId: string) {
  const { error } = await supabase.from("agent_project_chats").upsert({
    project_id: projectId,
    user_id: ownerId,
    messages: readBuilder(projectId).messages as never,
    updated_at: new Date().toISOString(),
  });
  if (error) console.warn("[DevStudio] The conversation could not be saved:", error.message);
}

export async function loadBuilder(projectId: string): Promise<void> {
  const current = readBuilder(projectId);
  if (current.status === "loading" || current.job) return;
  if (current.status !== "ready") update(projectId, { status: "loading" });
  const { data, error } = await supabase
    .from("agent_project_chats")
    .select("messages")
    .eq("project_id", projectId)
    .maybeSingle();
  if (readBuilder(projectId).job) return;
  if (error) {
    update(projectId, { status: current.status === "ready" ? "ready" : "error" });
    return;
  }
  let saved: unknown = data?.messages;
  if (!data) {
    // Projects made before the builder kept its conversation on the project itself.
    const legacy = await supabase
      .from("agent_projects")
      .select("messages")
      .eq("id", projectId)
      .maybeSingle();
    saved = legacy.data?.messages;
    if (readBuilder(projectId).job) return;
  }
  update(projectId, { status: "ready", messages: parseBuilderMessages(saved) });
}

const warnBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault();

async function applyFiles(
  projectId: string,
  ownerId: string,
  base: ProjectFileMap,
  incoming: ProjectFileMap,
) {
  const host = hosts.get(projectId);
  const local = host ? host.readFiles() : await loadProjectFiles(projectId);
  const merged = mergeProjectFiles({ base, local, incoming, applyIncomingDeletes: true });
  const changed = [...merged.updated, ...merged.removed];
  if (changed.length) {
    if (host) await host.writeFiles(merged.files);
    else await saveProjectFiles(projectId, ownerId, merged.files);
  }
  return {
    changed,
    conflicts: merged.conflicts,
    before: previousContents(local, changed),
    after: previousContents(merged.files, changed),
  };
}

export interface BuilderRequest {
  projectId: string;
  ownerId: string;
  prompt: string;
  mode: BuilderMode;
  tier: BuilderTier;
  framework?: AgentFramework | undefined;
  images?: BuilderImage[];
  /** Details of the preview error for a free repair. */
  error?: { message: string; stack?: string };
}

/** Sends one message. Errors become a readable answer in the conversation. */
export async function sendToBuilder(request: BuilderRequest): Promise<void> {
  const { projectId, ownerId, mode } = request;
  if (readBuilder(projectId).job) return;
  const history = builderHistory(readBuilder(projectId).messages);
  const isChange = mode !== "ask";
  update(projectId, {
    status: "ready",
    messages: appendMessage(readBuilder(projectId).messages, {
      role: "user",
      content: request.prompt,
      mode,
    }),
    job: { mode, startedAt: Date.now() },
    ...(isChange ? { undo: null } : {}),
  });
  window.addEventListener("beforeunload", warnBeforeLeaving);
  try {
    void saveChat(projectId, ownerId);
    const host = hosts.get(projectId);
    const base = host ? host.readFiles() : await loadProjectFiles(projectId);
    const result =
      mode === "fix"
        ? await runAgentSelfHeal({
            data: {
              projectId,
              error: request.error ?? { message: request.prompt },
              files: repairContext(base),
            },
          })
        : await runCodingAgent({
            data: {
              projectId,
              prompt: request.prompt,
              mode: mode === "ask" ? "chat" : "build",
              modelTier: request.tier,
              framework: request.framework,
              files: base,
              history,
              ...(request.images?.length ? { referenceImages: request.images } : {}),
            },
          });
    const generated = (result as { files?: Record<string, string | null> }).files ?? {};
    const applied = isChange
      ? await applyFiles(projectId, ownerId, base, buildProposal(base, generated))
      : { changed: [], conflicts: [], before: {}, after: {} };
    const nothingFixed = mode === "fix" && !applied.changed.length;
    const text = nothingFixed
      ? "I could not find a safe fix for this error on my own. Tell me what you were doing when it appeared, and I will look at it as a normal change."
      : result.message?.trim() || "Done. Open the preview to see it.";
    const messages = appendMessage(readBuilder(projectId).messages, {
      role: "assistant",
      content: applied.conflicts.length
        ? `${text}\n\nYou edited ${applied.conflicts.slice(0, 3).join(", ")} while I was working, so I kept your version there.`
        : text,
      mode,
      changed: applied.changed,
    });
    update(projectId, {
      messages,
      job: null,
      builds: readBuilder(projectId).builds + (applied.changed.length ? 1 : 0),
      undo: applied.changed.length
        ? {
            messageId: messages[messages.length - 1]!.id,
            before: applied.before,
            after: applied.after,
          }
        : readBuilder(projectId).undo,
    });
  } catch (error) {
    console.error("[DevStudio] The builder could not finish a request:", error);
    update(projectId, {
      messages: appendMessage(readBuilder(projectId).messages, {
        role: "assistant",
        content: explainBuilderError(error),
        mode,
        failed: true,
      }),
      job: null,
    });
  } finally {
    window.removeEventListener("beforeunload", warnBeforeLeaving);
    void saveChat(projectId, ownerId);
  }
}

/** The free repair accepts a small project only, so send the files that matter most. */
function repairContext(files: ProjectFileMap): ProjectFileMap {
  const rank = (path: string) =>
    /(^|\/)(package\.json|index\.html|main\.\w+|app\.\w+|script\.js|page\.tsx)$/i.test(path)
      ? 0
      : /\.(tsx?|jsx?|vue|svelte|html|css)$/i.test(path)
        ? 1
        : 2;
  const chosen: ProjectFileMap = {};
  let size = 0;
  for (const path of Object.keys(files).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) {
    const content = files[path] ?? "";
    if (rank(path) > 1 || size + content.length > 150_000 || Object.keys(chosen).length >= 18)
      continue;
    chosen[path] = content;
    size += content.length;
  }
  return chosen;
}

/** Puts back the files of the newest change, except those edited since. */
export async function undoBuilderChange(projectId: string, ownerId: string): Promise<boolean> {
  const { undo, messages } = readBuilder(projectId);
  const host = hosts.get(projectId);
  if (!undo || !host) return false;
  const current = host.readFiles();
  const next = { ...current };
  for (const [path, content] of Object.entries(undo.before)) {
    // A file that was edited after the change keeps those edits.
    if ((current[path] ?? null) !== (undo.after[path] ?? null)) continue;
    if (content === null) delete next[path];
    else next[path] = content;
  }
  await host.writeFiles(next);
  update(projectId, {
    undo: null,
    messages: messages.map((message) =>
      message.id === undo.messageId ? { ...message, undone: true } : message,
    ),
  });
  void saveChat(projectId, ownerId);
  return true;
}

// ---- The first build, handed over from the DevStudio home page ----

export interface FirstBuild {
  prompt: string;
  tier: BuilderTier;
  images?: BuilderImage[];
}

const firstBuilds = new Map<string, FirstBuild>();

export const queueFirstBuild = (projectId: string, build: FirstBuild) =>
  void firstBuilds.set(projectId, build);

export function takeFirstBuild(projectId: string): FirstBuild | null {
  const build = firstBuilds.get(projectId) ?? null;
  firstBuilds.delete(projectId);
  return build;
}
