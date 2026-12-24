import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowUp, LoaderCircle, MessageCircle, Sparkles, TerminalSquare } from "lucide-react";
import { runCodingAgent } from "@/lib/agent.functions";

type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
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

const starterPrompts = [
  "Analyze this project and explain how it works.",
  "What should I improve first to make this product better?",
  "Help me plan a new feature for this project.",
  "Review the architecture and identify potential problems.",
];

export function ExpertAgentChatPanel({
  projectId,
  projectName,
  framework,
  files,
  onOpenTerminal,
}: {
  projectId: string;
  projectName: string;
  framework: string;
  files: Record<string, string>;
  onOpenTerminal: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [working, setWorking] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([{
    id: 1,
    role: "assistant",
    content: "Hi! I'm here to think through this project with you. I can explore how it works, explain the code and architecture, review the experience, brainstorm product ideas, compare approaches, and help you plan what to build next. I can read your project files, but this chat won't change them.",
  }]);
  const endRef = useRef<HTMLDivElement>(null);
  const messageIdRef = useRef(2);
  const runAgent = useServerFn(runCodingAgent);
  const frameworkValue = resolveFramework(framework);
  const fileCount = Object.keys(files).filter((path) => !path.split("/").some((part) => part === "node_modules" || part === "dist")).length;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, working]);

  const send = async (suggestedPrompt?: string) => {
    const request = (suggestedPrompt ?? prompt).trim();
    if (!request || working) return;
    setPrompt("");
    const userMessage: ChatMessage = { id: messageIdRef.current++, role: "user", content: request };
    const priorMessages = messages.slice(-8).map((message) => ({
      role: message.role,
      content: message.content.slice(0, 3000),
    }));
    setMessages((current) => [...current, userMessage]);
    setWorking(true);
    try {
      const result = await runAgent({
        data: {
          projectId,
          prompt: "PROJECT: " + projectName + "\\nFRAMEWORK: " + (framework || "not detected") + "\\n\\nUSER MESSAGE:\\n" + request,
          mode: "chat",
          ...(frameworkValue ? { framework: frameworkValue } : {}),
          modelTier: "fast",
          files,
          history: priorMessages,
        },
      });
      setMessages((current) => [...current, {
        id: messageIdRef.current++,
        role: "assistant",
        content: result.message || "I couldn't form a useful response from the current project context. Try asking about a specific part of the project.",
      }]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "I couldn't reach the project chat right now. Please try again.";
      setMessages((current) => [...current, {
        id: messageIdRef.current++,
        role: "assistant",
        content: message,
        failed: true,
      }]);
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#0B0F17] text-[#E8EEF8]">
      <div className="flex min-h-[60px] shrink-0 items-center justify-between gap-3 border-b border-[#1E293B] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]"><MessageCircle size={17}/></div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold tracking-tight text-white">Chat</p>
            <p className="truncate text-[10px] text-[#8292A9]">{projectName} · {fileCount} project files in context</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/[0.07] px-2.5 py-1.5 text-[10px] font-semibold text-emerald-300" title="Uses the free Kilo model route. Chat does not consume DevStudio build credits.">
            <Sparkles size={11}/> Kilo · Free
          </div>
          <button type="button" onClick={onOpenTerminal} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#26364D] bg-[#111827] px-2.5 text-[10px] font-medium text-[#AEBBD0] transition hover:border-[#477FCB]/60 hover:text-white" title="Open the optional advanced terminal">
            <TerminalSquare size={12}/> Terminal
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5">
          {messages.length === 1 && (
            <div className="pb-2 pt-3">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-[#3B82F6]/25 bg-[#3B82F6]/10 text-[#93C5FD]"><Sparkles size={20}/></div>
              <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.03em] text-white">Think through your project.</h2>
              <p className="mt-2 max-w-[600px] text-[12px] leading-6 text-[#98A8BE]">Ask questions, explore ideas, understand your codebase, or plan the next version of {projectName}. I use the saved project files as context and keep this conversation read-only.</p>
              <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {starterPrompts.map((suggestion) => (
                  <button key={suggestion} type="button" disabled={working} onClick={() => void send(suggestion)} className="min-h-[58px] rounded-xl border border-[#26364D] bg-[#101827] px-3.5 py-3 text-left text-[11px] leading-5 text-[#B8C7DA] transition hover:border-[#3B82F6]/50 hover:bg-[#142137] hover:text-white disabled:opacity-50">{suggestion}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message) => (
            <div key={message.id} className={message.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <div className={message.role === "user" ? "max-w-[90%] rounded-2xl rounded-br-md border border-[#315B91]/45 bg-[#14263D] px-4 py-3.5" : "w-full max-w-full rounded-2xl rounded-bl-md border border-[#202E41] bg-[#101722] px-4 py-3.5"}>
                <div className="mb-2 flex items-center gap-2">
                  {message.role === "assistant" ? <Sparkles size={12} className="text-[#75AFFF]"/> : <span className="h-1.5 w-1.5 rounded-full bg-[#60A5FA]"/>}
                  <span className="text-[10px] font-semibold text-[#AFC0D6]">{message.role === "assistant" ? "Project chat" : "You"}</span>
                  {message.failed && <span className="ml-auto text-[9px] font-medium text-rose-300">Couldn't respond</span>}
                </div>
                <p className={"whitespace-pre-wrap break-words text-[12px] leading-[1.8] " + (message.failed ? "text-rose-200" : "text-[#D6E0ED]")}>{message.content}</p>
              </div>
            </div>
          ))}
          {working && (
            <div className="flex justify-start">
              <div className="flex w-full items-center gap-2.5 rounded-xl border border-[#202E41] bg-[#101722] px-4 py-3.5 text-[11px] text-[#AFC0D6]">
                <LoaderCircle size={14} className="animate-spin text-[#75AFFF]"/> Thinking about your project…
              </div>
            </div>
          )}
          <div ref={endRef}/>
        </div>
      </div>

      <div className="shrink-0 border-t border-[#1E293B] bg-[#0D1420] px-3 pb-3 pt-3 sm:px-4">
        <div className="mx-auto w-full max-w-[760px] overflow-hidden rounded-2xl border border-[#2B3B52] bg-[#111B29] shadow-[0_12px_40px_rgba(0,0,0,0.22)] transition focus-within:border-[#477FCB]/80 focus-within:shadow-[0_0_0_3px_rgba(59,130,246,0.10)]">
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}
            placeholder="Ask about your project, discuss an idea, or plan what to build…"
            rows={3}
            disabled={working}
            className="max-h-44 min-h-[88px] w-full resize-y bg-transparent px-4 py-3 text-[13px] leading-6 text-[#F1F5F9] outline-none placeholder:text-[#73849B] disabled:opacity-60"
          />
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] px-3 py-2">
            <span className="px-1 text-[10px] text-[#8292A9]">Project-aware chat · Read-only</span>
            <button type="button" onClick={() => void send()} disabled={!prompt.trim() || working} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#3B82F6] px-4 text-[11px] font-semibold text-white shadow-md shadow-blue-950/30 transition hover:bg-[#4B91FF] disabled:cursor-not-allowed disabled:opacity-40">
              {working ? <LoaderCircle size={13} className="animate-spin"/> : <ArrowUp size={14}/>}
              {working ? "Thinking…" : "Send"}
            </button>
          </div>
        </div>
        <p className="mx-auto mt-2 max-w-[760px] text-center text-[9px] text-[#65768D]">Enter to send · Shift + Enter for a new line · Free chat does not use build credits</p>
      </div>
    </div>
  );
}
