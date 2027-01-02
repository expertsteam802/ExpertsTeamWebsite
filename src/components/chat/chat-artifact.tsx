import { useEffect, useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";
import { Download, Hammer, Monitor, RefreshCw, Smartphone, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export type Artifact = { code: string; language: string };

function buildArtifactPreviewDocument(code: string, language: string): string {
  const mermaid = language === "mermaid";
  const react = language === "react" || language === "jsx" || language === "tsx";
  const csp =
    "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'" +
    (mermaid ? " https://cdn.jsdelivr.net" : "") +
    (react ? " 'unsafe-eval' https://unpkg.com" : "") +
    "; connect-src 'none'; frame-src 'none'; font-src data:";
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + csp + '">';
  if (language === "svg") {
    return (
      '<!doctype html><html><head><meta charset="utf-8">' +
      meta +
      '</head><body style="margin:0;display:grid;place-items:center;min-height:100vh">' +
      code +
      "</body></html>"
    );
  }
  if (react) {
    const safeCode = JSON.stringify(code).replace(/</g, "\\u003c");
    return `<!doctype html><html><head><meta charset="utf-8">${meta}<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:24px;background:#fff;color:#111;font:14px system-ui}#root{min-height:80vh}</style></head><body><div id="root"></div><script src="https://unpkg.com/react@18/umd/react.development.js"></script><script src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script><script src="https://unpkg.com/@babel/standalone/babel.min.js"></script><script>try{const source=${safeCode};const compiled=Babel.transform(source,{presets:["typescript","react"]}).code;const getApp=new Function("React","ReactDOM",compiled+";return typeof App !== 'undefined' ? App : null;");const App=getApp(React,ReactDOM);if(App)ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(App));else document.getElementById("root").textContent="Define a component named App to render this preview.";}catch(error){document.getElementById("root").textContent="Preview error: "+error.message;}</script></body></html>`;
  }
  if (mermaid) {
    const escapedDiagram = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return (
      '<!doctype html><html><head><meta charset="utf-8">' +
      meta +
      "<style>body{margin:0;padding:24px;background:#fff;color:#111;font:14px system-ui}.mermaid{max-width:100%;overflow:auto}</style></head><body>" +
      '<pre class="mermaid">' +
      escapedDiagram +
      "</pre>" +
      '<script src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"></script>' +
      '<script>mermaid.initialize({startOnLoad:true,securityLevel:"strict",theme:"neutral"});</script></body></html>'
    );
  }
  if (/<head[\s>]/i.test(code)) return code.replace(/<head([^>]*)>/i, "<head$1>" + meta);
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    meta +
    "</head><body>" +
    code +
    "</body></html>"
  );
}

export function ChatArtifact({
  artifact,
  onClose,
  onBuild,
}: {
  artifact: Artifact;
  onClose: () => void;
  onBuild: (code: string, language: string) => void;
}) {
  const { language } = artifact;
  const [code, setCode] = useState(artifact.code);
  const [shown, setShown] = useState(artifact.code);
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [phone, setPhone] = useState(false);
  const [run, setRun] = useState(0);

  // Edits show up in the preview once typing pauses.
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(code), 400);
    return () => window.clearTimeout(timer);
  }, [code]);
  const srcDoc = useMemo(() => buildArtifactPreviewDocument(shown, language), [shown, language]);

  const download = () => {
    const svg = language === "svg";
    const react = language === "react" || language === "jsx" || language === "tsx";
    const content =
      language === "mermaid" || react ? buildArtifactPreviewDocument(code, language) : code;
    const url = URL.createObjectURL(
      new Blob([content], {
        type: svg ? "image/svg+xml;charset=utf-8" : "text/html;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = svg ? "expert-intelligence.svg" : "expert-intelligence.html";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const extensions =
    language === "css"
      ? [css()]
      : language === "html" || language === "svg"
        ? [html()]
        : language === "mermaid"
          ? []
          : [javascript({ jsx: true, typescript: language === "tsx" })];
  const toggle = (active: boolean) =>
    "h-7 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition " +
    (active ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground");

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex h-[92dvh] w-[calc(100vw-1rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0 [&>button:last-child]:hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-sm">Live preview</DialogTitle>
            <DialogDescription className="truncate text-[11px]">
              {language.toUpperCase()} · runs in an isolated frame
            </DialogDescription>
          </div>
          <div className="order-last flex w-full items-center gap-1 rounded-lg border border-border p-0.5 sm:order-none sm:w-auto">
            <button
              type="button"
              aria-pressed={tab === "preview"}
              className={toggle(tab === "preview") + " flex-1"}
              onClick={() => setTab("preview")}
            >
              Preview
            </button>
            <button
              type="button"
              aria-pressed={tab === "code"}
              className={toggle(tab === "code") + " flex-1"}
              onClick={() => setTab("code")}
            >
              Edit code
            </button>
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="hidden h-8 w-8 sm:inline-flex"
            aria-label={phone ? "Show at full width" : "Show at phone width"}
            title={phone ? "Full width" : "Phone width"}
            onClick={() => setPhone((value) => !value)}
          >
            {phone ? <Monitor className="h-4 w-4" /> : <Smartphone className="h-4 w-4" />}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label="Run again"
            title="Run again"
            onClick={() => {
              setShown(code);
              setRun((value) => value + 1);
            }}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label="Download"
            title="Download"
            onClick={download}
          >
            <Download className="h-4 w-4" />
          </Button>
          {language !== "mermaid" && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 gap-1.5 text-xs"
              aria-label="Continue in DevStudio"
              onClick={() => onBuild(code, language)}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">DevStudio</span>
            </Button>
          )}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label="Close preview"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 bg-background">
          {tab === "preview" ? (
            <iframe
              key={run}
              title="Live preview"
              className={
                "mx-auto block h-full border-0 bg-white " +
                (phone ? "w-[390px] max-w-full" : "w-full")
              }
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={srcDoc}
            />
          ) : (
            <CodeMirror
              value={code}
              height="100%"
              theme={oneDark}
              onChange={setCode}
              extensions={extensions}
              className="h-full text-xs [&_.cm-editor]:h-full"
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
