import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, CircleStop, LoaderCircle, PlugZap, RefreshCw, ShieldCheck, Sparkles, TerminalSquare, Wrench } from "lucide-react";
import { toast } from "sonner";
import { KiloBrowserAPI } from "@/lib/kilo-browser/api";
import { defaultProviderBaseUrl, type KiloBrowserCatalogModel } from "@/lib/kilo-browser/provider";
import type { KiloBrowserRuntime } from "@/lib/kilo-browser/runtime";
import { watchBrowserProject } from "@/lib/browser-webcontainer";
import type { KiloBrowserMessage, KiloBrowserModel, KiloBrowserPermission, KiloBrowserProvider, KiloBrowserSession, KiloBrowserQuestion, KiloBrowserMode, KiloBrowserSnapshot } from "@/lib/kilo-browser/types";

const PROVIDERS = KiloBrowserAPI.providers.list();

function formatKiloModelPricing(model: KiloBrowserCatalogModel) {
  const prices: string[] = [];
  if (model.inputPricePerMillion !== undefined) prices.push(`${model.inputPricePerMillion.toFixed(2)} / 1M input`);
  if (model.outputPricePerMillion !== undefined) prices.push(`${model.outputPricePerMillion.toFixed(2)} / 1M output`);
  return prices.length ? prices.join(" · ") : "Pricing not listed";
}

export function ExpertAgentChatPanel({ projectId, framework, files, onApplyChanges, onOpenTerminal }: {
  projectId: string; framework: string; files: Record<string, string>;
  onApplyChanges: (nextFiles: Record<string, string>) => Promise<void>; onOpenTerminal: () => void;
}) {
  const [provider, setProvider] = useState<KiloBrowserProvider>("kilo");
  const [mode, setMode] = useState<KiloBrowserMode>("code");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(defaultProviderBaseUrl("kilo"));
  const [models, setModels] = useState<KiloBrowserCatalogModel[]>([]);
  const selectedCatalogModel = models.find((item) => item.id === model);
  const [connected, setConnected] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [loadingModels, setLoadingModels] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<KiloBrowserMessage[]>([]);
  const [sessions, setSessions] = useState<KiloBrowserSession[]>([]);
  const [snapshots, setSnapshots] = useState<KiloBrowserSnapshot[]>([]);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [renamingSession, setRenamingSession] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteSession, setConfirmDeleteSession] = useState(false);
  const [working, setWorking] = useState(false);
  const [activity, setActivity] = useState("Ready");
  const [streamingText, setStreamingText] = useState("");
  const [toolOutput, setToolOutput] = useState("");
  const [permission, setPermission] = useState<KiloBrowserPermission | null>(null);
  const [pendingQuestions, setPendingQuestions] = useState<KiloBrowserQuestion[]>([]);
  const [questionAnswers, setQuestionAnswers] = useState<string[][]>([]);
  const [questionCustomAnswers, setQuestionCustomAnswers] = useState<string[]>([]);
  const [todos, setTodos] = useState<Array<{text:string;status:"pending"|"in_progress"|"completed"}>>([]);
  const runtime = useRef<KiloBrowserRuntime | null>(null);
  const abort = useRef<AbortController | null>(null);
  const permissionResolver = useRef<((ok:boolean)=>void)|null>(null);
  const questionResolver = useRef<{ resolve: (answers: string[][]) => void; reject: (error: Error) => void } | null>(null);
  const latestFiles = useRef(files);
  const currentProjectId = useRef(projectId);
  currentProjectId.current = projectId;
  const saveQueue = useRef(Promise.resolve());
  const onApplyChangesRef = useRef(onApplyChanges);
  useEffect(() => { latestFiles.current = files; }, [files]);
  useEffect(() => { onApplyChangesRef.current = onApplyChanges; }, [onApplyChanges]);

  useEffect(() => {
    let stop: (()=>void)|undefined; let disposed=false;
    void watchBrowserProject((path, contents) => {
      if (disposed || currentProjectId.current !== projectId) return;
      const next = {...latestFiles.current};
      if (contents === null) delete next[path]; else next[path] = contents;
      latestFiles.current = next;
      saveQueue.current = saveQueue.current.catch(()=>undefined).then(()=>currentProjectId.current === projectId ? onApplyChangesRef.current(next) : undefined)
        .catch((error)=>console.warn("[DevStudio] Browser agent file sync failed:",error));
    }).then((unsubscribe)=>{ if(disposed) unsubscribe(); else stop=unsubscribe; })
      .catch((error)=>console.warn("[DevStudio] Browser project watcher unavailable:",error));
    return ()=>{ disposed=true; stop?.(); abort.current?.abort(); permissionResolver.current?.(false); questionResolver.current?.reject(new Error("Question dismissed.")); };
  }, [projectId]);

  const connect = async () => {
    if ((!apiKey.trim() && provider !== "kilo") || !model.trim()) { toast.error(provider === "kilo" ? "Choose a Kilo Gateway model. An API key is optional for free models." : "Enter your API key and model ID."); return; }
    const config: KiloBrowserModel = { provider, model: model.trim(), apiKey: apiKey.trim(), baseUrl: baseUrl.trim() || defaultProviderBaseUrl(provider) };
    const instance = KiloBrowserAPI.runtime.create({
      projectId, model: config, mode, maxSteps: 30,
      onEvent: (event) => {
        if (event.type === "status") setActivity(event.status === "thinking" ? "Kilo is thinking…" : event.status === "running-tool" ? "Using project tools…" : event.status === "complete" ? "Completed" : "Stopped");
        if (event.type === "text") setStreamingText((current) => current + event.text);
        if (event.type === "tool-output") setToolOutput((current) => (current + event.text).slice(-30_000));
        if (event.type === "tool-start") setToolOutput("");
        if (event.type === "tool-start") setActivity("Running " + event.tool + "…");
        if (event.type === "tool-result" && event.result.isError) setActivity(event.result.name + " needs attention");
        if (event.type === "error") setActivity("Request failed");
        setMessages(instance.getHistory());
      },
      requestPermission: (next) => new Promise<boolean>((resolve) => { permissionResolver.current=resolve; setPermission(next); }),
      requestQuestions: (questions) => new Promise<string[][]>((resolve, reject) => {
        questionResolver.current = { resolve, reject };
        setPendingQuestions(questions);
        setQuestionAnswers(questions.map((question) => question.default && question.options.some((option) => option.label === question.default) ? [question.default] : []));
        setQuestionCustomAnswers(questions.map(() => ""));
      }),
      onTodos: setTodos,
    });
    try {
      const restored = await instance.restore();
      runtime.current = instance; setMessages(restored); setSessions(await instance.listSessions()); setMode(instance.getMode()); setConnected(true); setSettingsOpen(false);
      toast.success("DevStudio browser agent session ready. The selected model is checked when you send a message.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not start Kilo."); }
  };

  useEffect(() => {
    let cancelled = false;
    setLoadingModels(true);
    KiloBrowserAPI.models.list("kilo", "", defaultProviderBaseUrl("kilo"))
      .then((found) => {
        if (!cancelled) {
          setModels(found);
        }
      })
      .catch((error) => {
        if (!cancelled) toast.error(error instanceof Error ? error.message : "Could not load the live Kilo model catalogue.");
      })
      .finally(() => { if (!cancelled) setLoadingModels(false); });
    return () => { cancelled = true; };
  }, []);

  const loadModels = async () => {
    if (!apiKey.trim() && provider !== "kilo") { toast.error("Enter your API key first."); return; }
    setLoadingModels(true);
    try { const found=await KiloBrowserAPI.models.list(provider,apiKey.trim(),baseUrl.trim()); setModels(found); }
    catch(error) { toast.error(error instanceof Error ? error.message : "Could not load models; enter a model ID manually."); }
    finally { setLoadingModels(false); }
  };

  const send = async () => {
    const value=prompt.trim(); if(!value || !runtime.current || working) return;
    setPrompt(""); setStreamingText(""); setToolOutput(""); setWorking(true); const controller=new AbortController(); abort.current=controller;
    try { await runtime.current.send(value,controller.signal); setMessages(runtime.current.getHistory()); setActivity("Completed"); }
    catch(error) { setMessages(runtime.current.getHistory()); if(controller.signal.aborted) setActivity("Stopped"); else toast.error(error instanceof Error ? error.message : "Kilo failed."); }
    finally { setWorking(false); abort.current=null; setStreamingText(""); }
  };
  const startNewSession=async()=>{ if(!runtime.current) return; await runtime.current.newSession(); setMessages([]); setSessions(await runtime.current.listSessions()); setRenamingSession(false); setConfirmDeleteSession(false); };
  const openSnapshots=async()=>{ if(!runtime.current) return; setSnapshots(await runtime.current.listSnapshots()); setSnapshotsOpen(true); };
  const restoreSnapshot=async(id:string)=>{ if(!runtime.current) return; try { await runtime.current.restoreSnapshot(id); setSnapshots(await runtime.current.listSnapshots()); setSnapshotsOpen(false); toast.success("Workspace restored from checkpoint."); } catch(error) { toast.error(error instanceof Error ? error.message : "Could not restore workspace."); } };
  const renameCurrentSession=async()=>{const id=runtime.current?.getSessionId();if(!id||!renameValue.trim())return;await KiloBrowserAPI.sessions.rename(projectId,id,renameValue);setSessions(await runtime.current!.listSessions());setRenamingSession(false);};
  const deleteCurrentSession=async()=>{const id=runtime.current?.getSessionId();if(!id)return;await KiloBrowserAPI.sessions.delete(projectId,id);await runtime.current?.newSession();setMessages([]);setSessions(await runtime.current!.listSessions());setConfirmDeleteSession(false);setRenamingSession(false);};
  const switchSession=async(id:string)=>{ if(!runtime.current) return; setMessages(await runtime.current.switchSession(id)); setMode(runtime.current.getMode()); setRenameValue(sessions.find(session=>session.id===id)?.title??""); setRenamingSession(false); setConfirmDeleteSession(false); };
  const changeMode=(next:KiloBrowserMode)=>{setMode(next);if(runtime.current)void runtime.current.setMode(next);};
  const decidePermission=(ok:boolean)=>{ permissionResolver.current?.(ok); permissionResolver.current=null; setPermission(null); };
  const submitQuestions=()=>{ const answers=pendingQuestions.map((question,index)=>{const selected=questionAnswers[index]??[];const custom=questionCustomAnswers[index]?.trim();return question.multiple?[...selected,...(custom?[custom]:[])]:custom?[custom]:selected.slice(0,1);}); questionResolver.current?.resolve(answers); questionResolver.current=null; setPendingQuestions([]); };
  const dismissQuestions=()=>{ questionResolver.current?.reject(new Error("The user dismissed the question.")); questionResolver.current=null; setPendingQuestions([]); };
  const stopAgent=()=>{ abort.current?.abort(); decidePermission(false); dismissQuestions(); };
  const disconnect=()=>{ stopAgent(); setApiKey(""); runtime.current=null; setConnected(false); setMessages([]); setSessions([]); setSettingsOpen(true); setActivity("Disconnected"); };

  return <div className="flex min-h-0 flex-1 flex-col bg-[#0B0F17] text-[#E8EEF8]">
    <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E293B] px-4">
      <div className="flex items-center gap-2.5"><div className="grid h-8 w-8 place-items-center rounded-xl border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]"><Sparkles size={16}/></div><div><p className="text-[13px] font-semibold text-white">Kilo Agent</p><p className="text-[10px] text-[#8292A9]">{connected ? activity : "Browser-native coding runtime"}</p></div></div>
      <div className="flex gap-2"><span className="hidden items-center gap-1 text-[9px] text-emerald-300 sm:inline-flex"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400"/>{connected?"Browser runtime":"Local runtime"}</span><button onClick={()=>setSettingsOpen(v=>!v)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#26364D] bg-[#111827] px-2.5 text-[10px] text-[#AEBBD0]"><PlugZap size={13}/> Provider</button><button onClick={onOpenTerminal} className="grid h-8 w-8 place-items-center rounded-lg border border-[#26364D] bg-[#111827] text-[#AEBBD0]"><TerminalSquare size={13}/></button></div>
    </div>
    {settingsOpen && <div className="shrink-0 border-b border-[#26364D] bg-[#101827] px-4 py-3"><div className="mx-auto grid max-w-[680px] gap-2 sm:grid-cols-2">
      <label className="grid gap-1 text-[10px] text-[#91A3BA]">Agent mode<select value={mode} onChange={e=>changeMode(e.target.value as KiloBrowserMode)} className="h-9 rounded-lg border border-[#2A3A50] bg-[#0B111B] px-3 text-[11px] text-white"><option value="code">Code · Build and edit</option><option value="architect">Architect · Plan only</option><option value="ask">Ask · Explain only</option><option value="debug">Debug · Find and fix issues</option><option value="orchestrator">Orchestrator · Delegate tasks</option></select></label>
      <label className="grid gap-1 text-[10px] text-[#91A3BA]">Provider<select value={provider} onChange={e=>{const p=e.target.value as KiloBrowserProvider;setProvider(p);setBaseUrl(defaultProviderBaseUrl(p));setModels([]);setModel("");}} className="h-9 rounded-lg border border-[#2A3A50] bg-[#0B111B] px-3 text-[11px] text-white">{PROVIDERS.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      <label className="grid gap-1 text-[10px] text-[#91A3BA]">Choose a model<div className="flex gap-1">{models.length ? <select value={model} onChange={e=>setModel(e.target.value)} className="h-9 min-w-0 flex-1 rounded-lg border border-[#2A3A50] bg-[#0B111B] px-3 text-[11px] text-white"><option value="">Choose a model…</option>{models.map(m=><option key={m.id} value={m.id}>{m.name !== m.id ? `${m.name} · ` : ""}{m.id}{m.isFree ? " · FREE" : ""}</option>)}</select> : <input value={model} onChange={e=>setModel(e.target.value)} placeholder={provider === "kilo" ? "Choose a Kilo model or enter its ID" : "Enter a model ID"} className="h-9 min-w-0 flex-1 rounded-lg border border-[#2A3A50] bg-[#0B111B] px-3 text-[11px] text-white"/>}<button onClick={()=>void loadModels()} disabled={loadingModels} className="grid h-9 w-9 place-items-center rounded-lg border border-[#2A3A50] bg-[#0B111B] text-[#AFC0D6]">{loadingModels?<LoaderCircle size={13} className="animate-spin"/>:<RefreshCw size={13}/>}</button></div>{selectedCatalogModel && <p className="text-[10px] leading-4 text-[#72869F]">{selectedCatalogModel.contextLength ? `${selectedCatalogModel.contextLength.toLocaleString()} token context` : "Context window not listed"}{selectedCatalogModel.isFree ? " · Free" : selectedCatalogModel.inputPricePerMillion !== undefined || selectedCatalogModel.outputPricePerMillion !== undefined ? ` · ${(selectedCatalogModel.inputPricePerMillion ?? 0).toFixed(2)} / 1M input · ${(selectedCatalogModel.outputPricePerMillion ?? 0).toFixed(2)} / 1M output` : " · Pricing not listed"}{selectedCatalogModel.mayTrainOnYourPrompts === true ? " · Provider may train on prompts" : selectedCatalogModel.mayTrainOnYourPrompts === false ? " · Provider says prompts are not used for training" : ""}</p>}</label>
      <label className="grid gap-1 text-[10px] text-[#91A3BA] sm:col-span-2">{provider === "kilo" ? "Kilo Gateway API key (optional for free models)" : "Provider API key"}<input type="password" autoComplete="off" value={apiKey} onChange={e=>setApiKey(e.target.value)} placeholder={provider === "kilo" ? "Optional for free models; never saved" : "Used in this tab only; never saved to IndexedDB"} className="h-9 rounded-lg border border-[#2A3A50] bg-[#0B111B] px-3 text-[11px] text-white"/></label>
      {provider==="custom" && <label className="grid gap-1 text-[10px] text-[#91A3BA] sm:col-span-2">API base URL<input value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder="https://provider.example/v1" className="h-9 rounded-lg border border-[#2A3A50] bg-[#0B111B] px-3 text-[11px] text-white"/></label>}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2"><p className="flex items-center gap-1 text-[9px] text-[#8292A9]"><ShieldCheck size={12} className="text-emerald-400"/> API key remains in tab memory. Provider CORS must allow browser requests.</p><div className="flex gap-2">{connected&&<button onClick={disconnect} className="h-8 rounded-lg border border-[#3A4B62] px-3 text-[10px] text-[#AFC0D6]">Disconnect</button>}<button onClick={()=>void connect()} className="h-8 rounded-lg bg-[#2563EB] px-3 text-[10px] font-semibold text-white">{connected?"Reconnect":"Connect Kilo"}</button></div></div>
    </div></div>}
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-5"><div className="mx-auto flex w-full max-w-[680px] flex-col gap-4">
      {connected && <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2"><select aria-label="Kilo session" value={runtime.current?.getSessionId() ?? ""} onChange={e=>void switchSession(e.target.value)} className="h-8 min-w-0 flex-1 rounded-lg border border-[#26364D] bg-[#101722] px-2 text-[10px] text-[#C8D5E5]">{sessions.map(session=><option key={session.id} value={session.id}>{session.title}</option>)}</select><div className="flex shrink-0 gap-1.5"><button onClick={()=>{setRenameValue(sessions.find(session=>session.id===runtime.current?.getSessionId())?.title??"");setRenamingSession(value=>!value);setConfirmDeleteSession(false);}} className="h-8 rounded-lg border border-[#26364D] px-2 text-[10px] text-[#AFC0D6]">Rename</button><button onClick={()=>{setConfirmDeleteSession(true);setRenamingSession(false);}} className="h-8 rounded-lg border border-[#5B3541] px-2 text-[10px] text-rose-200">Delete</button><button onClick={()=>void startNewSession()} className="h-8 rounded-lg border border-[#26364D] px-2 text-[10px] text-[#AFC0D6]">New</button></div></div>
        {renamingSession&&<div className="flex gap-2"><input value={renameValue} onChange={event=>setRenameValue(event.target.value)} className="h-8 min-w-0 flex-1 rounded-lg border border-[#26364D] bg-[#101722] px-2 text-[10px] text-white"/><button onClick={()=>void renameCurrentSession()} className="h-8 rounded-lg bg-[#2563EB] px-3 text-[10px] text-white">Save name</button><button onClick={()=>setRenamingSession(false)} className="h-8 rounded-lg border border-[#26364D] px-2 text-[10px] text-[#AFC0D6]">Cancel</button></div>}
        {confirmDeleteSession&&<div className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-950/20 px-3 py-2"><span className="text-[10px] text-rose-200">Delete this session and its local transcript?</span><div className="flex gap-2"><button onClick={()=>setConfirmDeleteSession(false)} className="h-7 rounded-lg border border-[#4A3B45] px-2 text-[10px] text-[#C9B6C0]">Cancel</button><button onClick={()=>void deleteCurrentSession()} className="h-7 rounded-lg bg-rose-600 px-2 text-[10px] font-semibold text-white">Delete</button></div></div>}
        <div className="flex justify-end"><button onClick={()=>void openSnapshots()} className="h-7 rounded-lg border border-[#26364D] px-2.5 text-[10px] text-[#AFC0D6]">Workspace history · {snapshots.length}</button></div>
        {snapshotsOpen&&<div className="rounded-xl border border-[#26364D] bg-[#0D1521] p-3">
          <div className="mb-2 flex items-center justify-between"><span className="text-[10px] font-semibold text-[#C8D5E5]">Workspace checkpoints</span><button onClick={()=>setSnapshotsOpen(false)} className="text-[10px] text-[#8EA5C1]">Close</button></div>
          {snapshots.length===0?<p className="py-2 text-[10px] text-[#8192A9]">No checkpoints yet. Kilo creates one before approved file changes and commands.</p>:snapshots.map(snapshot=><div key={snapshot.id} className="flex items-center justify-between gap-2 border-t border-white/[0.05] py-2"><div className="min-w-0"><p className="truncate text-[10px] text-[#C8D5E5]">{snapshot.label}</p><p className="text-[9px] text-[#8192A9]">{snapshot.fileCount} files · {new Date(snapshot.createdAt).toLocaleString()}</p></div><button onClick={()=>void restoreSnapshot(snapshot.id)} className="h-7 shrink-0 rounded-lg border border-[#365B85] px-2 text-[10px] text-[#A9CEFF]">Restore</button></div>)}
        </div>}
      </div>}
      {!connected&&<div className="rounded-2xl border border-[#26364D] bg-[#101722] p-4"><div className="mb-2 flex items-center gap-2 text-[#93C5FD]"><Sparkles size={16}/><span className="text-[12px] font-semibold text-white">Connect Kilo to start building</span></div><p className="text-[11px] leading-6 text-[#98A8BE]">The browser agent uses WebContainer project files and commands, with IndexedDB session recovery. Your provider key stays in tab memory. No remote coding sandbox is used.</p></div>}
      {messages.filter(m=>m.role!=="system").map(message=><div key={message.id} className={message.role==="user"?"flex justify-end":"flex justify-start"}><div className={message.role==="user"?"max-w-[90%] rounded-2xl rounded-br-md border border-[#315B91]/45 bg-[#14263D] px-4 py-3.5":message.role==="tool"?"w-full rounded-xl border border-[#26364D] bg-[#0D1521] px-3 py-2.5":"w-full rounded-2xl rounded-bl-md border border-[#202E41] bg-[#101722] px-4 py-3.5"}><div className="mb-2 flex items-center gap-2">{message.role==="assistant"?<Sparkles size={12} className="text-[#75AFFF]"/>:message.role==="tool"?<Wrench size={11} className="text-[#8EA5C1]"/>:<span className="h-1.5 w-1.5 rounded-full bg-[#60A5FA]"/>}<span className="text-[10px] font-semibold text-[#AFC0D6]">{message.role==="assistant"?"Kilo":message.role==="tool"?message.toolName:"You"}</span></div>{message.toolCalls && message.toolCalls.length > 0 && <div className="mb-2 flex flex-wrap gap-1">{message.toolCalls.map(call=><span key={call.id} className="rounded-md border border-[#35506F] bg-[#16263A] px-2 py-1 text-[9px] text-[#9FC4F3]">{call.name}</span>)}</div>}<p className="whitespace-pre-wrap break-words text-[11px] leading-[1.75] text-[#D6E0ED]">{message.content}</p></div></div>)}
      {working && toolOutput && <div className="w-full rounded-xl border border-[#26364D] bg-[#090F18] p-3"><div className="mb-2 flex items-center gap-2 text-[10px] font-semibold text-[#9CB1CC]"><TerminalSquare size={12}/> Browser command output</div><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-5 text-[#B7C6D9]">{toolOutput}</pre></div>}
      {working && streamingText && <div className="flex justify-start"><div className="w-full rounded-2xl border border-[#202E41] bg-[#101722] px-4 py-3.5"><div className="mb-2 flex items-center gap-2"><Sparkles size={12} className="text-[#75AFFF]"/><span className="text-[10px] font-semibold text-[#AFC0D6]">Kilo is responding</span></div><p className="whitespace-pre-wrap break-words text-[11px] leading-[1.75] text-[#D6E0ED]">{streamingText}</p></div></div>}
      {todos.length>0&&<div className="rounded-xl border border-[#26364D] bg-[#101722] p-3"><p className="mb-2 text-[10px] font-semibold text-[#AFC0D6]">Task progress</p>{todos.map((todo,i)=><div key={i} className="flex items-center gap-2 py-1 text-[10px] text-[#AFC0D6]">{todo.status==="completed"?<Check size={11} className="text-emerald-400"/>:<span className="h-2 w-2 rounded-full border border-[#71839B]"/>}{todo.text}</div>)}</div>}
      {working&&<div className="flex items-center gap-2 rounded-xl border border-[#202E41] bg-[#101722] px-4 py-3 text-[11px] text-[#AFC0D6]"><LoaderCircle size={14} className="animate-spin text-[#75AFFF]"/>{activity}</div>}
    </div></div>
    {permission&&<div className="shrink-0 border-t border-amber-500/30 bg-[#211B12] px-4 py-3"><div className="mx-auto max-w-[680px]"><p className="text-[11px] font-semibold text-amber-200">Kilo needs your approval</p><p className="mt-1 text-[10px] text-[#D7C6A7]">{permission.description}</p><div className="mt-2 flex justify-end gap-2"><button onClick={()=>decidePermission(false)} className="h-8 rounded-lg border border-[#6B5638] px-3 text-[10px] text-[#D7C6A7]">Decline</button><button onClick={()=>decidePermission(true)} className="h-8 rounded-lg bg-amber-500 px-3 text-[10px] font-semibold text-black">Approve action</button></div></div></div>}
    <div className="shrink-0 border-t border-[#1E293B] bg-[#0D1420] px-3 pb-3 pt-3 sm:px-4"><div className="mx-auto w-full max-w-[680px] overflow-hidden rounded-2xl border border-[#2B3B52] bg-[#111B29]"><textarea value={prompt} onChange={e=>setPrompt(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();void send();}}} placeholder={connected?"Describe what you want Kilo to build…":"Connect a provider to start…"} rows={3} disabled={!connected||working} className="max-h-36 min-h-[76px] w-full resize-y bg-transparent px-4 py-3 text-[13px] leading-6 text-white outline-none placeholder:text-[#73849B] disabled:opacity-50"/><div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] px-3 py-2"><span className="text-[9px] text-[#8192A9]">{framework} · Browser workspace · IndexedDB sessions</span><div className="flex gap-2">{working&&<button onClick={stopAgent} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#4A3340] px-3 text-[10px] text-rose-200"><CircleStop size={13}/>Stop</button>}<button onClick={()=>void send()} disabled={!connected||!prompt.trim()||working} className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#3B82F6] px-4 text-[11px] font-semibold text-white disabled:opacity-40"><ArrowUp size={14}/>Send</button></div></div></div><p className="mx-auto mt-2 max-w-[680px] text-center text-[9px] text-[#65768D]">Browser-native Kilo adaptation · API key not persisted · Runs in this tab</p></div>
  </div>;
}
