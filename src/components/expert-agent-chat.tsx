import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowUp, CheckCircle2, Code2, LoaderCircle, Sparkles, TerminalSquare, WandSparkles } from "lucide-react";
import { toast } from "sonner";
import { runCodingAgent } from "@/lib/agent.functions";
import { loadBrowserAgentMessages, saveBrowserAgentMessages } from "@/lib/browser-project-storage";

type ModelTier = "fast" | "balanced" | "architect";
type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  changedFiles?: string[];
  failed?: boolean;
};

function resolveFramework(value: string): "nextjs" | "tanstack" | "vite" | "vue" | "sveltekit" | "node" | "html" | undefined {
  const framework = value.toLowerCase();
  if (framework.includes("next")) return "nextjs";
  if (framework.includes("tanstack")) return "tanstack";
  if (framework.includes("svelte")) return "sveltekit";
  if (framework.includes("vue")) return "vue";
  if (framework.includes("node") || framework.includes("express")) return "node";
  if (framework.includes("vite") || framework.includes("react")) return "vite";
  if (framework.includes("html") || framework.includes("vanilla")) return "html";
  return undefined;
}

export function ExpertAgentChatPanel({
  projectId,
  framework,
  files,
  onApplyChanges,
  onOpenTerminal,
  onOpenPreview,
}: {
  projectId: string;
  framework: string;
  files: Record<string, string>;
  onApplyChanges: (nextFiles: Record<string, string>) => Promise<void>;
  onOpenTerminal: () => void;
  onOpenPreview: (files: Record<string, string>) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [modelTier, setModelTier] = useState<ModelTier>("fast");
  const [working, setWorking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [historyLoadedProjectId, setHistoryLoadedProjectId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([{
    id: 1,
    role: "assistant",
    content: "Hi! Tell me what you want to build or change. I can create pages, improve the design, fix problems, connect your database, and prepare your project to go live. You don't need to know code or commands.",
  }]);
  const endRef = useRef<HTMLDivElement>(null);
  const runAgent = useServerFn(runCodingAgent);

  const modelOptions = useMemo(() => [
    { value: "fast" as const, label: "Quick", detail: "1 credit · Faster replies" },
    { value: "balanced" as const, label: "Balanced", detail: "2 credits · Everyday building" },
    { value: "architect" as const, label: "Deep", detail: "3 credits · Complex projects" },
  ], []);

  useEffect(() => {
    let active = true;
    setHistoryLoadedProjectId("");
    setMessages([{
      id: 1,
      role: "assistant",
      content: "Hi! Tell me what you want to build or change. I can create pages, improve the design, fix problems, connect your database, and prepare your project to go live. You don't need to know code or commands.",
    }]);
    void loadBrowserAgentMessages<ChatMessage>(projectId).then((saved) => {
      if (active && saved?.length) setMessages(saved);
    }).finally(() => {
      if (active) setHistoryLoadedProjectId(projectId);
    });
    return () => { active = false; };
  }, [projectId]);

  useEffect(() => {
    if (historyLoadedProjectId === projectId) void saveBrowserAgentMessages(projectId, messages);
  }, [historyLoadedProjectId, messages, projectId]);

  const send = async () => {
    const request = prompt.trim();
    if (!request || working || historyLoadedProjectId !== projectId) return;
    setPrompt("");
    const userMessage: ChatMessage = { id: Date.now(), role: "user", content: request };
    const frameworkValue = resolveFramework(framework);
    const priorMessages = messages.slice(-8).map((message) => ({
      role: message.role,
      content: message.content.slice(0, 3000),
    }));
    setMessages((current) => [...current, userMessage]);
    requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }));
    setWorking(true);
    try {
      const result = await runAgent({
        data: {
          projectId,
          prompt: request,
          mode: "build",
          ...(frameworkValue ? { framework: frameworkValue } : {}),
          modelTier,
          files,
          history: priorMessages,
        },
      });
      const changed = result.files ?? {};
      const changedPaths = Object.keys(changed);
      if (changedPaths.length) {
        setSaving(true);
        const nextFiles = { ...files };
        for (const [path, value] of Object.entries(changed)) {
          if (value === null) delete nextFiles[path];
          else nextFiles[path] = value;
        }
        await onApplyChanges(nextFiles);
        onOpenPreview(nextFiles);
      }
      setMessages((current) => [...current, {
        id: Date.now() + 1,
        role: "assistant",
        content: result.message || (changedPaths.length ? "Your changes are saved in the project." : "I checked your request. No project files needed changing."),
        changedFiles: changedPaths,
      }]);
      if (changedPaths.length) toast.success("Changes saved. Starting the browser preview…");
    } catch (error) {
      const message = error instanceof Error ? error.message : "I couldn't finish that request.";
      setMessages((current) => [...current, {
        id: Date.now() + 1,
        role: "assistant",
        content: message,
        failed: true,
      }]);
    } finally {
      setWorking(false);
      setSaving(false);
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#0B0F17] text-[#E8EEF8]">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E293B] px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]"><Sparkles size={16}/></div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold tracking-tight text-white">Expert Agent</p>
            <p className="truncate text-[10px] text-[#8292A9]">Browser-powered project builder</p>
          </div>
        </div>
        <button type="button" onClick={onOpenTerminal} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#26364D] bg-[#111827] px-2.5 text-[10px] font-medium text-[#AEBBD0] transition hover:border-[#477FCB]/60 hover:text-white" title="Open the browser terminal">
          <TerminalSquare size={13}/> Terminal
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5">
        <div className="mx-auto flex w-full max-w-[620px] flex-col gap-5">
          {messages.length === 1 && (
            <div className="pb-2 pt-4">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl border border-[#3B82F6]/25 bg-[#3B82F6]/10 text-[#93C5FD]"><WandSparkles size={19}/></div>
              <h2 className="text-[21px] font-semibold leading-tight tracking-[-0.03em] text-white">What should we work on?</h2>
              <p className="mt-2 max-w-[470px] text-[12px] leading-6 text-[#98A8BE]">Describe the result you want in everyday language. I'll work with the files and services already connected to this project.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {["Make the design look more professional", "Fix the current errors", "Add sign in and a database", "Make this ready to publish"].map((suggestion) => (
                  <button key={suggestion} type="button" onClick={() => setPrompt(suggestion)} className="rounded-full border border-[#26364D] bg-[#101827] px-3 py-2 text-left text-[10px] text-[#B8C7DA] transition hover:border-[#3B82F6]/50 hover:bg-[#142137] hover:text-white">{suggestion}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message) => (
            <div key={message.id} className={message.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <div className={message.role === "user" ? "max-w-[88%] rounded-2xl rounded-br-md border border-[#315B91]/45 bg-[#14263D] px-4 py-3.5" : "w-full max-w-[96%] rounded-2xl rounded-bl-md border border-[#202E41] bg-[#101722] px-4 py-3.5"}>
                <div className="mb-2 flex items-center gap-2">
                  {message.role === "assistant" ? <Sparkles size={12} className="text-[#75AFFF]"/> : <span className="h-1.5 w-1.5 rounded-full bg-[#60A5FA]"/>}
                  <span className="text-[10px] font-semibold text-[#AFC0D6]">{message.role === "assistant" ? "Expert Agent" : "You"}</span>
                  {message.failed && <span className="ml-auto text-[9px] font-medium text-rose-300">Needs attention</span>}
                </div>
                <p className={"whitespace-pre-wrap break-words text-[12px] leading-[1.75] " + (message.failed ? "text-rose-200" : "text-[#D6E0ED]")}>{message.content}</p>
                {!!message.changedFiles?.length && (
                  <div className="mt-3 border-t border-white/[0.07] pt-3">
                    <div className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold text-emerald-300"><CheckCircle2 size={12}/> Saved {message.changedFiles.length} project file{message.changedFiles.length === 1 ? "" : "s"}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {message.changedFiles.slice(0, 8).map((path) => <span key={path} className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#26364D] bg-[#0B111B] px-2 py-1 text-[9px] text-[#AFC0D6]"><Code2 size={10} className="shrink-0 text-[#78AFFF]"/><span className="truncate">{path}</span></span>)}
                      {message.changedFiles.length > 8 && <span className="self-center text-[9px] text-[#8292A9]">+{message.changedFiles.length - 8} more</span>}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
          {working && (
            <div className="flex justify-start">
              <div className="flex w-full max-w-[96%] items-center gap-2.5 rounded-xl border border-[#202E41] bg-[#101722] px-4 py-3.5 text-[11px] text-[#AFC0D6]">
                <LoaderCircle size={14} className="animate-spin text-[#75AFFF]"/>
                {saving ? "Saving your changes…" : "Building in your browser…"}
              </div>
            </div>
          )}
          <div ref={endRef}/>
        </div>
      </div>

      <div className="shrink-0 border-t border-[#1E293B] bg-[#0D1420] px-3 pb-3 pt-3 sm:px-4">
        <div className="mx-auto w-full max-w-[620px] overflow-hidden rounded-2xl border border-[#2B3B52] bg-[#111B29] shadow-[0_12px_40px_rgba(0,0,0,0.22)] transition focus-within:border-[#477FCB]/80 focus-within:shadow-[0_0_0_3px_rgba(59,130,246,0.10)]">
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}
            placeholder="Describe what you want to build…"
            rows={3}
            disabled={working || historyLoadedProjectId !== projectId}
            className="max-h-36 min-h-[76px] w-full resize-y bg-transparent px-4 py-3 text-[13px] leading-6 text-[#F1F5F9] outline-none placeholder:text-[#73849B] disabled:opacity-60"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <label htmlFor="expert-agent-model" className="text-[9px] font-medium text-[#8192A9]">Model</label>
              <select id="expert-agent-model" value={modelTier} onChange={(event) => setModelTier(event.target.value as ModelTier)} disabled={working} className="h-8 max-w-[230px] rounded-lg border border-[#2A3A50] bg-[#0D1521] px-2.5 text-[10px] font-medium text-[#D5E1F0] outline-none transition hover:border-[#477FCB]/60 focus:border-[#60A5FA] disabled:opacity-60">
                {modelOptions.map((option) => <option key={option.value} value={option.value}>{option.label} · {option.detail}</option>)}
              </select>
            </div>
            <button type="button" onClick={() => void send()} disabled={!prompt.trim() || working || historyLoadedProjectId !== projectId} className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#3B82F6] px-4 text-[11px] font-semibold text-white shadow-md shadow-blue-950/30 transition hover:bg-[#4B91FF] disabled:cursor-not-allowed disabled:opacity-40">
              {working ? <LoaderCircle size={13} className="animate-spin"/> : <ArrowUp size={14}/>}
              {working ? "Working…" : "Send"}
            </button>
          </div>
        </div>
        <p className="mx-auto mt-2 max-w-[620px] text-center text-[9px] text-[#65768D]">Enter to send · Shift + Enter for a new line · Model changes apply to your next message</p>
      </div>
    </div>
  );
}
