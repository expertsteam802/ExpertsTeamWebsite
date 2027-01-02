/**
 * Adapted from StackBlitz Bolt.new's app/components/workbench/Preview.tsx.
 * Copyright (c) StackBlitz, Inc. (2024). MIT License.
 * Preview controls are connected to ExpertsTeam's browser WebContainer.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, Globe, Monitor, RefreshCw, Tablet, Smartphone, MousePointer2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BrowserPreviewDiagnostic } from "@/lib/preview-diagnostics";

type PreviewPort = { port: number; url: string; ready: boolean };
type Viewport = "desktop" | "tablet" | "mobile";
type Props = {
  previewUrl: string; previewHtml?: string; previewPorts: PreviewPort[]; selectedPreviewPort: number | null;
  runtimeOutput: string; previewDiagnostics: BrowserPreviewDiagnostic[]; onClearPreviewDiagnostics: () => void; canSendToAgent: boolean; onSendToAgent: (diagnostic: BrowserPreviewDiagnostic) => void; busy: boolean; canRun: boolean; booting: boolean;
  onStart: () => void; onSelectPort: (port: number) => void;
  onElementSelected: (details: string) => void;
  onStaticError: (message: string, stack: string) => void;
  building: boolean;
  visualEdit: boolean;
  onToggleVisualEdit: (enabled: boolean) => void;
};
export function BoltPreviewPanel({ building, previewUrl, previewHtml = "", previewPorts, selectedPreviewPort, runtimeOutput, previewDiagnostics, onClearPreviewDiagnostics, canSendToAgent, onSendToAgent, busy, canRun, booting, visualEdit, onToggleVisualEdit, onStart, onSelectPort, onElementSelected, onStaticError }: Props) {
  const [address,setAddress]=useState(previewUrl);
  const [frameUrl,setFrameUrl]=useState(previewUrl);
  const [reloadKey,setReloadKey]=useState(0);
  const [viewport,setViewport]=useState<Viewport>("desktop");
  const [frameLoaded,setFrameLoaded]=useState(false);
  const [showProblems,setShowProblems]=useState(false);

  const frameRef=useRef<HTMLIFrameElement>(null);
  const baseUrl=useMemo(()=>{try{return new URL(previewUrl).origin;}catch{return "";}},[previewUrl]);
  const frameSandbox = useMemo(() => {
    if (previewHtml) {
      return "allow-scripts allow-forms allow-popups allow-downloads";
    }
    try {
      const previewOrigin = new URL(frameUrl).origin;
      const appOrigin = typeof window === "undefined" ? "" : window.location.origin;
      const originPermission = previewOrigin && previewOrigin !== appOrigin ? " allow-same-origin" : "";
      return "allow-scripts" + originPermission + " allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";
    } catch {
      return "allow-scripts allow-forms allow-popups allow-downloads";
    }
  }, [frameUrl, previewHtml]);
  useEffect(()=>{setAddress(previewHtml ? "index.html" : previewUrl);setFrameUrl(previewUrl);setFrameLoaded(false);},[previewUrl,previewHtml]);
  useEffect(()=>{
    frameRef.current?.contentWindow?.postMessage({type:"experts:visual-edit",enabled:visualEdit},"*");
  },[visualEdit,frameUrl]);
  useEffect(()=>{
    const receive=(event:MessageEvent)=>{
      // A window reference alone is not enough: the iframe can navigate to a
      // third-party origin while retaining the same WindowProxy. Accept visual
      // edit messages only from the current preview origin (or the opaque
      // sandbox origin used by srcDoc previews).
      if(event.source!==frameRef.current?.contentWindow||event.data?.type!=="experts:element-selected")return;
      let expectedOrigin="";
      try { expectedOrigin = previewHtml ? "null" : new URL(frameUrl).origin; } catch { return; }
      if(event.origin!==expectedOrigin)return;
      const detail=String(event.data.detail??"").slice(0,3000);
      if(!detail.trim())return;
      onElementSelected(detail);
      onToggleVisualEdit(false);
    };
    window.addEventListener("message",receive);
    return ()=>window.removeEventListener("message",receive);
  },[frameUrl,previewHtml,onElementSelected,onToggleVisualEdit]);
  // A static preview has no dev server that reports its errors, so the page does it.
  useEffect(()=>{
    if(!previewHtml)return;
    const receive=(event:MessageEvent)=>{
      if(event.source!==frameRef.current?.contentWindow||event.origin!=="null"||event.data?.type!=="experts:preview-error")return;
      const message=String(event.data.message??"").slice(0,1800);
      if(message.trim())onStaticError(message,String(event.data.stack??"").slice(0,5000));
    };
    window.addEventListener("message",receive);
    return ()=>window.removeEventListener("message",receive);
  },[previewHtml,onStaticError]);
  const navigate=()=>{
    if(!baseUrl||!address.startsWith(baseUrl))return;
    const next=address.slice(baseUrl.length);
    if(next&& !["/","?","#"].includes(next.charAt(0)))return;
    setFrameLoaded(false);
    setFrameUrl(address);
  };
  const widths:Record<Viewport,string>={desktop:"w-full",tablet:"w-[768px] max-w-full",mobile:"w-[390px] max-w-full"};
  return <section className="flex h-full min-h-0 min-w-0 w-full max-w-full flex-1 flex-col overflow-hidden bg-[#070B14]">
    <div className="flex min-h-11 min-w-0 shrink-0 flex-nowrap items-center gap-1.5 overflow-hidden border-b border-[#1E293B] bg-[#0D1322] px-2 py-1.5">
      <button type="button" aria-label="Reload preview" onClick={()=>{setFrameLoaded(false);setReloadKey(v=>v+1);}} disabled={!frameUrl&&!previewHtml} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[#CBD5E1] hover:bg-white/[0.07] disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]/70"><RefreshCw size={14}/></button>
      <div className="flex h-8 min-w-0 flex-1 basis-0 items-center gap-2 overflow-hidden rounded-md border border-[#1E293B] bg-[#070B14] px-2.5 text-xs focus-within:border-[#3B82F6]">
        <Globe size={13} className="shrink-0 text-[#94A3B8]"/>
        <input aria-label="Preview URL" value={address} disabled={Boolean(previewHtml)} onChange={e=>setAddress(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")navigate();}} placeholder="Preview URL" className="block min-w-0 w-full flex-1 truncate border-0 bg-transparent p-0 text-[#E2E8F0] outline-none ring-0 focus:outline-none focus:ring-0 placeholder:text-[#94A3B8]"/>
      </div>
      {previewPorts.filter(p=>p.ready).length>1&&<select aria-label="Preview port" value={selectedPreviewPort??""} onChange={e=>onSelectPort(Number(e.target.value))} className="h-8 max-w-24 rounded-md border border-[#1E293B] bg-[#070B14] px-2 text-[11px] text-[#CBD5E1]">{previewPorts.filter(p=>p.ready).map(p=><option key={p.port} value={p.port}>Port {p.port}</option>)}</select>}
      <div role="group" aria-label="Preview size" className="hidden items-center gap-0.5 rounded-md border border-[#1E293B] bg-[#070B14] p-0.5 sm:flex">
        {([{id:"desktop" as const,icon:Monitor,label:"Desktop"},{id:"tablet" as const,icon:Tablet,label:"Tablet"},{id:"mobile" as const,icon:Smartphone,label:"Mobile"}]).map(item=>{const Icon=item.icon;return <button key={item.id} type="button" title={item.label} aria-label={item.label} aria-pressed={viewport===item.id} onClick={()=>setViewport(item.id)} className={`flex h-7 items-center gap-1 rounded px-2 text-[11px] ${viewport===item.id?"bg-[#2563EB]/25 text-[#93C5FD]":"text-[#94A3B8] hover:text-white"}`}><Icon size={13}/></button>;})}
      </div>
      <button type="button" title="Select an element in the preview" aria-pressed={visualEdit} onClick={()=>onToggleVisualEdit(!visualEdit)} disabled={!frameUrl&&!previewHtml} className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium ${visualEdit?"border-[#2563EB]/60 bg-[#2563EB]/20 text-[#93C5FD]":"border-[#1E293B] text-[#CBD5E1] hover:bg-white/[0.06]"}`}><MousePointer2 size={13}/><span className="max-xl:sr-only">Select element</span> <span className={`h-2 w-2 rounded-full ${visualEdit?"bg-[#10B981]":"bg-[#64748B]"}`}/></button>
      <button type="button" aria-expanded={showProblems} onClick={()=>setShowProblems(value=>!value)} className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium ${previewDiagnostics.length?"border-rose-500/40 bg-rose-500/10 text-rose-200":"border-[#1E293B] text-[#CBD5E1] hover:bg-white/[0.06]"}`}><span>Problems</span><span className="rounded bg-black/20 px-1.5 py-0.5 tabular-nums">{previewDiagnostics.length}</span></button>
      {(previewUrl||previewHtml)&&<span aria-live="polite" className={`ml-1 hidden items-center gap-1.5 text-[11px] sm:inline-flex ${frameLoaded?"text-[#6EE7B7]":"text-[#94A3B8]"}`}><span className={`h-1.5 w-1.5 rounded-full ${frameLoaded?"bg-[#10B981]":"bg-[#64748B]"}`}/>{frameLoaded?"Live":"Loading"}</span>}
      {previewUrl&&!previewHtml&&<a href={frameUrl||previewUrl} target="_blank" rel="noreferrer" title="Open preview in new tab" className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[#CBD5E1] hover:bg-white/[0.07]"><ExternalLink size={14}/></a>}
    </div>
    <div className="flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden bg-[#070B14]">
      <div className="flex min-h-0 min-w-0 w-full flex-1 justify-center overflow-auto bg-[#070B14] p-0">
      {(frameUrl||previewHtml)?<div className={`relative h-full min-h-[320px] min-w-0 max-w-full shrink-0 bg-white shadow-2xl transition-[width] duration-200 ${widths[viewport]}`}>
        <iframe ref={frameRef} key={(previewHtml ? "static" : frameUrl)+":"+reloadKey} title="Project preview" src={previewHtml ? undefined : frameUrl} srcDoc={previewHtml || undefined} onLoad={()=>{setFrameLoaded(true);frameRef.current?.contentWindow?.postMessage({type:"experts:visual-edit",enabled:visualEdit},"*");}} className="absolute inset-0 h-full min-h-[320px] w-full border-0 bg-white" sandbox={frameSandbox} allow="clipboard-read; clipboard-write; fullscreen"/>
        {visualEdit&&<div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-[#2563EB]/50 bg-[#0D1322]/95 px-3 py-2 text-[11px] text-[#BFDBFE] shadow-lg">Click an element in your app</div>}
      </div>:<div className="grid h-full min-h-0 w-full place-items-center overflow-auto p-4 text-center sm:p-8">
        <div className="max-w-[360px]">
          <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl border border-[#1E293B] bg-[#0D1322]">{booting||busy||building?<span className="h-6 w-6 animate-spin rounded-full border-2 border-[#2563EB]/25 border-t-[#3B82F6]"/>:<Globe size={21} className="text-[#94A3B8]"/>}</div>
          <h2 className="text-sm font-medium text-[#E2E8F0]">{booting||busy?"Starting your app":building?"Your app is being built":"Preview your app"}</h2>
          <p className="mt-2 text-xs leading-5 text-[#94A3B8]">{booting||busy?"Getting everything your app needs. The first start takes longest.":building?"It appears here by itself when it is ready.":"Start it to see it here. It updates by itself when something changes."}</p>
          {runtimeOutput&&<pre className="mt-4 max-h-36 overflow-auto whitespace-pre-wrap rounded-lg border border-[#1E293B] bg-[#0D1322] p-3 text-left text-[11px] leading-4 text-[#CBD5E1]">{runtimeOutput}</pre>}
          {!booting&&!busy&&!building&&<Button type="button" onClick={onStart} disabled={!canRun} className="mt-5 h-8 gap-2 rounded-lg bg-[#2563EB] px-4 text-xs text-white hover:bg-[#3B82F6]">Show my app</Button>}
        </div>
      </div>}
      {showProblems&&<section aria-label="Preview problems" className="max-h-52 shrink-0 overflow-y-auto border-t border-[#1E293B] bg-[#090F1B]">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[#1E293B] bg-[#0D1322] px-3 py-2">
          <div className="text-[11px] font-semibold text-[#E2E8F0]">Problems in the preview</div>
          <div className="flex items-center gap-3">
            <button type="button" disabled={!previewDiagnostics.length} onClick={onClearPreviewDiagnostics} className="text-[11px] text-[#94A3B8] underline disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]/70">Clear</button>
            <button type="button" onClick={()=>setShowProblems(false)} className="text-[11px] text-[#94A3B8] underline">Hide</button>
          </div>
        </div>
        {previewDiagnostics.length===0?<p className="px-3 py-4 text-[11px] text-[#94A3B8]">No errors so far.</p>:<div className="space-y-2 p-3">
          {previewDiagnostics.slice().reverse().map((item)=><article key={item.id} className="rounded-md border border-rose-500/20 bg-rose-500/[0.04] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[11px] font-semibold text-rose-200">{item.kind==="console-error"?"Console error":item.kind==="unhandled-rejection"?"Unhandled promise rejection":"Uncaught exception"}</span><span className="font-mono text-[11px] text-[#94A3B8]">{item.pathname}{item.port ? " · port " + item.port : ""}</span></div>
            <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-4 text-[#E2E8F0]">{item.message}</p>
            {item.stack&&<details className="mt-1"><summary className="cursor-pointer text-[11px] text-[#93C5FD]">Stack trace</summary><pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-4 text-[#94A3B8]">{item.stack}</pre></details>}
            <div className="mt-2 flex justify-end"><button type="button" hidden={!canSendToAgent} onClick={()=>onSendToAgent(item)} className="rounded-md border border-[#2563EB]/40 bg-[#2563EB]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#93C5FD] hover:bg-[#2563EB]/20 disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]/70">Send to the agent</button></div>
          </article>)}
        </div>}
      </section>}
    </div>
    </div>
  </section>;
}
