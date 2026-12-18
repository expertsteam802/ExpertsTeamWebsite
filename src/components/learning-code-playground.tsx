import { useEffect, useMemo, useRef, useState } from "react";
import { Code2, Eye, Play, SquareTerminal, X } from "lucide-react";
import CodeMirror from "@uiw/react-codemirror";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { getBrowserRuntime, openIndependentBrowserTerminal } from "@/lib/browser-webcontainer";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const STARTER_HTML = `<main class="card">
  <h1>Hello, learner!</h1>
  <p>Change the code and preview your result.</p>
  <button id="try">Try it</button>
  <p id="result"></p>
</main>`;
const STARTER_CSS = `body {
  margin: 0;
  padding: 2rem;
  font-family: system-ui, sans-serif;
  background: #f1f5f9;
  color: #0f172a;
}
.card {
  max-width: 520px;
  margin: auto;
  padding: 2rem;
  border-radius: 1rem;
  background: white;
  box-shadow: 0 12px 40px #0f172a18;
}
button {
  padding: .7rem 1rem;
  border: 0;
  border-radius: .6rem;
  background: #2563eb;
  color: white;
  cursor: pointer;
}`;
const STARTER_JS = `document.querySelector("#try").addEventListener("click", () => {
  document.querySelector("#result").textContent = "Great work — your JavaScript runs!";
});`;

export function LearningCodePlayground({
  floating = true,
  workspaceId = "default",
  initialHtml = STARTER_HTML,
  initialCss = STARTER_CSS,
  initialJs = STARTER_JS,
}: {
  floating?: boolean;
  workspaceId?: string;
  initialHtml?: string;
  initialCss?: string;
  initialJs?: string;
}) {
  const [open, setOpen] = useState(false);
  const [htmlCode, setHtmlCode] = useState(initialHtml);
  const [cssCode, setCssCode] = useState(initialCss);
  const [jsCode, setJsCode] = useState(initialJs);
  const [consoleOutput, setConsoleOutput] = useState<string[]>([]);
  const [draftsLoadedFor, setDraftsLoadedFor] = useState<string | null>(null);
  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const [activeTab, setActiveTab] = useState<"html" | "css" | "js">("html");
  const [previewVersion, setPreviewVersion] = useState(0);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalStatus, setTerminalStatus] = useState("Terminal is stopped");
  const terminalHostRef = useRef<HTMLDivElement>(null);
  const terminalSessionRef = useRef<{ kill: () => void; dispose: () => void } | null>(null);
  const terminalDirectoryRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("experts-learning-draft:" + workspaceId);
      if (saved) {
        const draft = JSON.parse(saved) as { html?: unknown; css?: unknown; js?: unknown };
        if (typeof draft.html === "string") setHtmlCode(draft.html);
        if (typeof draft.css === "string") setCssCode(draft.css);
        if (typeof draft.js === "string") setJsCode(draft.js);
      }
    } catch (error) {
      console.warn("[Learning workspace] Could not restore this browser's saved draft:", error);
    }
    setDraftsLoadedFor(workspaceId);
  }, [workspaceId]);

  useEffect(() => {
    if (draftsLoadedFor !== workspaceId) return;
    try {
      window.localStorage.setItem("experts-learning-draft:" + workspaceId, JSON.stringify({
        html: htmlCode,
        css: cssCode,
        js: jsCode,
      }));
    } catch (error) {
      console.warn("[Learning workspace] Could not save this browser's draft:", error);
    }
  }, [draftsLoadedFor, workspaceId, htmlCode, cssCode, jsCode]);

  const previewDocument = useMemo(() => {
    const safeJs = jsCode.replace(/<\/script/gi, "<\\/script");
    const safeCss = cssCode.replace(/<\/style/gi, "");
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${safeCss}</style></head><body>${htmlCode}<script>
      const sendOutput = (level, values) => {
        const text = values.map((value) => {
          if (typeof value === "string") return value;
          try { return JSON.stringify(value); } catch { return String(value); }
        }).join(" ");
        parent.postMessage({ type: "experts-learning-console", level, text: text.slice(0, 2000) }, "*");
      };
      ["log", "info", "warn", "error"].forEach((level) => {
        const original = console[level].bind(console);
        console[level] = (...values) => { original(...values); sendOutput(level, values); };
      });
      window.addEventListener("error", (event) => sendOutput("error", [event.message]));
      try { ${safeJs} } catch (error) { console.error(error?.stack || error?.message || String(error)); }
    </script></body></html>`;
  }, [htmlCode, cssCode, jsCode, previewVersion]);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== previewFrameRef.current?.contentWindow || event.data?.type !== "experts-learning-console") return;
      const level = String(event.data.level || "log").toUpperCase();
      const line = `[${level}] ${String(event.data.text || "").slice(0, 2000)}`;
      setConsoleOutput((current) => [...current, line].slice(-100));
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);

  useEffect(() => {
    if (!open || !terminalOpen || !terminalHostRef.current || terminalSessionRef.current) return;
    let cancelled = false;
    let terminal: Terminal | null = null;
    let shell: Awaited<ReturnType<typeof openIndependentBrowserTerminal>> | null = null;
    let dataSubscription: { dispose: () => void } | null = null;
    let resizeObserver: ResizeObserver | null = null;

    void (async () => {
      try {
        setTerminalStatus("Preparing browser workspace…");
        const runtime = await getBrowserRuntime();
        if (cancelled || !terminalHostRef.current) return;
        const safeWorkspaceId = workspaceId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "default";
        const directory = runtime.workdir + "/learning-video-" + safeWorkspaceId;
        terminalDirectoryRef.current = directory;
        await runtime.fs.mkdir(directory, { recursive: true });
        await Promise.all([
          runtime.fs.writeFile(directory + "/index.html", htmlCode),
          runtime.fs.writeFile(directory + "/style.css", cssCode),
          runtime.fs.writeFile(directory + "/script.js", jsCode),
        ]);
        terminal = new Terminal({ cursorBlink: true, convertEol: true, fontSize: 12, fontFamily: "JetBrains Mono, monospace", theme: { background: "#070B14", foreground: "#E2E8F0", cursor: "#3B82F6" } });
        const fit = new FitAddon();
        terminal.loadAddon(fit);
        terminal.open(terminalHostRef.current);
        fit.fit();
        setTerminalStatus("Waiting for browser shell…");
        shell = await openIndependentBrowserTerminal((chunk) => terminal?.write(chunk), {
          cols: terminal.cols || 80,
          rows: terminal.rows || 18,
        }, directory);
        if (cancelled) { shell.close(); terminal.dispose(); return; }
        dataSubscription = terminal.onData(shell.write);
        terminal.onResize(({ cols, rows }) => shell?.resize({ cols, rows }));
        terminalSessionRef.current = {
          kill: () => shell?.close(),
          dispose: () => {
            dataSubscription?.dispose();
            shell?.close();
            terminal?.dispose();
          },
        };
        setTerminalStatus("Browser terminal ready");
        terminal.writeln("\x1b[1;34mExpertsTeam learning workspace\x1b[0m");
        terminal.writeln("Files: index.html, style.css, script.js");
        terminal.writeln("Run commands here. This shell runs in your browser.");
        resizeObserver = new ResizeObserver(() => {
          if (!cancelled) {
            fit.fit();
            shell?.resize({ cols: terminal?.cols || 80, rows: terminal?.rows || 18 });
          }
        });
        resizeObserver.observe(terminalHostRef.current);
      } catch (error) {
        if (!cancelled) setTerminalStatus(error instanceof Error ? error.message : "Could not start browser terminal");
      }
    })();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      terminalSessionRef.current?.dispose();
      terminalSessionRef.current = null;
      shell?.close();
      if (!dataSubscription) terminal?.dispose();
    };
  }, [open, terminalOpen, workspaceId]);
  useEffect(() => {
    const directory = terminalDirectoryRef.current;
    if (!directory || !terminalOpen) return;
    void getBrowserRuntime().then(async (runtime) => {
      await Promise.all([
        runtime.fs.writeFile(directory + "/index.html", htmlCode),
        runtime.fs.writeFile(directory + "/style.css", cssCode),
        runtime.fs.writeFile(directory + "/script.js", jsCode),
      ]);
    }).catch((error) => console.warn("[Learning workspace] Could not sync editor files to terminal:", error));
  }, [htmlCode, cssCode, jsCode, terminalOpen]);

  const currentCode = activeTab === "html" ? htmlCode : activeTab === "css" ? cssCode : jsCode;
  const setCurrentCode = activeTab === "html" ? setHtmlCode : activeTab === "css" ? setCssCode : setJsCode;
  const extensions = activeTab === "html" ? [html()] : activeTab === "css" ? [css()] : [javascript()];

  return (
    <>
      <Button
        type="button"
        onClick={() => setOpen(true)}
        className={floating ? "fixed bottom-24 right-5 z-[110] h-12 rounded-full px-5 shadow-xl" : "h-10 shrink-0 rounded-full px-4"}
      >
        <Code2 className="mr-2 h-4 w-4" /> Open code editor
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[min(88dvh,850px)] w-[min(96vw,1440px)] max-w-[96vw] flex-col gap-3 overflow-hidden border-border bg-background p-3 sm:p-5">
          <DialogHeader className="shrink-0">
            <div className="flex items-center justify-between gap-3 pr-8">
              <div>
                <DialogTitle className="flex items-center gap-2"><Code2 className="h-5 w-5 text-primary" /> Learning code workspace</DialogTitle>
                <p className="mt-1 text-xs text-muted-foreground">Experiment with HTML, CSS and JavaScript while your lesson stays open.</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => { setConsoleOutput([]); setPreviewVersion((v) => v + 1); }}><Play className="mr-2 h-4 w-4" /> Run preview</Button>
            </div>
          </DialogHeader>
          <div className="grid min-h-0 flex-1 grid-rows-2 gap-3 overflow-y-auto lg:grid-cols-2 lg:grid-rows-1 lg:overflow-hidden">
            <section className="flex min-h-[220px] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-[#111827]">
              <div className="flex shrink-0 items-center gap-1 border-b border-white/10 bg-[#0b1220] p-2">
                {(["html", "css", "js"] as const).map((tab) => (
                  <button key={tab} type="button" onClick={() => setActiveTab(tab)} className={`rounded-md px-3 py-1.5 text-xs font-semibold uppercase ${activeTab === tab ? "bg-primary text-primary-foreground" : "text-slate-400 hover:bg-white/10"}`}>{tab}</button>
                ))}
                <span className="ml-auto text-[11px] text-slate-500">Code editor</span>
              </div>
              <div className="min-h-[260px] flex-1 overflow-auto text-sm">
                <CodeMirror value={currentCode} height="100%" minHeight="260px" theme={oneDark} extensions={extensions} onChange={setCurrentCode} basicSetup={{ lineNumbers: true, foldGutter: true, autocompletion: true }} />
              </div>
            </section>
            <section className="flex min-h-[220px] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
              <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
                <Eye className="h-4 w-4 text-primary" />
                <span className="text-xs font-semibold">Live preview</span>
                <span className="ml-auto text-[11px] text-muted-foreground">Sandboxed</span>
              </div>
              <iframe ref={previewFrameRef} key={previewVersion} title="Learning code live preview" srcDoc={previewDocument} sandbox="allow-scripts" className="min-h-[260px] flex-1 bg-white" />
              <div className="max-h-28 shrink-0 overflow-auto border-t border-border bg-[#070B14] p-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Console output</span>
                  <button type="button" onClick={() => setConsoleOutput([])} className="text-[10px] text-slate-400 hover:text-white">Clear</button>
                </div>
                {consoleOutput.length ? <pre aria-live="polite" className="whitespace-pre-wrap break-words font-mono text-[10px] leading-4 text-slate-200">{consoleOutput.join("\n")}</pre> : <p className="text-[10px] text-slate-500">Run your code to see console.log() and errors here.</p>}
              </div>
            </section>
          </div>
          <div className="shrink-0 overflow-hidden rounded-xl border border-border">
            <div className="flex items-center justify-between gap-3 bg-[#0b1220] px-3 py-2">
              <div className="flex items-center gap-2 text-xs"><SquareTerminal className="h-4 w-4 text-primary" /><span className="font-semibold">Terminal</span><span className="text-muted-foreground">{terminalStatus}</span></div>
              <Button size="sm" variant={terminalOpen ? "secondary" : "outline"} onClick={() => setTerminalOpen((value) => !value)}>{terminalOpen ? "Hide terminal" : "Open terminal"}</Button>
            </div>
            {terminalOpen && <div ref={terminalHostRef} className="h-44 min-h-36 bg-[#070B14] p-2" />}
          </div>
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border pt-2">
            <p className="text-[11px] text-muted-foreground">Your draft is saved in this browser only. It is not published or uploaded.</p>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}><X className="mr-1 h-4 w-4" /> Close</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
