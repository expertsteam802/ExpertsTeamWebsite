import { kiloBrowserStorage } from "./storage";
import { requestKiloModel } from "./provider";
import { executeKiloBrowserTool, KILO_BROWSER_TOOLS, loadKiloBrowserProjectInstructions } from "./tools";
import { getBrowserRuntime } from "../browser-webcontainer";
import { listKiloBrowserSnapshots, restoreKiloBrowserSnapshot } from "./snapshots";
import type { KiloBrowserMessage, KiloBrowserQuestion, KiloBrowserRuntimeOptions, KiloBrowserSession } from "./types";

const SYSTEM_PROMPT = `You are DevStudio's browser coding agent. Follow Kilo Code's public agent conventions and tool-driven workflow where the browser runtime supports them. You are not the upstream Kilo CLI process: never claim to run its native Agent/SessionProcessor, server, or tools unless those are actually integrated. Be precise about the browser tools and capabilities available in this session.

You are working inside a browser WebContainer project. The project root is the current workspace. You have no access to the host computer, external filesystem, browser cookies, server filesystem, environment variables, or secrets. Never claim you accessed something you did not.

Operating rules:
- Understand the existing project before changing it. Use Kilo-native read, glob and grep tools to inspect the workspace. Search for relevant SKILL.md files and load applicable project skills with the skill tool.
- Make complete, coherent implementations, not fragments or superficial mockups.
- Prefer small, targeted edits that preserve existing architecture and features.
- For multi-step work, create/update todos and complete each step.
- Use Kilo-native write and edit tools for actual changes. Do not merely print code that should have been written.
- Use the Kilo shell tool to run the project's existing test/build scripts after meaningful changes when feasible. Fix failures you introduce.
- Verify changed files by reading them back. Never claim tests/build passed unless you ran them and observed exit code 0.
- Ask permission before every file write/edit and every shell command. Never bypass a declined permission.
- Never read, write, list or expose credential files, environment secrets, API keys, tokens, private keys, node_modules, .git, build outputs or paths outside the workspace.
- Do not silently invent missing requirements. Make reasonable assumptions and state them.
- Keep the user informed through concise progress events and report changed files, commands, and verification honestly.
- If a task requires a connected service API, do not fake it with generated SQL or placeholder data. Explain the unavailable capability rather than claiming a remote change.
- Continue working until the requested implementation is complete and verified, or until a real blocker prevents progress.`;

function id(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

export class KiloBrowserRuntime {
  private messages: KiloBrowserMessage[] = [];
  private sessionId = "";
  private running = false;

  constructor(private readonly options: KiloBrowserRuntimeOptions) {}

  async restore() {
    const active = await kiloBrowserStorage.get<{ sessionId?: string }>("sessions", this.options.projectId, "active");
    this.sessionId = active?.sessionId || id("session");
    const activeSession = await kiloBrowserStorage.get<KiloBrowserSession>("sessions", this.options.projectId, this.sessionId);
    if (activeSession?.mode) this.options.mode = activeSession.mode;
    const saved = await kiloBrowserStorage.list<KiloBrowserMessage>("messages", this.options.projectId);
    this.messages = saved.map((record) => record.value).filter((message) => message.sessionId === this.sessionId).sort((a, b) => a.createdAt - b.createdAt);
    await this.saveSession();
    const restoredTodos = await kiloBrowserStorage.get<Array<{ text: string; status: "pending" | "in_progress" | "completed" }>>("todos", this.options.projectId, this.sessionId);
    this.options.onTodos?.(restoredTodos ?? []);
    if (!this.messages.some((message) => message.id === "system")) {
      this.messages.unshift({ id: "system", sessionId: this.sessionId, role: "system", content: await this.systemPrompt(), createdAt: Date.now() });
    }
    return this.messages.filter((message) => message.role !== "system");
  }

  getSessionId() { return this.sessionId; }

  async listSnapshots() {
    return listKiloBrowserSnapshots(this.options.workspaceId ?? this.options.projectId);
  }

  async restoreSnapshot(snapshotId: string) {
    const projectId = this.options.workspaceId ?? this.options.projectId;
    const snapshot = (await listKiloBrowserSnapshots(projectId)).find((item) => item.id === snapshotId);
    if (!snapshot) throw new Error("That workspace checkpoint could not be found.");
    const requestPermission = this.options.requestPermission;
    if (!requestPermission || !(await requestPermission({
      tool: "restore_snapshot",
      description: "Restore workspace checkpoint: " + snapshot.label,
      input: { snapshotId, fileCount: snapshot.fileCount },
      risk: "write",
    }))) throw new Error("Workspace restore was not approved.");
    await restoreKiloBrowserSnapshot(projectId, await getBrowserRuntime(), snapshotId);
    this.options.onEvent?.({ type: "status", status: "complete" });
    return snapshot;
  }
  getMode() { return this.options.mode ?? "code"; }

  async setMode(mode: import("./types").KiloBrowserMode) {
    this.options.mode = mode;
    const systemIndex = this.messages.findIndex((message) => message.role === "system");
    const systemMessage: KiloBrowserMessage = { id: "system", sessionId: this.sessionId, role: "system", content: await this.systemPrompt(), createdAt: Date.now() };
    if (systemIndex >= 0) this.messages[systemIndex] = systemMessage;
    else this.messages.unshift(systemMessage);
    await this.saveSession();
  }

  async listSessions(): Promise<KiloBrowserSession[]> {
    const records = await kiloBrowserStorage.list<KiloBrowserSession>("sessions", this.options.projectId);
    return records.map((record) => record.value).filter((session) => session?.id && session.id !== "active").sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async newSession(title = "New session") {
    this.sessionId = id("session");
    this.messages = [{ id: "system", sessionId: this.sessionId, role: "system", content: await this.systemPrompt(), createdAt: Date.now() }];
    await this.saveSession(title);
    await kiloBrowserStorage.put("todos", this.options.projectId, this.sessionId, []);
    this.options.onTodos?.([]);
    return this.sessionId;
  }

  async switchSession(sessionId: string) {
    const session = await kiloBrowserStorage.get<KiloBrowserSession>("sessions", this.options.projectId, sessionId);
    if (!session) throw new Error("That Kilo session could not be found in browser storage.");
    this.sessionId = sessionId;
    this.options.mode = session.mode ?? "code";
    const saved = await kiloBrowserStorage.list<KiloBrowserMessage>("messages", this.options.projectId);
    this.messages = saved.map((record) => record.value).filter((message) => message.sessionId === sessionId).sort((a, b) => a.createdAt - b.createdAt);
    this.messages.unshift({ id: "system", sessionId, role: "system", content: await this.systemPrompt(), createdAt: Date.now() });
    await kiloBrowserStorage.put("sessions", this.options.projectId, "active", { sessionId });
    const todos = await kiloBrowserStorage.get<Array<{ text: string; status: "pending" | "in_progress" | "completed" }>>("todos", this.options.projectId, sessionId);
    this.options.onTodos?.(todos ?? []);
    return this.getHistory();
  }

  getHistory() {
    return this.messages.filter((message) => message.role !== "system");
  }

  async send(prompt: string, turnSignal?: AbortSignal) {
    if (this.running) throw new Error("The Kilo browser agent is already working on this project.");
    const input = prompt.trim();
    if (!input) return;
    this.running = true;
    const turnTimeout = AbortSignal.timeout(120_000);
    const inheritedSignals = [turnSignal, this.options.signal].filter((value): value is AbortSignal => Boolean(value));
    const signal = inheritedSignals.length ? AbortSignal.any([...inheritedSignals, turnTimeout]) : turnTimeout;
    const timedOut = () => turnTimeout.aborted && !turnSignal?.aborted && !this.options.signal?.aborted;
    try {
      if (!this.messages.length) {
        await this.restore();
      }
      if (!this.messages.some((message) => message.id === "system")) {
        this.messages.unshift({ id: "system", sessionId: this.sessionId, role: "system", content: await this.systemPrompt(), createdAt: Date.now() });
      }
      const userMessage: KiloBrowserMessage = { id: id("user"), sessionId: this.sessionId, role: "user", content: input, createdAt: Date.now() };
      this.messages.push(userMessage);
      await this.persist(userMessage);
      this.options.onEvent?.({ type: "status", status: "thinking" });

      const maxSteps = Math.min(40, Math.max(1, this.options.maxSteps ?? 24));
      for (let step = 0; step < maxSteps; step++) {
        if (signal.aborted) {
          if (timedOut()) throw new Error("This Kilo task exceeded the 2-minute browser execution limit. The conversation is saved; send a follow-up to continue from the current state.");
          this.options.onEvent?.({ type: "status", status: "cancelled" });
          return;
        }
        const readOnlyTools = new Set(["read", "glob", "grep", "websearch", "webfetch", "skill", "question", "todowrite"]);
        const mode = this.options.mode ?? "code";
        const modeTools = mode === "ask" || mode === "architect" ? KILO_BROWSER_TOOLS.filter((tool) => readOnlyTools.has(tool.function.name)) : KILO_BROWSER_TOOLS;
        const availableTools = this.options.allowSubagents === false ? modeTools.filter((tool) => tool.function.name !== "task") : modeTools;
        await this.compactContext(signal);
        const response = await requestKiloModel(this.options.model, this.messages, availableTools, signal, (text) => this.options.onEvent?.({ type: "text", text }));
        const assistant: KiloBrowserMessage = {
          id: id("assistant"),
          sessionId: this.sessionId,
          role: "assistant",
          content: response.text,
          ...(response.toolCalls.length ? { toolCalls: response.toolCalls.map((call) => ({ id: call.id, name: call.name, arguments: JSON.stringify(call.arguments) })) } : {}),
          createdAt: Date.now(),
        };
        this.messages.push(assistant);
        await this.persist(assistant);
        if (response.text && !response.streamed) this.options.onEvent?.({ type: "text", text: response.text });

        if (!response.toolCalls.length) {
          this.options.onEvent?.({ type: "status", status: "complete" });
          return;
        }

        for (const call of response.toolCalls) {
          if (signal.aborted) {
            if (timedOut()) throw new Error("This Kilo task exceeded the 2-minute browser execution limit. The conversation is saved; send a follow-up to continue from the current state.");
            this.options.onEvent?.({ type: "status", status: "cancelled" });
            return;
          }
          this.options.onEvent?.({ type: "status", status: "running-tool" });
          this.options.onEvent?.({ type: "tool-start", tool: call.name, input: call.arguments });
          const result = call.name === "task"
            ? await this.runSubagent(call, signal)
            : call.name === "question"
              ? await this.askUser(call, signal)
              : await executeKiloBrowserTool(call, {
                projectId: this.options.projectId,
                workspaceId: this.options.workspaceId ?? this.options.projectId,
                ...(this.options.requestPermission ? { onPermission: this.options.requestPermission } : {}),
      ...(signal ? { signal } : {}),
                ...(this.options.model.provider === "kilo" && this.options.model.apiKey ? { kiloApiKey: this.options.model.apiKey } : {}),
                onTodos: (todos) => {
                  this.options.onTodos?.(todos);
                  void kiloBrowserStorage.put("todos", this.options.projectId, this.sessionId, todos);
                },
                onOutput: (text) => this.options.onEvent?.({ type: "tool-output", tool: call.name, text }),
              });
          this.options.onEvent?.({ type: "tool-result", result });
          const toolMessage: KiloBrowserMessage = {
            id: id("tool"),
            sessionId: this.sessionId,
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: result.output,
            createdAt: Date.now(),
          };
          this.messages.push(toolMessage);
          await this.persist(toolMessage);
        }
      }
      throw new Error(`Kilo reached its ${maxSteps}-step safety limit before completing the request.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.options.onEvent?.({ type: "error", error: message });
      throw error;
    } finally {
      this.running = false;
    }
  }

  private async askUser(call: import("./types").KiloBrowserToolCall, signal?: AbortSignal) {
    const questions = Array.isArray(call.arguments.questions) ? call.arguments.questions as KiloBrowserQuestion[] : [];
    if (!questions.length) return { toolCallId: call.id, name: call.name, output: "At least one question is required.", isError: true as const };
    if (!this.options.requestQuestions) return { toolCallId: call.id, name: call.name, output: "The question UI is unavailable; continue using reasonable assumptions and explain them.", isError: true as const };
    if (signal?.aborted) return { toolCallId: call.id, name: call.name, output: "The user dismissed the question.", isError: true as const };
    try {
      const answers = await this.options.requestQuestions(questions);
      if (signal?.aborted) return { toolCallId: call.id, name: call.name, output: "The user dismissed the question.", isError: true as const };
      const formatted = questions.map((question, index) => `"${question.question}"="${answers[index]?.length ? answers[index].join(", ") : "Unanswered"}"`).join(", ");
      return { toolCallId: call.id, name: call.name, output: `User has answered the questions: ${formatted}. Continue with these answers in mind.` };
    } catch (error) {
      return { toolCallId: call.id, name: call.name, output: error instanceof Error ? error.message : "The user dismissed the question.", isError: true as const };
    }
  }

  private async compactContext(signal?: AbortSignal) {
    const system = this.messages.find((message) => message.id === "system");
    const nonPrimary = this.messages.filter((message) => message.id !== "system");
    const totalCharacters = this.messages.reduce((sum, message) => sum + message.content.length, 0);
    if (nonPrimary.length <= 80 && totalCharacters <= 100_000) return;
    const conversation = nonPrimary.filter((message) => message.role !== "system");
    let recentStart = Math.max(0, conversation.length - 24);
    while (recentStart > 0 && conversation[recentStart]?.role !== "user") recentStart--;
    const recent = conversation.slice(recentStart);
    const recentIds = new Set(recent.map((message) => message.id));
    const older = nonPrimary.filter((message) => !recentIds.has(message.id));
    if (!older.length) return;
    const separator = String.fromCharCode(10) + String.fromCharCode(10);
    const transcript = older.map((message) => {
      const label = message.role === "tool" ? `Tool result (${message.toolName ?? "tool"})` : message.role;
      return `${label}: ${message.content.slice(0, 4_000)}`;
    }).join(separator).slice(-45_000);
    let summary = "";
    try {
      const response = await requestKiloModel(this.options.model, [
        { id: "summary-system", role: "system", content: "Summarize this earlier coding-agent conversation for continuity. Preserve user requirements, decisions, files changed, important discoveries, errors, unresolved work and exact constraints. Be concise and factual. Do not invent completed work.", createdAt: Date.now() },
        { id: "summary-user", role: "user", content: transcript, createdAt: Date.now() },
      ], [], signal);
      summary = response.text.trim();
    } catch (error) {
      if (signal?.aborted) throw error;
      summary = older.slice(-12).map((message) => `${message.role}: ${message.content.slice(0, 1_200)}`).join(separator);
    }
    const summaryMessage: KiloBrowserMessage = {
      id: id("summary"),
      sessionId: this.sessionId,
      role: "system",
      content: "Earlier session context summary (retain these constraints and decisions):" + separator + summary.slice(0, 20_000),
      createdAt: Date.now(),
    };
    this.messages = [ ...(system ? [system] : []), summaryMessage, ...recent ];
    const records = await kiloBrowserStorage.list<KiloBrowserMessage>("messages", this.options.projectId);
    const keep = new Set(this.messages.map((message) => message.id));
    await Promise.all(records.filter((record) => record.value.sessionId === this.sessionId && !keep.has(record.value.id))
      .map((record) => kiloBrowserStorage.delete("messages", this.options.projectId, record.id)));
    await this.persist(summaryMessage);
  }

  private async runSubagent(call: import("./types").KiloBrowserToolCall, signal?: AbortSignal) {
    const description = String(call.arguments.description ?? "Focused subtask").slice(0, 120);
    const prompt = String(call.arguments.prompt ?? "").trim();
    const type = String(call.arguments.subagent_type ?? "general").slice(0, 80);
    if (!prompt) return { toolCallId: call.id, name: call.name, output: "Subagent prompt is required.", isError: true as const };
    const taskId = typeof call.arguments.task_id === "string" && call.arguments.task_id.trim()
      ? call.arguments.task_id.trim().slice(0, 120)
      : id("task");
    const permission = {
      tool: "task",
      description: `Start ${type} subagent: ${description}`,
      input: { task_id: taskId, subagent_type: type, prompt },
      risk: "execute" as const,
    };
    const requestPermission = this.options.requestPermission;
    if (!requestPermission || !(await requestPermission(permission))) {
      return { toolCallId: call.id, name: call.name, output: "The user declined or approval is unavailable for this subagent.", isError: true as const };
    }
    const child = new KiloBrowserRuntime({
      projectId: `${this.options.projectId}:subagent:${taskId}`,
      workspaceId: this.options.workspaceId ?? this.options.projectId,
      model: this.options.model,
      ...(signal ? { signal } : {}),
      maxSteps: 16,
      allowSubagents: false,
      requestPermission,
      ...(this.options.onTodos ? { onTodos: this.options.onTodos } : {}),
      onEvent: (event) => {
        if (event.type === "text") this.options.onEvent?.({ type: "tool-output", tool: `task:${type}`, text: event.text });
        if (event.type === "tool-output") this.options.onEvent?.(event);
        if (event.type === "tool-start") this.options.onEvent?.(event);
      },
    });
    try {
      await child.restore();
      await child.send(`You are the ${type} specialist subagent. Complete this delegated task only: ${prompt}`, signal);
      const answer = child.getHistory().filter((message) => message.role === "assistant" && message.content.trim()).map((message) => message.content).join("\n\n");
      return { toolCallId: call.id, name: call.name, output: "Subagent " + description + " (" + taskId + ") completed.\n\n" + (answer || "The subagent made workspace changes but returned no final text.") };
    } catch (error) {
      return { toolCallId: call.id, name: call.name, output: `Subagent ${taskId} failed: ${error instanceof Error ? error.message : String(error)}`, isError: true as const };
    }
  }

  async clear() {
    this.messages = [];
    await kiloBrowserStorage.clearProject("messages", this.options.projectId);
    await kiloBrowserStorage.clearProject("sessions", this.options.projectId);
    await kiloBrowserStorage.clearProject("todos", this.options.projectId);
    await kiloBrowserStorage.clearProject("permissions", this.options.projectId);
    await kiloBrowserStorage.clearProject("agent-state", this.options.projectId);
  }

  private async systemPrompt() {
    const modeInstructions: Record<string, string> = {
      code: "MODE: CODE. Implement the requested changes in the project, run relevant checks, and verify the result.",
      architect: "MODE: ARCHITECT. Inspect the project and design a concrete implementation plan. Do not modify project files or run mutating commands.",
      ask: "MODE: ASK. Explain the project and answer questions. Do not modify project files or run commands.",
      debug: "MODE: DEBUG. Reproduce the issue, identify its root cause, make the smallest safe fix, and run focused checks.",
      orchestrator: "MODE: ORCHESTRATOR. Break large tasks into focused subtasks with the task tool, review their results, and coordinate a coherent implementation.",
    };
    const instructions = await loadKiloBrowserProjectInstructions().catch(() => "");
    const mode = modeInstructions[this.options.mode ?? "code"] ?? modeInstructions.code;
    return SYSTEM_PROMPT + String.fromCharCode(10) + String.fromCharCode(10) + mode + (instructions ? String.fromCharCode(10) + String.fromCharCode(10) + "Project instructions (follow these rules for this repository):" + String.fromCharCode(10) + String.fromCharCode(10) + instructions : "");
  }

  private async saveSession(title?: string) {
    if (!this.sessionId) return;
    const existing = await kiloBrowserStorage.get<KiloBrowserSession>("sessions", this.options.projectId, this.sessionId);
    const now = Date.now();
    const session: KiloBrowserSession = {
      id: this.sessionId,
      projectId: this.options.projectId,
      title: title && existing?.title === "New session" ? title : (existing?.title ?? title ?? "New session"),
      model: { provider: this.options.model.provider, model: this.options.model.model },
      mode: this.options.mode ?? "code",
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await kiloBrowserStorage.put("sessions", this.options.projectId, this.sessionId, session);
    await kiloBrowserStorage.put("sessions", this.options.projectId, "active", { sessionId: this.sessionId });
  }

  private async persist(message: KiloBrowserMessage) {
    await kiloBrowserStorage.put("messages", this.options.projectId, `${this.sessionId}:${message.id}`, {
      ...message,
      sessionId: this.sessionId,
    });
    await this.saveSession(message.role === "user" ? message.content.slice(0, 64) : undefined);
  }
}
