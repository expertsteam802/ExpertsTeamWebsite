import { useState, type ReactNode, type RefObject } from "react";
import { ArrowUpRight, Check, Loader2, Power, RefreshCw, TerminalSquare } from "lucide-react";
import type { AgentRuntimeProvider } from "@/lib/agent-session-store";
import { useStudioUsage } from "@/hooks/use-studio-usage";
import { formatMinutes } from "@/lib/studio-plans";
import { cn } from "@/lib/utils";
import { StatusDot, StudioButton, studioFocus } from "./studio-ui";

export const runtimeNames: Record<AgentRuntimeProvider, string> = {
  instabox: "InstaBox machine",
  daytona: "the shared machine",
  upstash: "Upstash Box",
  codespaces: "GitHub Codespaces",
};

export function AgentPaneHeader({ provider, launched, connected, failed, detached, syncing, stopping, canSync, onSync, onStop }: {
  provider: AgentRuntimeProvider; launched: boolean; connected: boolean; failed: boolean; detached: boolean;
  syncing: boolean; stopping: boolean; canSync: boolean; onSync: () => void; onStop: () => void;
}) {
  const status = !launched ? <StatusDot tone="off" label="Not running"/>
    : connected ? <StatusDot tone="on" label="Connected"/>
    : detached ? <StatusDot tone="off" label="In another tab"/>
    : failed ? <StatusDot tone="error" label="Stopped"/>
    : <StatusDot tone="busy" label="Connecting"/>;
  return (
    <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[#1E293B] bg-[#111827] pl-3 pr-2">
      <div className="flex min-w-0 items-center gap-2">
        <TerminalSquare size={15} className="shrink-0 text-[#60A5FA]"/>
        <h2 className="truncate text-[13px] font-semibold text-[#F1F5F9]" title={launched ? "Expert Agent on " + runtimeNames[provider] : "Expert Agent"}>Expert Agent</h2>
        {status}
      </div>
      {launched && (
        <div className="flex shrink-0 items-center gap-1">
          <StudioButton tone="ghost" className="h-7 px-2" disabled={!canSync || syncing} onClick={onSync} title="Bring the agent's files into the editor, including files it deleted" icon={<RefreshCw size={13} className={syncing ? "animate-spin motion-reduce:animate-none" : ""}/>}>Sync</StudioButton>
          <StudioButton tone="ghost" className="h-7 px-2 hover:text-rose-300" disabled={stopping} onClick={onStop} title={provider === "upstash" ? "Pause the box and keep its workspace" : provider === "codespaces" ? "Disconnect from the Codespace" : "End the session and delete this machine. Project files stay saved."} icon={stopping ? <Loader2 size={13} className="animate-spin"/> : <Power size={13}/>}>{stopping ? "Ending" : "End"}</StudioButton>
        </div>
      )}
    </header>
  );
}

function RuntimeRow({ name, detail, state, ready, children }: { name: string; detail: string; state: string; ready: boolean; children: ReactNode }) {
  return (
    <li className="px-4 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-[#E2E8F0]">{name}{ready && <Check size={13} className="text-[#6EE7B7]" aria-hidden/>}</p>
          <p className="mt-0.5 text-xs leading-5 text-[#94A3B8]">{detail}</p>
          <span className="sr-only">{state}</span>
        </div>
      </div>
      <div className="mt-2.5">{children}</div>
    </li>
  );
}

export interface CodespacesLauncher {
  connected: boolean;
  loading: boolean;
  repositoryReady: boolean;
  /** GitHub's own state name, or null when this project has no machine yet. */
  state: string | null;
  ready: boolean;
  busy: "sync" | "create" | "stop" | "delete" | null;
  onConnect: () => void;
  onLinkRepository: () => void;
  onStart: () => void;
  onStop: () => void;
  onDelete: () => void;
}

export function AgentLauncher({ filesReady, codespaces, instabox, daytona, upstash, onLaunch, onUseChat }: {
  filesReady: boolean;
  codespaces: CodespacesLauncher;
  instabox: { connected: boolean; loading: boolean; onConnect: () => void };
  daytona: { available: boolean; loading: boolean; message: string };
  upstash: { connected: boolean; loading: boolean; saving: boolean; onSave: (apiKey: string) => Promise<boolean>; onDisconnect: () => void };
  onLaunch: (provider: AgentRuntimeProvider) => void;
  onUseChat: () => void;
}) {
  const usage = useStudioUsage();
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const minutesLeft = usage.data && !usage.data.unlimited ? usage.data.machineMinutesLimit - usage.data.machineMinutesUsed : null;
  const launch = (provider: AgentRuntimeProvider, tone: "primary" | "default" = "default") => (
    <StudioButton tone={tone} className="w-full" disabled={!filesReady} onClick={() => onLaunch(provider)}>{filesReady ? "Start the agent" : "Loading project"}</StudioButton>
  );
  const checking = <StudioButton className="w-full" disabled icon={<Loader2 size={13} className="animate-spin motion-reduce:animate-none"/>}>Checking</StudioButton>;
  const spinner = <Loader2 size={13} className="animate-spin motion-reduce:animate-none"/>;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="px-4 pb-3 pt-5">
        <h3 className="text-base font-semibold tracking-tight text-white">An agent with its own computer</h3>
        <p className="mt-1 text-[13px] leading-5 text-[#94A3B8]">For people who know terminals. It installs packages, runs tests and works on big projects. For everything else, <button type="button" onClick={onUseChat} className={cn("rounded text-[#93C5FD] hover:underline", studioFocus)}>the chat</button> is easier.</p>
      </div>
      <h4 className="px-4 pb-2 pt-1 text-xs font-medium text-[#CBD5E1]">On your own account</h4>
      <ul className="divide-y divide-[#1E293B] border-y border-[#1E293B] bg-[#111827]/60">
        <RuntimeRow name="GitHub Codespaces" ready={codespaces.connected} state={codespaces.connected ? "Connected" : "Not connected"} detail="Best free choice. GitHub gives every personal account about 60 hours a month, without a card.">
          {codespaces.loading ? checking
            : !codespaces.connected ? <StudioButton tone="primary" className="w-full" onClick={codespaces.onConnect}>Connect GitHub</StudioButton>
            : !codespaces.repositoryReady ? <StudioButton className="w-full" onClick={codespaces.onLinkRepository}>Choose where the code is kept</StudioButton>
            : codespaces.ready ? <div className="flex gap-2">{launch("codespaces", "primary")}<StudioButton tone="ghost" disabled={Boolean(codespaces.busy)} onClick={codespaces.onStop}>{codespaces.busy === "stop" ? "Pausing" : "Pause"}</StudioButton></div>
            : <div className="flex gap-2"><StudioButton tone="primary" className="flex-1" disabled={!filesReady || Boolean(codespaces.busy)} onClick={codespaces.onStart} icon={codespaces.busy === "sync" || codespaces.busy === "create" ? spinner : undefined}>{codespaces.busy === "sync" ? "Copying your project" : codespaces.busy === "create" ? "Starting, this takes minutes" : codespaces.state ? "Continue" : "Start the agent"}</StudioButton></div>}
          {codespaces.connected && codespaces.state && <p className="mt-2 flex items-center justify-between gap-3 text-[11px] text-[#94A3B8]"><span>GitHub says: {codespaces.state}</span><button type="button" disabled={Boolean(codespaces.busy)} onClick={codespaces.onDelete} className={cn("rounded hover:text-rose-300 disabled:opacity-50", studioFocus)}>{codespaces.busy === "delete" ? "Deleting" : "Delete machine"}</button></p>}
        </RuntimeRow>
        <RuntimeRow name="InstaBox" ready={instabox.connected} state={instabox.connected ? "Connected" : "Not connected"} detail="A bigger machine on your own account. It is deleted when you end the session.">
          {instabox.loading ? checking : instabox.connected ? launch("instabox") : <StudioButton className="w-full" onClick={instabox.onConnect}>Connect InstaBox</StudioButton>}
        </RuntimeRow>
        <RuntimeRow name="Upstash Box" ready={upstash.connected} state={upstash.connected ? "Connected" : "Not connected"} detail="Only counts time while it works. It pauses and keeps your files.">
          {upstash.loading ? checking : upstash.connected
            ? <div className="flex gap-2">{launch("upstash")}<StudioButton tone="ghost" onClick={upstash.onDisconnect}>Remove key</StudioButton></div>
            : !showKey ? <StudioButton className="w-full" onClick={() => setShowKey(true)}>Add API key</StudioButton>
            : <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void upstash.onSave(apiKey.trim()).then((saved) => { if (saved) setApiKey(""); }); }}>
                <label className="block text-xs text-[#94A3B8]" htmlFor="upstash-box-key">API key from the <a href="https://console.upstash.com/box" target="_blank" rel="noreferrer" className="text-[#93C5FD] underline underline-offset-2">Box console</a></label>
                <input id="upstash-box-key" autoFocus type="password" autoComplete="new-password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} className={cn("h-9 w-full rounded-lg border border-[#334155] bg-[#0B0F17] px-3 text-xs text-white", studioFocus)}/>
                <div className="flex gap-2">
                  <StudioButton type="submit" tone="primary" className="flex-1" disabled={!apiKey.trim() || upstash.saving}>{upstash.saving ? "Checking" : "Save key"}</StudioButton>
                  <StudioButton tone="ghost" onClick={() => { setShowKey(false); setApiKey(""); }}>Cancel</StudioButton>
                </div>
              </form>}
        </RuntimeRow>
      </ul>
      <h4 className="px-4 pb-2 pt-5 text-xs font-medium text-[#CBD5E1]">On our machine</h4>
      <ul className="border-y border-[#1E293B] bg-[#111827]/60">
        <RuntimeRow name="Shared machine" ready={daytona.available} state={daytona.available ? "Ready" : "Unavailable"}
          detail={minutesLeft === null ? "Nothing to connect." : "Nothing to connect. You have " + formatMinutes(minutesLeft) + " left this month."}>
          {daytona.loading ? checking
            : !daytona.available ? <p className="text-xs leading-5 text-[#FCD34D]">{daytona.message}</p>
            : minutesLeft !== null && minutesLeft < 1 ? <p className="text-xs leading-5 text-[#FCD34D]">This month's time is used. Use your own account above, or the chat.</p>
            : launch("daytona")}
        </RuntimeRow>
      </ul>
      <p className="px-4 py-4 text-[11px] leading-5 text-[#94A3B8]">Keys are checked on the server and stored encrypted. <a href="/devstudio/connections" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[#93C5FD] hover:underline">Setup guides <ArrowUpRight size={11}/></a></p>
    </div>
  );
}

export function AgentTerminalSurface({ hostRef, connected, failed, detached, reconnecting, progress, stage, seconds, onRetry, onTakeOver, onStop }: {
  hostRef: RefObject<HTMLDivElement | null>;
  connected: boolean; failed: boolean; detached: boolean; reconnecting: boolean;
  progress: number; stage: string; seconds: number;
  onRetry: () => void; onTakeOver: () => void; onStop: () => void;
}) {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={hostRef} className="expert-terminal-host relative min-h-0 flex-1 overflow-hidden p-0 [&_.xterm]:p-2" aria-label="Expert Agent terminal"/>
      {failed && (
        <div role="alert" className="flex shrink-0 items-center justify-between gap-3 border-t border-rose-500/25 bg-rose-500/[0.07] px-3 py-2">
          <p className="text-xs text-rose-200">The agent is not connected. Your files are saved.</p>
          <StudioButton tone="primary" className="h-7" onClick={onRetry}>Try again</StudioButton>
        </div>
      )}
      {/* A short network drop must not hide the conversation. */}
      {!connected && !failed && !detached && reconnecting && (
        <div role="status" className="absolute inset-x-0 top-0 z-10 flex items-center justify-center gap-2 border-b border-[#26364D] bg-[#111827]/95 py-1.5 text-xs text-[#93C5FD]"><Loader2 size={12} className="animate-spin motion-reduce:animate-none"/> Reconnecting. What you type is sent when the connection is back.</div>
      )}
      {detached && (
        <div className="absolute inset-0 z-20 grid place-items-center bg-[#0B0F17]/90 p-6 text-center">
          <div><p className="text-sm font-semibold text-white">This agent is open in another tab</p><p className="mt-1 text-xs text-[#94A3B8]">It can be used in one tab at a time.</p><StudioButton tone="primary" className="mt-4" onClick={onTakeOver}>Use it here</StudioButton></div>
        </div>
      )}
      {!connected && !failed && !detached && !reconnecting && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-[#0B0F17] p-6">
          <div className="w-full max-w-[280px]">
            <div className="flex items-baseline justify-between gap-3"><p className="text-sm font-semibold text-[#F1F5F9]">{stage}</p><span className="font-mono text-xs tabular-nums text-[#94A3B8]">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span></div>
            <div role="progressbar" aria-label="Agent launch progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="mt-3 h-1 overflow-hidden rounded-full bg-[#1E293B]"><div className="h-full rounded-full bg-[#3B82F6] transition-[width] duration-500" style={{ width: progress + "%" }}/></div>
            <p className="mt-3 text-xs leading-5 text-[#94A3B8]">{seconds > 45 ? "A new machine can take a few minutes. You can keep working in Code and Preview." : "You can keep working while this starts."}</p>
            <StudioButton tone="ghost" className="mt-2 -ml-3 h-7" onClick={onStop}>Cancel</StudioButton>
          </div>
        </div>
      )}
    </div>
  );
}
