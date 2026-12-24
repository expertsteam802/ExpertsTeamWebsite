/**
 * Browser runtime contracts for the Kilo CLI adaptation.
 * Based on the Kilo CLI agent/session/tool concepts (MIT):
 * https://github.com/Kilo-Org/kilocode
 */
export type KiloBrowserRole = "system" | "user" | "assistant" | "tool";
export type KiloBrowserMessage = {
  sessionId?: string;
  id: string;
  role: KiloBrowserRole;
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: string }>;
  createdAt: number;
};
export type KiloBrowserMode = "code" | "architect" | "ask" | "debug" | "orchestrator";
export type KiloBrowserProvider =
  | "kilo" | "openai" | "openrouter" | "groq" | "together" | "deepseek"
  | "mistral" | "xai" | "custom" | "anthropic" | "gemini";
export type KiloBrowserModel = {
  provider: KiloBrowserProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
  displayName?: string;
};
export type KiloBrowserToolCall = { id: string; name: string; arguments: Record<string, unknown> };
export type KiloBrowserToolResult = { toolCallId: string; name: string; output: string; isError?: boolean };
export type KiloBrowserEvent =
  | { type: "text"; text: string }
  | { type: "tool-start"; tool: string; input: Record<string, unknown> }
  | { type: "tool-result"; result: KiloBrowserToolResult }
  | { type: "tool-output"; tool: string; text: string }
  | { type: "status"; status: "thinking" | "running-tool" | "complete" | "cancelled" }
  | { type: "error"; error: string };
export type KiloBrowserPermission = {
  tool: string;
  description: string;
  input: Record<string, unknown>;
  risk: "read" | "write" | "execute";
};
export type KiloBrowserQuestion = {
  question: string;
  header: string;
  options: Array<{ label: string; description: string }>;
  multiple?: boolean;
  custom?: boolean;
  default?: string;
};
export type KiloBrowserSession = {
  id: string;
  projectId: string;
  title: string;
  model: { provider: KiloBrowserProvider; model: string };
  mode?: KiloBrowserMode;
  createdAt: number;
  updatedAt: number;
};
export type KiloBrowserRuntimeOptions = {
  projectId: string;
  workspaceId?: string;
  model: KiloBrowserModel;
  mode?: KiloBrowserMode;
  onEvent?: (event: KiloBrowserEvent) => void;
  requestPermission?: (permission: KiloBrowserPermission) => Promise<boolean>;
  requestQuestions?: (questions: KiloBrowserQuestion[]) => Promise<string[][]>;
  signal?: AbortSignal;
  maxSteps?: number;
  onTodos?: (todos: Array<{ text: string; status: "pending" | "in_progress" | "completed" }>) => void;
  allowSubagents?: boolean;
};

export type KiloBrowserSnapshot = {
  id: string;
  projectId: string;
  label: string;
  createdAt: number;
  fileCount: number;
  totalChars: number;
  files: Record<string, string>;
};
