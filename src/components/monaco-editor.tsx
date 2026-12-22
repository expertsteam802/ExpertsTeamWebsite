import { useEffect, useRef, useState, type ReactNode } from "react";

const MONACO_BASE = "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs";

interface MonacoEditorInstance {
  getValue(): string;
  setValue(value: string): void;
  updateOptions(options: Record<string, unknown>): void;
  onDidChangeModelContent(listener: () => void): { dispose(): void };
  getModel(): MonacoModel | null;
  getSelection(): MonacoSelection | null;
  getPosition(): { lineNumber: number; column: number } | null;
  executeEdits(source: string, edits: Array<{ range: MonacoSelection; text: string; forceMoveMarkers: boolean }>): boolean;
  revealLineInCenter(lineNumber: number): void;
  setPosition(position: { lineNumber: number; column: number }): void;
  setModel(model: MonacoModel | null): void;
  focus(): void;
  dispose(): void;
}
interface MonacoSelection {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}
interface MonacoModel {
  uri: unknown;
  getValue(): string;
  setValue(value: string): void;
  getValueInRange(range: MonacoSelection): string;
  dispose(): void;
}
interface MonacoMarker {
  severity: number;
  message: string;
  startLineNumber: number;
  startColumn: number;
}

interface MonacoApi {
  Uri: { parse(value: string): unknown };
  editor: {
    create(container: HTMLElement, options: Record<string, unknown>): MonacoEditorInstance;
    defineTheme(name: string, theme: Record<string, unknown>): void;
    createModel(value: string, language: string, uri?: unknown): MonacoModel;
    setModelLanguage(model: unknown, language: string): void;
    getModelMarkers(filter: { resource?: unknown }): MonacoMarker[];
    onDidChangeMarkers(listener: (resources: unknown[]) => void): { dispose(): void };
  };
}
type MonacoAmdRequire = ((modules: string[], callback: () => void) => void) & {
  config(options: { paths: Record<string, string> }): void;
};

declare global {
  interface Window {
    monaco?: MonacoApi;
    require?: MonacoAmdRequire;
    MonacoEnvironment?: { getWorkerUrl?: (moduleId: string, label: string) => string };
  }
}

let monacoLoader: Promise<MonacoApi> | null = null;

function loadMonaco(): Promise<MonacoApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("Monaco is only available in the browser."));
  if (window.monaco) return Promise.resolve(window.monaco);
  if (!monacoLoader) {
    monacoLoader = new Promise<MonacoApi>((resolve, reject) => {
      const workerMain = MONACO_BASE + "/base/worker/workerMain.js";
      let settled = false;
      let initialized = false;
      let requirePoll: number | null = null;
      const timeout = window.setTimeout(() => fail(new Error("Monaco did not finish loading within 20 seconds.")), 20000);
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        if (requirePoll !== null) window.clearInterval(requirePoll);
        reject(error);
      };
      const succeed = (api: MonacoApi) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        if (requirePoll !== null) window.clearInterval(requirePoll);
        resolve(api);
      };
      window.MonacoEnvironment = {
        getWorkerUrl: () => {
          const source = "self.MonacoEnvironment={baseUrl:'" + MONACO_BASE + "/'};importScripts('" + workerMain + "');";
          return URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        },
      };
      const initialize = () => {
        if (initialized || settled) return;
        const amd = window.require;
        if (typeof amd !== "function") return;
        initialized = true;
        if (requirePoll !== null) window.clearInterval(requirePoll);
        try {
          amd.config({ paths: { vs: MONACO_BASE } });
          amd(["vs/editor/editor.main"], () => {
            if (window.monaco) succeed(window.monaco);
            else fail(new Error("Monaco editor loaded without exposing its API."));
          });
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      };
      const existing = document.querySelector<HTMLScriptElement>('script[data-experts-monaco-loader="true"]');
      if (existing) {
        existing.addEventListener("load", initialize, { once: true });
        existing.addEventListener("error", () => fail(new Error("Could not load Monaco from the CDN.")), { once: true });
        // The loader may already have fired its load event before this component
        // mounted (for example after a route change or React StrictMode remount).
        initialize();
        if (!initialized) requirePoll = window.setInterval(initialize, 50);
        return;
      }
      const script = document.createElement("script");
      script.dataset.expertsMonacoLoader = "true";
      script.src = MONACO_BASE + "/loader.js";
      script.async = true;
      script.onload = initialize;
      script.onerror = () => {
        script.remove();
        fail(new Error("Could not load Monaco from the CDN."));
      };
      document.head.appendChild(script);
    }).catch((error: unknown) => {
      monacoLoader = null;
      throw error;
    });
  }
  return monacoLoader ?? Promise.reject(new Error("Monaco loader did not initialize."));
}

function languageForPath(path: string): string {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  const languages: Record<string, string> = {
    ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
    json: "json", jsonc: "json", html: "html", htm: "html", css: "css", scss: "scss", less: "less",
    md: "markdown", mdx: "markdown", yaml: "yaml", yml: "yaml", sql: "sql", py: "python", sh: "shell",
    bash: "shell", xml: "xml", svg: "xml", toml: "ini", ini: "ini", go: "go", rs: "rust", java: "java",
    php: "php", graphql: "graphql",
  };
  return languages[extension] ?? "plaintext";
}

export interface MonacoEditorHandle {
  getSelectionText(): string | null;
  replaceSelection(text: string): void;
  revealLine(line: number): void;
}

export function MonacoEditor({
  value,
  filePath,
  editable,
  onChange,
  fallback,
  onEditorReady,
  className = "h-full min-h-0",
}: {
  value: string;
  filePath: string;
  editable: boolean;
  onChange: (value: string) => void;
  fallback: ReactNode;
  onEditorReady?: (editor: MonacoEditorHandle | null) => void;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const modelsRef = useRef<Map<string, MonacoModel>>(new Map());
  const activeModelRef = useRef<MonacoModel | null>(null);
  const activeModelPathRef = useRef(filePath);
  const onChangeRef = useRef(onChange);
  const onEditorReadyRef = useRef(onEditorReady);
  const valueRef = useRef(value);
  const filePathRef = useRef(filePath);
  const editableRef = useRef(editable);
  valueRef.current = value;
  filePathRef.current = filePath;
  editableRef.current = editable;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [diagnostics, setDiagnostics] = useState<MonacoMarker[]>([]);
  onChangeRef.current = onChange;
  onEditorReadyRef.current = onEditorReady;

  useEffect(() => {
    let cancelled = false;
    let changeSubscription: { dispose(): void } | null = null;
    let markerSubscription: { dispose(): void } | null = null;
    void loadMonaco().then((monaco) => {
      if (cancelled || !containerRef.current) return;
      const initialPath = filePathRef.current;
      const initialUri = monaco.Uri.parse("file:///experts-project/" + initialPath.split("/").map(encodeURIComponent).join("/"));
      const initialModel = monaco.editor.createModel(valueRef.current, languageForPath(initialPath), initialUri);
      modelsRef.current.set(initialPath, initialModel);
      activeModelRef.current = initialModel;
      activeModelPathRef.current = initialPath;
      monaco.editor.defineTheme("experts-devstudio-dark", {
        base: "vs-dark",
        inherit: true,
        rules: [
          { token: "comment", foreground: "64748B", fontStyle: "italic" },
          { token: "string", foreground: "86EFAC" },
          { token: "keyword", foreground: "93C5FD" },
          { token: "number", foreground: "FBBF24" },
          { token: "type", foreground: "7DD3FC" },
          { token: "function", foreground: "60A5FA" },
        ],
        colors: {
          "editor.background": "#0B0F17",
          "editor.foreground": "#E2E8F0",
          "editorLineNumber.foreground": "#64748B",
          "editorLineNumber.activeForeground": "#CBD5E1",
          "editorCursor.foreground": "#60A5FA",
          "editor.selectionBackground": "#264F78",
          "editor.inactiveSelectionBackground": "#1E3A5F",
          "editor.lineHighlightBackground": "#111827",
          "editorIndentGuide.background1": "#1E293B",
          "editorIndentGuide.activeBackground1": "#3B82F6",
          "editorWidget.background": "#111827",
          "editorWidget.border": "#1E293B",
          "editorSuggestWidget.background": "#111827",
          "editorSuggestWidget.border": "#1E293B",
          "editorSuggestWidget.selectedBackground": "#1E3A5F",
          "scrollbarSlider.background": "#33415588",
          "scrollbarSlider.hoverBackground": "#3B82F688",
        },
      });
      const editor = monaco.editor.create(containerRef.current, {
        model: initialModel,
        theme: "experts-devstudio-dark",
        automaticLayout: true,
        fontSize: 13,
        fontFamily: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
        fontLigatures: true,
        lineNumbers: "on",
        lineNumbersMinChars: 3,
        tabSize: 2,
        insertSpaces: true,
        wordWrap: "on",
        wrappingIndent: "indent",
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        cursorSmoothCaretAnimation: "on",
        cursorBlinking: "smooth",
        bracketPairColorization: { enabled: true },
        autoClosingBrackets: "always",
        autoClosingQuotes: "always",
        autoIndent: "full",
        formatOnPaste: true,
        formatOnType: true,
        renderWhitespace: "selection",
        guides: { indentation: true, bracketPairs: true },
        quickSuggestions: { other: true, comments: false, strings: true },
        suggestOnTriggerCharacters: true,
        readOnly: !editableRef.current,
        padding: { top: 10, bottom: 10 },
        minimap: { enabled: true, renderCharacters: false, scale: 0.75, maxColumn: 100 },
        scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, alwaysConsumeMouseWheel: false },
      });
      editorRef.current = editor;
      onEditorReadyRef.current?.({
        getSelectionText: () => {
          const selection = editor.getSelection();
          if (!selection || (selection.startLineNumber === selection.endLineNumber && selection.startColumn === selection.endColumn)) return null;
          return editor.getModel()?.getValueInRange(selection) ?? null;
        },
        replaceSelection: (text) => {
          const selection = editor.getSelection();
          if (!selection) return;
          editor.executeEdits("expertsteam-inline-edit", [{ range: selection, text, forceMoveMarkers: true }]);
        },
        revealLine: (line) => {
          const safeLine = Math.max(1, line);
          editor.revealLineInCenter(safeLine);
          editor.setPosition({ lineNumber: safeLine, column: 1 });
          editor.focus();
        },
      });
      const refreshDiagnostics = () => {
        const model = editor.getModel();
        if (!model) return;
        setDiagnostics(monaco.editor.getModelMarkers({ resource: model.uri }).slice(0, 30));
      };
      markerSubscription = monaco.editor.onDidChangeMarkers(refreshDiagnostics);
      changeSubscription = editor.onDidChangeModelContent(() => {
        onChangeRef.current(editor.getValue());
        window.setTimeout(refreshDiagnostics, 0);
      });
      refreshDiagnostics();
      setLoaded(true);
    }).catch((error: unknown) => {
      if (!cancelled) {
        setFailed(true);
        console.warn("[ExpertsTeam Monaco] Falling back to CodeMirror:", error);
      }
    });
    return () => {
      cancelled = true;
      changeSubscription?.dispose();
      markerSubscription?.dispose();
      editorRef.current?.dispose();
      editorRef.current = null;
      for (const model of modelsRef.current.values()) model.dispose();
      modelsRef.current.clear();
      activeModelRef.current = null;
      activeModelPathRef.current = "";
      onEditorReadyRef.current?.(null);
    };
  }, []);

  useEffect(() => {
    const model = activeModelRef.current;
    // During a tab switch, the incoming value belongs to the next file. Do not
    // write it into the previously active model before the model-switch effect runs.
    if (activeModelPathRef.current !== filePathRef.current) return;
    if (model && model.getValue() !== value) model.setValue(value);
  }, [value]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = window.monaco;
    if (!editor || !monaco) return;
    let model = modelsRef.current.get(filePath);
    if (!model) {
      const uri = monaco.Uri.parse("file:///experts-project/" + filePath.split("/").map(encodeURIComponent).join("/"));
      model = monaco.editor.createModel(valueRef.current, languageForPath(filePath), uri);
      modelsRef.current.set(filePath, model);
    }
    activeModelRef.current = model;
    activeModelPathRef.current = filePath;
    if (editor.getModel() !== model) editor.setModel(model);
    editor.updateOptions({ readOnly: !editable });
    setDiagnostics(monaco.editor.getModelMarkers({ resource: model.uri }).slice(0, 30));
  }, [filePath, editable]);

  return (
    <div className={className + " relative min-h-0 min-w-0"}>
      <div ref={containerRef} className={loaded ? "h-full min-h-0 w-full" : "hidden"} />
      {!loaded && <div className="h-full min-h-0 w-full">{fallback}</div>}
      {loaded && diagnostics.length > 0 && (
        <div className="absolute bottom-1 left-2 right-2 z-10 flex max-h-20 flex-wrap gap-1 overflow-auto rounded-md border border-slate-700/80 bg-slate-950/95 p-1.5 shadow-lg">
          {diagnostics.slice(0, 4).map((diagnostic, index) => (
            <button key={diagnostic.startLineNumber + ":" + diagnostic.startColumn + ":" + index} type="button" onClick={() => {
              const editor = editorRef.current;
              if (!editor) return;
              editor.revealLineInCenter(diagnostic.startLineNumber);
              editor.setPosition({ lineNumber: diagnostic.startLineNumber, column: diagnostic.startColumn });
              editor.focus();
            }} className={diagnostic.severity === 8 ? "max-w-full truncate rounded px-1.5 py-0.5 text-left text-[9px] text-rose-200 hover:bg-rose-400/10" : "max-w-full truncate rounded px-1.5 py-0.5 text-left text-[9px] text-amber-200 hover:bg-amber-400/10"} title={diagnostic.message}>
              {diagnostic.severity === 8 ? "Error" : "Warning"} · L{diagnostic.startLineNumber}: {diagnostic.message}
            </button>
          ))}
          <span className="self-center px-1 text-[9px] text-slate-500">{diagnostics.length} editor diagnostic{diagnostics.length === 1 ? "" : "s"}</span>
        </div>
      )}
      {failed && <span className="sr-only">Monaco is unavailable; CodeMirror is active.</span>}
    </div>
  );
}
