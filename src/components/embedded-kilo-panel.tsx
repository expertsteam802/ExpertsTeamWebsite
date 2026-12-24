import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Bot, LoaderCircle, MessageSquarePlus, RefreshCw, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

type KiloSession = { id: string; title?: string; time?: { updated?: number } };
type KiloMessage = { info?: { id?: string; role?: string; time?: { created?: number } }; role?: string; parts?: Array<Record<string, unknown>> };
type KiloModel = { id: string; name: string; isFree?: boolean };
type KiloAgent = { name: string; description?: string };
type KiloPermission = { id: string; sessionID: string; permission: string; patterns?: string[]; metadata?: Record<string, unknown> };
type KiloQuestion = { id: string; sessionID: string; questions: Array<{ question: string; header?: string; multiple?: boolean; options?: Array<{ label: string; description?: string }> }> };

function messageRole(message: KiloMessage) {
  return String(message.info?.role ?? message.role ?? "assistant");
}
function messageText(message: KiloMessage) {
  return (message.parts ?? []).map((part) => {
    if (part.type === "text") return String(part.text ?? "");
    if (part.type === "tool") {
      const state = part.state as Record<string, unknown> | undefined;
      const input = state?.input as Record<string, unknown> | undefined;
      const command = input?.command ? String(input.command) : "";
      const output = typeof state?.output === "string" ? state.output.slice(0, 700) : "";
      return "\n▸ " + String(part.tool ?? "Tool") + (state?.status ? " · " + String(state.status) : "") + (command ? "\n" + command : "") + (output ? "\n" + output : "");
    }
    if (part.type === "reasoning") return "";
    return "";
  }).filter(Boolean).join("\n").trim();
}

export function EmbeddedKiloPanel({
  projectId,
  onBack,
  onSyncFiles,
  onResume,
}: {
  projectId: string;
  onBack: () => void;
  onSyncFiles: () => Promise<void>;
  onResume: () => Promise<void>;
}) {
  const [sessions, setSessions] = useState<KiloSession[]>([]);
  const [activeSession, setActiveSession] = useState("");
  const [messages, setMessages] = useState<KiloMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [connecting, setConnecting] = useState(true);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [models, setModels] = useState<KiloModel[]>([]);
  const [selectedModel, setSelectedModel] = useState("kilo-auto/free");
  const [agents, setAgents] = useState<KiloAgent[]>([]);
  const [selectedAgent, setSelectedAgent] = useState("code");
  const [permissions, setPermissions] = useState<KiloPermission[]>([]);
  const [questions, setQuestions] = useState<KiloQuestion[]>([]);
  const [questionSelections, setQuestionSelections] = useState<Record<string, string[][]>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastRefreshRef = useRef(0);
  const syncLockRef = useRef(false);

  const kiloRequest = useCallback(async <T,>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("Your session expired. Sign in again.");
    const url = new URL("/api/devstudio/kilo", window.location.origin);
    url.searchParams.set("projectId", projectId);
    url.searchParams.set("path", path);
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(path === "/global/event" ? { Accept: "text/event-stream" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { error?: string; message?: string };
      throw new Error(result.error || result.message || "Kilo request failed (" + response.status + ").");
    }
    if (path === "/global/event") return response as T;
    const responseText = await response.text();
    if (!responseText.trim()) return undefined as T;
    try { return JSON.parse(responseText) as T; }
    catch { return responseText as T; }
  }, [projectId]);

  const loadSnapshot = useCallback(async (sessionId: string) => {
    if (!sessionId) return;
    const result = await kiloRequest<{ messages?: KiloMessage[]; permissions?: KiloPermission[]; questions?: KiloQuestion[] }>(
      "/_devstudio/snapshot?sessionId=" + encodeURIComponent(sessionId),
    );
    setMessages(Array.isArray(result.messages) ? result.messages : []);
    setPermissions(Array.isArray(result.permissions) ? result.permissions : []);
    setQuestions(Array.isArray(result.questions) ? result.questions : []);
  }, [kiloRequest]);

  const loadModels = useCallback(async () => {
    const result = await kiloRequest<{ all?: Array<{ id: string; models?: Record<string, { id?: string; name?: string; isFree?: boolean }> }>; providers?: Array<{ id: string; models?: Record<string, { id?: string; name?: string; isFree?: boolean }> }>; default?: Record<string, string> }>("/provider");
    const providers = result.all ?? result.providers ?? [];
    const kiloProvider = providers.find((provider) => provider.id === "kilo");
    const catalogModels = Object.entries(kiloProvider?.models ?? {}).map(([id, model]) => ({ id: model.id || id, name: model.name || model.id || id, isFree: model.isFree === true }));
    const nextModels = catalogModels.filter((model) => model.id === "kilo-auto/free" || model.isFree || /:free$/i.test(model.id));
    setModels(nextModels);
    const preferredModel = result.default?.kilo;
    const defaultModel = preferredModel && nextModels.some((model) => model.id === preferredModel)
      ? preferredModel
      : nextModels.find((model) => model.id === "kilo-auto/free")?.id ?? nextModels[0]?.id ?? "kilo-auto/free";
    setSelectedModel(defaultModel);
  }, [kiloRequest]);

  const loadAgents = useCallback(async () => {
    const result = await kiloRequest<KiloAgent[]>("/agent");
    const next = Array.isArray(result) ? result : [];
    setAgents(next);
    if (next.length) setSelectedAgent((current) => next.find((agent) => agent.name.toLowerCase() === current.toLowerCase())?.name ?? next[0]?.name ?? "code");
  }, [kiloRequest]);

  const loadSessions = useCallback(async () => {
    const result = await kiloRequest<KiloSession[]>("/session?limit=30");
    const next = Array.isArray(result) ? result : [];
    setSessions(next);
    setActiveSession((current) => current || next[0]?.id || "");
    return next;
  }, [kiloRequest]);

  const retryConnection = async () => {
    setConnecting(true);
    setError("");
    try {
      const nextSessions = await loadSessions();
      await Promise.all([loadModels(), loadAgents()]);
      const sessionId = activeSession || nextSessions[0]?.id;
      if (sessionId) await loadSnapshot(sessionId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Kilo is not ready yet. Retry in a few seconds.");
    } finally {
      setConnecting(false);
    }
  };

  const resumeAndReconnect = async () => {
    await onResume();
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await retryConnection();
  };

  const createSession = useCallback(async () => {
    setBusy(true);
    setIsRunning(false);
    setError("");
    try {
      const created = await kiloRequest<KiloSession>("/session", "POST", { title: "DevStudio · Kilo" });
      if (!created?.id) throw new Error("Kilo did not return a session ID.");
      setSessions((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setActiveSession(created.id);
      setIsRunning(false);
      setMessages([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create a Kilo session.");
    } finally {
      setBusy(false);
    }
  }, [kiloRequest]);

  useEffect(() => {
    let cancelled = false;
    setConnecting(true);
    setError("");
    void Promise.all([
      loadSessions().then((next) => { if (!cancelled && !activeSession && next[0]?.id) setActiveSession(next[0].id); }),
      loadModels().catch(() => undefined),
      loadAgents().catch(() => undefined),
    ]).catch((cause) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not connect to Kilo.");
    }).finally(() => {
      if (!cancelled) setConnecting(false);
    });
    return () => { cancelled = true; };
  // Initial connection is scoped to the project; activeSession is intentionally
  // excluded so selecting a different chat does not reload the session list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, loadSessions, loadModels, loadAgents]);

  useEffect(() => {
    if (!activeSession) { setMessages([]); return; }
    let cancelled = false;
    void loadSnapshot(activeSession).catch((cause) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load this Kilo conversation.");
    });
    return () => { cancelled = true; };
  }, [activeSession, loadSnapshot]);

  useEffect(() => {
    if (!activeSession) return;
    let cancelled = false;
    let activeController: AbortController | null = null;
    const refresh = async () => {
      const now = Date.now();
      if (now - lastRefreshRef.current < 2000) return;
      lastRefreshRef.current = now;
      try {
        await loadSnapshot(activeSession);
      } catch { /* a transient stream refresh must not break the conversation */ }
    };
    void (async () => {
      while (!cancelled) {
        activeController = new AbortController();
        try {
          const response = await kiloRequest<Response>("/global/event", "GET", undefined, activeController.signal);
          if (!response.body) throw new Error("Kilo event stream is unavailable.");
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let newline = buffer.indexOf("\n");
            while (newline >= 0) {
              const line = buffer.slice(0, newline).trim();
              buffer = buffer.slice(newline + 1);
              if (line.startsWith("data:")) {
                void refresh();
                try {
                  const event = JSON.parse(line.slice(5).trim()) as { payload?: { type?: string; sessionID?: string; properties?: { sessionID?: string; status?: { type?: string } } }; type?: string; sessionID?: string };
                  const payload = (event.payload ?? event) as { type?: string; sessionID?: string; properties?: { sessionID?: string; status?: { type?: string } } };
                  const eventSession = payload.sessionID ?? payload.properties?.sessionID;
                  const status = payload.properties?.status?.type;
                  if (!eventSession || eventSession === activeSession) {
                    if (payload.type === "session.idle" || status === "idle") setIsRunning(false);
                    else if (status === "busy" || status === "retry") setIsRunning(true);
                  }
                  if (payload.type === "session.idle" && (!eventSession || eventSession === activeSession) && !syncLockRef.current) {
                    syncLockRef.current = true;
                    setSyncing(true);
                    void onSyncFiles().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not sync the completed Kilo changes.")).finally(() => {
                      syncLockRef.current = false;
                      setSyncing(false);
                    });
                  }
                } catch { /* ignore non-JSON keepalive events */ }
              }
              newline = buffer.indexOf("\n");
            }
          }
        } catch {
          // Reconnect below; the chat remains usable through explicit refresh.
        } finally {
          activeController = null;
        }
        if (!cancelled) await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    })();
    return () => { cancelled = true; activeController?.abort(); };
  }, [activeSession, kiloRequest, loadSnapshot, onSyncFiles]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const sendPrompt = async () => {
    const prompt = draft.trim();
    if (!prompt || !activeSession || busy) return;
    setDraft("");
    setBusy(true);
    setIsRunning(true);
    setError("");
    try {
      const devStudioRules = [
        "DevStudio workspace rules: work only in this repository and current branch.",
        "Preserve the existing framework, architecture, and project conventions. Do not replace the project with a generic starter.",
        "Implement the requested change, run the relevant checks, and when finished commit and push the changes to the current branch so DevStudio can sync them back.",
        "Never expose, print, or commit secrets. Do not modify DevStudio's .devcontainer bootstrap configuration.",
      ].join(" ");
      await kiloRequest("/session/" + encodeURIComponent(activeSession) + "/prompt_async", "POST", {
        parts: [{ type: "text", text: prompt + "\n\n" + devStudioRules }],
        model: selectedModel ? { providerID: "kilo", modelID: selectedModel } : undefined,
        agent: selectedAgent || undefined,
      });
      await loadSnapshot(activeSession);
    } catch (cause) {
      setIsRunning(false);
      setError(cause instanceof Error ? cause.message : "Kilo could not send this request.");
      setDraft(prompt);
    } finally {
      setBusy(false);
    }
  };

  const updateQuestionSelection = (requestId: string, questionIndex: number, value: string, multiple: boolean) => {
    setQuestionSelections((current) => {
      const next = [...(current[requestId] ?? [])];
      const selected = next[questionIndex] ?? [];
      next[questionIndex] = multiple
        ? (selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value])
        : [value];
      return { ...current, [requestId]: next };
    });
  };

  const answerQuestion = async (request: KiloQuestion) => {
    const answers = request.questions.map((_, index) => questionSelections[request.id]?.[index] ?? []);
    if (answers.some((answer) => !answer.length)) {
      setError("Answer each Kilo question before submitting.");
      return;
    }
    try {
      await kiloRequest("/question/" + encodeURIComponent(request.id) + "/reply", "POST", { answers });
      setQuestionSelections((current) => { const next = { ...current }; delete next[request.id]; return next; });
      await loadSnapshot(activeSession);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send your answer to Kilo.");
    }
  };

  const rejectQuestion = async (requestId: string) => {
    try {
      await kiloRequest("/question/" + encodeURIComponent(requestId) + "/reject", "POST");
      await loadSnapshot(activeSession);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not dismiss this Kilo question.");
    }
  };

  const respondToPermission = async (permissionId: string, reply: "once" | "always" | "reject") => {
    try {
      await kiloRequest("/permission/" + encodeURIComponent(permissionId) + "/reply", "POST", { reply });
      await loadSnapshot(activeSession);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the Kilo permission.");
    }
  };

  const stopSession = async () => {
    if (!activeSession || !isRunning) return;
    try {
      await kiloRequest("/session/" + encodeURIComponent(activeSession) + "/abort", "POST");
      setIsRunning(false);
      await loadSnapshot(activeSession);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Kilo could not stop this task.");
    }
  };

  const syncFiles = async () => {
    if (syncLockRef.current) return;
    syncLockRef.current = true;
    setSyncing(true);
    try {
      await onSyncFiles();
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sync the Codespace changes.");
    } finally {
      syncLockRef.current = false;
      setSyncing(false);
    }
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-[#0B0F17]">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E293B] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={onBack} className="rounded-md p-1.5 text-[#94A3B8] hover:bg-white/5 hover:text-white" aria-label="Back to Agent chat"><ArrowLeft size={15}/></button>
          <div className="grid h-7 w-7 place-items-center rounded-lg border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#60A5FA]"><Bot size={15}/></div>
          <div className="min-w-0"><p className="truncate text-xs font-semibold text-[#E2E8F0]">Kilo · DevStudio</p><p className="text-[9px] text-[#64748B]">Official Kilo runtime · GitHub Codespaces</p></div>
        </div>
        <div className="flex items-center gap-1.5">
          {isRunning && <button type="button" onClick={() => void stopSession()} className="rounded-md border border-rose-400/30 px-2 py-1.5 text-[10px] text-rose-200 hover:bg-rose-400/10">Stop</button>}
          <button type="button" onClick={() => void syncFiles()} disabled={syncing || connecting} className="rounded-md border border-white/10 px-2 py-1.5 text-[10px] text-[#CBD5E1] hover:border-blue-400/40 disabled:opacity-50">{syncing ? <LoaderCircle size={12} className="animate-spin"/> : <RefreshCw size={12}/>} Sync files</button>
          <button type="button" onClick={() => void resumeAndReconnect()} className="rounded-md border border-white/10 px-2 py-1.5 text-[10px] text-[#CBD5E1] hover:border-blue-400/40">Resume Codespace</button>
          <button type="button" onClick={() => void createSession()} disabled={busy || connecting} className="rounded-md bg-[#2563EB] px-2 py-1.5 text-[10px] font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-50"><MessageSquarePlus size={12} className="mr-1 inline"/>New chat</button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-[150px] shrink-0 flex-col border-r border-[#1E293B] sm:flex">
          <div className="border-b border-[#1E293B] px-3 py-2 text-[9px] font-semibold uppercase tracking-[.16em] text-[#64748B]">Sessions</div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {sessions.map((session) => <button key={session.id} type="button" onClick={() => { setActiveSession(session.id); setIsRunning(false); }} className={`mb-1 w-full truncate rounded-md px-2 py-2 text-left text-[10px] ${activeSession === session.id ? "bg-[#1E3A5F] text-[#DBEAFE]" : "text-[#94A3B8] hover:bg-white/5 hover:text-white"}`}>{session.title || "New conversation"}</button>)}
            {!sessions.length && !connecting && <p className="px-2 py-3 text-[10px] leading-4 text-[#64748B]">No chats yet.</p>}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {connecting ? <div className="flex flex-1 items-center justify-center gap-2 text-xs text-[#94A3B8]"><LoaderCircle size={15} className="animate-spin"/>Connecting to your Codespace…</div> : <>
            <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 sm:p-4">
              {!messages.length && <div className="mx-auto mt-10 max-w-sm text-center"><div className="mx-auto grid h-11 w-11 place-items-center rounded-2xl border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#60A5FA]"><Bot size={21}/></div><p className="mt-3 text-sm font-semibold text-[#E2E8F0]">What should Kilo build?</p><p className="mt-1 text-[11px] leading-5 text-[#94A3B8]">Kilo runs against the real project files in your private Codespace. Your chat stays here in DevStudio.</p></div>}
              {questions.filter((question) => question.sessionID === activeSession).map((request) => <div key={request.id} className="rounded-xl border border-sky-400/30 bg-sky-400/5 p-3">
                <p className="text-[10px] font-semibold text-sky-200">Kilo has a question</p>
                {request.questions.map((question, questionIndex) => <div key={questionIndex} className="mt-2">
                  <p className="text-[10px] leading-4 text-[#E2E8F0]">{question.header || question.question}</p>
                  {question.options?.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{question.options.map((option) => {
                    const selected = (questionSelections[request.id]?.[questionIndex] ?? []).includes(option.label);
                    return <button key={option.label} type="button" onClick={() => updateQuestionSelection(request.id, questionIndex, option.label, Boolean(question.multiple))} className={`rounded-md border px-2 py-1 text-[10px] ${selected ? "border-sky-400 bg-sky-400/15 text-sky-100" : "border-white/10 text-[#CBD5E1] hover:bg-white/5"}`} title={option.description}>{option.label}</button>;
                  })}</div> : <input value={questionSelections[request.id]?.[questionIndex]?.[0] ?? ""} onChange={(event) => updateQuestionSelection(request.id, questionIndex, event.target.value, false)} placeholder="Type your answer…" className="mt-1 w-full rounded-md border border-white/10 bg-[#0B0F17] px-2 py-1.5 text-[10px] text-[#E2E8F0] outline-none"/>}
                </div>)}
                <div className="mt-2 flex gap-2"><button type="button" onClick={() => void answerQuestion(request)} className="rounded-md bg-[#2563EB] px-2.5 py-1.5 text-[10px] font-semibold text-white">Send answer</button><button type="button" onClick={() => void rejectQuestion(request.id)} className="rounded-md border border-white/15 px-2.5 py-1.5 text-[10px] text-[#CBD5E1]">Dismiss</button></div>
              </div>)}
              {permissions.filter((permission) => permission.sessionID === activeSession).map((permission) => <div key={permission.id} className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-3">
                <p className="text-[10px] font-semibold text-amber-200">Kilo needs permission · {permission.permission}</p>
                <p className="mt-1 break-words text-[10px] leading-4 text-[#CBD5E1]">{(permission.patterns ?? []).join(", ") || "Approve this requested action?"}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => void respondToPermission(permission.id, "once")} className="rounded-md bg-[#2563EB] px-2.5 py-1.5 text-[10px] font-semibold text-white">Allow once</button>
                  <button type="button" onClick={() => void respondToPermission(permission.id, "always")} className="rounded-md border border-white/15 px-2.5 py-1.5 text-[10px] text-[#CBD5E1]">Always allow</button>
                  <button type="button" onClick={() => void respondToPermission(permission.id, "reject")} className="rounded-md border border-rose-400/30 px-2.5 py-1.5 text-[10px] text-rose-200">Reject</button>
                </div>
              </div>)}
              {messages.map((message, index) => {
                const role = messageRole(message);
                const text = messageText(message);
                if (!text) return null;
                return <div key={message.info?.id || index} className={`flex ${role === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[94%] rounded-xl px-3 py-2.5 text-[11px] leading-5 ${role === "user" ? "bg-[#1D4ED8] text-white" : "border border-[#26364D] bg-[#111827] text-[#D5DFEA]"}`}>
                    <p className="mb-1 text-[9px] font-semibold uppercase tracking-wider opacity-60">{role === "user" ? "You" : role === "assistant" ? "Kilo" : role}</p>
                    <pre className="whitespace-pre-wrap break-words font-sans">{text}</pre>
                  </div>
                </div>;
              })}
            </div>
            {error && <div className="mx-3 mb-2 flex items-center justify-between gap-3 rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 py-2 text-[10px] leading-4 text-rose-200"><span>{error}</span><button type="button" onClick={() => void retryConnection()} className="shrink-0 rounded-md border border-rose-400/30 px-2 py-1 text-[9px]">Retry</button></div>}
            <div className="shrink-0 border-t border-[#1E293B] p-3">
              <div className="rounded-xl border border-[#334155] bg-[#111827] focus-within:border-[#3B82F6]/60">
                <textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendPrompt(); } }} placeholder="Ask Kilo to build, fix, or explain something…" rows={3} className="max-h-36 min-h-[72px] w-full resize-y bg-transparent px-3 py-2.5 text-[11px] leading-5 text-[#E2E8F0] outline-none placeholder:text-[#64748B]" />
                <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] px-2 py-2">
                  <label className="flex items-center gap-1 text-[9px] text-[#64748B]">Model <select value={selectedModel} onChange={(event) => setSelectedModel(event.target.value)} className="max-w-[150px] rounded border border-white/10 bg-[#0B0F17] px-1.5 py-1 text-[9px] text-[#CBD5E1]">{(models.length ? models : [{ id: "kilo-auto/free", name: "Kilo Auto · Free" }]).map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}</select></label>
                  <label className="flex items-center gap-1 text-[9px] text-[#64748B]">Agent <select value={selectedAgent} onChange={(event) => setSelectedAgent(event.target.value)} className="max-w-[100px] rounded border border-white/10 bg-[#0B0F17] px-1.5 py-1 text-[9px] text-[#CBD5E1]">{(agents.length ? agents : [{ name: "code" }]).map((agent) => <option key={agent.name} value={agent.name}>{agent.name.charAt(0).toUpperCase() + agent.name.slice(1)}</option>)}</select></label>
                  <span className="ml-auto text-[9px] text-[#64748B]">Enter to send · Shift+Enter for a new line</span>
                  <Button type="button" size="sm" onClick={() => void sendPrompt()} disabled={!draft.trim() || !activeSession || busy} className="h-7 bg-[#2563EB] px-3 text-[10px] hover:bg-[#3B82F6]">{busy ? <LoaderCircle size={12} className="animate-spin"/> : <Send size={12}/>}<span className="ml-1">Send</span></Button>
                </div>
                <p className="px-2 pb-2 text-[9px] leading-4 text-[#64748B]">Auto Free costs $0, but partner model providers may log prompts and outputs. Never paste passwords, API keys, or confidential data.</p>
              </div>
            </div>
          </>}
        </div>
      </div>
    </section>
  );
}
