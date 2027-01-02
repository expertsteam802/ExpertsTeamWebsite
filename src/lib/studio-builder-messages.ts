import type { ProjectFileMap } from "@/lib/project-file-merge";

/** "build" changes the app, "ask" only answers, "fix" is a free repair of a preview error. */
export type BuilderMode = "build" | "ask" | "fix";
export type BuilderTier = "fast" | "architect";

export interface BuilderMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  at: string;
  mode: BuilderMode;
  changed?: string[];
  failed?: boolean;
  undone?: boolean;
}

const MAX_MESSAGES = 80;
const MAX_LENGTH = 12_000;

export function appendMessage(
  messages: BuilderMessage[],
  message: Omit<BuilderMessage, "id" | "at">,
): BuilderMessage[] {
  return [
    ...messages,
    {
      ...message,
      content: message.content.slice(0, MAX_LENGTH),
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
    },
  ].slice(-MAX_MESSAGES);
}

/** Reads a saved conversation, including the simpler format of older projects. */
export function parseBuilderMessages(value: unknown): BuilderMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item, index): BuilderMessage[] => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      if (
        (row.role !== "user" && row.role !== "assistant") ||
        typeof row.content !== "string" ||
        !row.content.trim()
      )
        return [];
      return [
        {
          id: typeof row.id === "string" ? row.id : "saved-" + index,
          role: row.role,
          content: row.content.slice(0, MAX_LENGTH),
          at: String(row.at ?? row.createdAt ?? ""),
          mode: row.mode === "ask" || row.mode === "fix" ? row.mode : "build",
          ...(Array.isArray(row.changed)
            ? { changed: row.changed.filter((path): path is string => typeof path === "string") }
            : {}),
          ...(row.failed === true ? { failed: true } : {}),
          ...(row.undone === true ? { undone: true } : {}),
        },
      ];
    })
    .slice(-MAX_MESSAGES);
}

/** What the builder is told about earlier messages. Failed answers would only confuse it. */
export function builderHistory(messages: BuilderMessage[]) {
  return messages
    .filter((message) => !message.failed)
    .slice(-8)
    .map(({ role, content, undone }) => ({
      role,
      content: (undone ? content + "\n(The user undid this change.)" : content).slice(0, 3000),
    }));
}

export function buildProposal(
  base: ProjectFileMap,
  generated: Record<string, string | null>,
): ProjectFileMap {
  const next = { ...base };
  for (const [path, content] of Object.entries(generated)) {
    if (typeof content === "string") next[path] = content;
    else if (content === null) delete next[path];
  }
  return next;
}

/** `null` marks a file that did not exist before. */
export function previousContents(files: ProjectFileMap, paths: string[]) {
  return Object.fromEntries(
    paths.map((path) => [
      path,
      Object.prototype.hasOwnProperty.call(files, path) ? (files[path] ?? "") : null,
    ]),
  );
}

/** A question of the last session that never got its answer, for example after a closed tab. */
export function unansweredMessage(messages: BuilderMessage[]): BuilderMessage | null {
  const last = messages[messages.length - 1];
  return last?.role === "user" ? last : null;
}

export function explainBuilderError(error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error ?? "")).trim();
  if (/credits|free repairs|machine time/i.test(message)) return message;
  if (/rate limit|busy|429|free access|unavailable|HTTP 40[123]/i.test(message)) {
    return "The builder is very busy right now. Nothing in your app changed and no credit was used. Wait a minute and try again.";
  }
  if (/image input|picture/i.test(message)) {
    return "I cannot look at pictures right now. Describe what the picture shows and I will build from that. No credit was used.";
  }
  if (/timed? ?out|timeout|abort|504|failed to fetch|network|load failed/i.test(message)) {
    return "This took too long or the connection dropped. Nothing in your app changed and no credit was used. Ask for a smaller step, for example one page or one feature at a time.";
  }
  if (/continuation limit|complete (?:app )?files|did not return|narrower/i.test(message)) {
    return "This was too much for one go, so nothing in your app changed and no credit was used. Ask for one part first, for example “start with the home page”.";
  }
  return "Something went wrong, so nothing in your app changed. " + message.slice(0, 300);
}

const NAME_NOISE =
  /^(?:please\s+)?(?:can you\s+|could you\s+|i (?:want|need|would like)\s+(?:you to\s+)?)?(?:to\s+)?(?:build|create|make|design|develop|generate|write)?\s*(?:me\s+|us\s+)?(?:a|an|the|my|our)?\s+/i;

/** A short project name from what the person asked for, so they never have to invent one. */
export function projectNameFromPrompt(prompt: string): string {
  const clean = prompt.replace(/\s+/g, " ").trim();
  const quoted = /(?:called|named)\s+["“']?([^"”'.,;!?]{2,40})/i.exec(clean)?.[1]?.trim();
  const subject =
    quoted ||
    (" " + clean)
      .replace(/^\s+/, "")
      .replace(NAME_NOISE, "")
      .split(/[.,;:!?\n]| with | that | which | where | using /i)[0]!
      .split(" ")
      .slice(0, 6)
      .join(" ");
  const name = subject.trim().slice(0, 60);
  return name.length < 2 ? "My new app" : name.charAt(0).toUpperCase() + name.slice(1);
}
