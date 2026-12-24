/**
 * Typed browser-local Kilo API facade used by DevStudio's custom GUI.
 *
 * This intentionally exposes Kilo-style provider/model/session/message/tool
 * operations without starting Kilo's Node/Bun HTTP server or TUI.
 */
import { kiloBrowserStorage } from "./storage";
import { KILO_BROWSER_TOOLS } from "./tools";
import { KiloBrowserRuntime } from "./runtime";
import { getBrowserRuntime } from "../browser-webcontainer";
import { createKiloBrowserSnapshot, deleteKiloBrowserSnapshot, listKiloBrowserSnapshots, restoreKiloBrowserSnapshot } from "./snapshots";
import { defaultProviderBaseUrl, fetchKiloBrowserModels } from "./provider";
import type { KiloBrowserMessage, KiloBrowserModel, KiloBrowserProvider, KiloBrowserRuntimeOptions, KiloBrowserSession } from "./types";

export const KILO_BROWSER_PROVIDERS: Array<{ id: KiloBrowserProvider; label: string }> = [
  { id: "kilo", label: "Kilo Gateway" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "gemini", label: "Google Gemini" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "groq", label: "Groq" },
  { id: "together", label: "Together AI" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "mistral", label: "Mistral" },
  { id: "xai", label: "xAI" },
  { id: "custom", label: "OpenAI-compatible" },
];

export const KiloBrowserAPI = {
  providers: {
    list: () => KILO_BROWSER_PROVIDERS.map((provider) => ({ ...provider, baseUrl: defaultProviderBaseUrl(provider.id) })),
  },
  models: {
    list: (provider: KiloBrowserProvider, apiKey: string, baseUrl?: string) =>
      fetchKiloBrowserModels(provider, apiKey, baseUrl),
  },
  tools: {
    list: () => KILO_BROWSER_TOOLS.map((tool) => structuredClone(tool)),
  },
  runtime: {
    create: (options: KiloBrowserRuntimeOptions) => new KiloBrowserRuntime(options),
  },
  sessions: {
    async list(projectId: string): Promise<KiloBrowserSession[]> {
      const records = await kiloBrowserStorage.list<KiloBrowserSession>("sessions", projectId);
      return records.map((record) => record.value)
        .filter((session) => session?.id && session.id !== "active")
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async get(projectId: string, sessionId: string) {
      const session = await kiloBrowserStorage.get<KiloBrowserSession>("sessions", projectId, sessionId);
      if (!session) return null;
      const [messages, todos] = await Promise.all([
        KiloBrowserAPI.messages.list(projectId, sessionId),
        kiloBrowserStorage.get<Array<{ text: string; status: "pending" | "in_progress" | "completed" }>>("todos", projectId, sessionId),
      ]);
      return { session, messages, todos: todos ?? [] };
    },
    async rename(projectId: string, sessionId: string, title: string) {
      const session = await kiloBrowserStorage.get<KiloBrowserSession>("sessions", projectId, sessionId);
      if (!session) throw new Error("That Kilo session could not be found.");
      const updated = { ...session, title: title.trim().slice(0, 100) || "New session", updatedAt: Date.now() };
      await kiloBrowserStorage.put("sessions", projectId, sessionId, updated);
      return updated;
    },
    async delete(projectId: string, sessionId: string) {
      const records = await kiloBrowserStorage.list<KiloBrowserMessage>("messages", projectId);
      await Promise.all(records.filter((record) => record.value.sessionId === sessionId)
        .map((record) => kiloBrowserStorage.delete("messages", projectId, record.id)));
      await Promise.all([
        kiloBrowserStorage.delete("sessions", projectId, sessionId),
        kiloBrowserStorage.delete("todos", projectId, sessionId),
      ]);
      const active = await kiloBrowserStorage.get<{ sessionId?: string }>("sessions", projectId, "active");
      if (active?.sessionId === sessionId) await kiloBrowserStorage.delete("sessions", projectId, "active");
    },
  },
  snapshots: {
    list: listKiloBrowserSnapshots,
    async create(projectId: string, label: string) {
      return createKiloBrowserSnapshot(projectId, await getBrowserRuntime(), label);
    },
    async restore(projectId: string, snapshotId: string) {
      return restoreKiloBrowserSnapshot(projectId, await getBrowserRuntime(), snapshotId);
    },
    delete: deleteKiloBrowserSnapshot,
  },
  messages: {
    async list(projectId: string, sessionId: string): Promise<KiloBrowserMessage[]> {
      const records = await kiloBrowserStorage.list<KiloBrowserMessage>("messages", projectId);
      return records.map((record) => record.value)
        .filter((message) => message.sessionId === sessionId)
        .sort((a, b) => a.createdAt - b.createdAt);
    },
  },
};

export type { KiloBrowserModel, KiloBrowserProvider, KiloBrowserSession };
