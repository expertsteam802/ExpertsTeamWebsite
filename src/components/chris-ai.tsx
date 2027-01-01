import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Bot,
  Copy,
  Code2,
  Download,
  Headphones,
  PanelLeft,
  MoreHorizontal,
  Loader2,
  Minimize2,
  MessageSquare,
  Mic,
  MicOff,
  Paperclip,
  Pencil,
  Pin,
  RefreshCw,
  Search,
  Brain,
  Globe,
  GitBranch,
  Eye,
  X,
  Send,
  Square,
  Trash2,
  Volume2,
  User,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { oneDark } from "@codemirror/theme-one-dark";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { confirmDialog, promptDialog } from "@/components/studio/studio-dialogs";
import { formatDateOnly } from "@/lib/format";
import { ChatWorkspaceControls, ChatMessageFeedback } from "@/components/chat-workspace-controls";

type ChatRow = {
  id: string;
  role: string;
  content: string;
  created_at: string;
  thread_id?: string;
};
type SendVariables = {
  prompt: string;
  historyOverride?: { role: string; content: string }[];
  saveUserMessage?: boolean;
  editMessageId?: string;
};
type UploadedFile = {
  name: string;
  mimeType: string;
  dataUrl?: string;
  text?: string;
  size?: number;
};

type SpeechRecognitionAlternativeLike = { transcript: string };
type SpeechRecognitionResultLike = ArrayLike<SpeechRecognitionAlternativeLike> & { isFinal: boolean };
type SpeechRecognitionResultEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};
type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  processLocally?: boolean;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onstart?: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type BrowserSpeechRecognitionConstructor = (new () => BrowserSpeechRecognition) & {
  available?: (options: { langs: string[]; processLocally: true; quality?: "dictation" }) => Promise<string>;
  install?: (options: { langs: string[]; processLocally: true; quality?: "dictation" }) => Promise<boolean>;
};

function renderInline(text: string, animateCharacters = false) {
  const characterText = (value: string, prefix: string) => {
    if (!animateCharacters) return value;
    const characters = Array.from(value);
    // Keep the live animation lightweight: only the newest 240 characters
    // become animated nodes; the older streamed text stays plain text.
    const animatedStart = Math.max(0, characters.length - 240);
    return [
      characters.slice(0, animatedStart).join(""),
      ...characters.slice(animatedStart).map((character, index) => <span key={prefix + "-" + (animatedStart + index)} className="expertai-character-reveal">{character}</span>),
    ];
  };
  const tokenPattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > cursor) {
      const plain = text.slice(cursor, match.index);
      nodes.push(...characterText(plain, "plain-" + key++));
    }
    const token = match[0];
    if (token.startsWith("**")) nodes.push(<strong key={key++} className="font-semibold">{characterText(token.slice(2, -2), "bold-" + key)}</strong>);
    else if (token.startsWith("`")) nodes.push(<code key={key++} className="rounded bg-background/70 px-1 py-0.5 text-[0.9em]">{characterText(token.slice(1, -1), "code-" + key)}</code>);
    else if (token.startsWith("*")) nodes.push(<em key={key++}>{characterText(token.slice(1, -1), "italic-" + key)}</em>);
    else {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      nodes.push(link
        ? <a key={key++} href={link[2] ?? ""} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{link[1]}</a>
        : token);
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) {
    const plain = text.slice(cursor);
    nodes.push(...characterText(plain, "plain-" + key++));
  }
  return nodes;
}

function extractMarkdownSources(content: string): { title: string; url: string }[] {
  const sources: { title: string; url: string }[] = [];
  const seen = new Set<string>();
  const pattern = /\[([^\]]{1,100})\]\((https?:\/\/[^\s)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content)) && sources.length < 8) {
    const title = match[1]?.trim() ?? "";
    const url = match[2] ?? "";
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    sources.push({ title, url });
  }
  return sources;
}

function buildArtifactPreviewDocument(code: string, language: string): string {
  const mermaid = language === "mermaid";
  const react = language === "react" || language === "jsx" || language === "tsx";
  const csp = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'" +
    (mermaid ? " https://cdn.jsdelivr.net" : "") +
    (react ? " 'unsafe-eval' https://unpkg.com" : "") +
    "; connect-src 'none'; frame-src 'none'; font-src data:";
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + csp + '">';
  if (language === "svg") {
    return '<!doctype html><html><head><meta charset="utf-8">' + meta + '</head><body style="margin:0;display:grid;place-items:center;min-height:100vh">' + code + '</body></html>';
  }
  if (react) {
    const safeCode = JSON.stringify(code).replace(/</g, "\\u003c");
    return `<!doctype html><html><head><meta charset="utf-8">${meta}<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:24px;background:#fff;color:#111;font:14px system-ui}#root{min-height:80vh}</style></head><body><div id="root"></div><script src="https://unpkg.com/react@18/umd/react.development.js"></script><script src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script><script src="https://unpkg.com/@babel/standalone/babel.min.js"></script><script>try{const source=${safeCode};const compiled=Babel.transform(source,{presets:["typescript","react"]}).code;const getApp=new Function("React","ReactDOM",compiled+";return typeof App !== 'undefined' ? App : null;");const App=getApp(React,ReactDOM);if(App)ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(App));else document.getElementById("root").textContent="Define a component named App to render this preview.";}catch(error){document.getElementById("root").textContent="Preview error: "+error.message;}</script></body></html>`;
  }
  if (mermaid) {
    const escapedDiagram = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return '<!doctype html><html><head><meta charset="utf-8">' + meta +
      '<style>body{margin:0;padding:24px;background:#fff;color:#111;font:14px system-ui}.mermaid{max-width:100%;overflow:auto}</style></head><body>' +
      '<pre class="mermaid">' + escapedDiagram + '</pre>' +
      '<script src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"></script>' +
      '<script>mermaid.initialize({startOnLoad:true,securityLevel:"strict",theme:"neutral"});</script></body></html>';
  }
  if (/<head[\s>]/i.test(code)) return code.replace(/<head([^>]*)>/i, "<head$1>" + meta);
  return '<!doctype html><html><head><meta charset="utf-8">' + meta + '</head><body>' + code + '</body></html>';
}

function MessageBody({ content, animateCharacters = false, streaming = false, onPreviewArtifact }: { content: string; animateCharacters?: boolean; streaming?: boolean; onPreviewArtifact?: (code: string, language: string) => void }) {
  const parts = content.split(/```/);
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {parts.map((part, index) => {
        if (index % 2 === 1) {
          const language = (part.match(/^([a-zA-Z0-9+#.-]+)\n/)?.[1] ?? "").toLowerCase();
          const code = part.replace(/^[a-zA-Z0-9+#.-]*\n/, "");
          const previewable = language === "html" || language === "svg" || language === "mermaid" || language === "react" || language === "jsx" || language === "tsx";
          return (
            <div key={index} className="overflow-hidden rounded-lg border border-border bg-background/80">
              <div className="flex items-center justify-between border-b border-border/70 px-3 py-1.5 text-[10px] text-muted-foreground">
                <span className="uppercase tracking-wider">{language || "Code"}</span>
                <div className="flex items-center gap-1">
                {previewable && onPreviewArtifact && (
                  <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[10px]" onClick={() => onPreviewArtifact(code, language)}>
                    <Eye className="mr-1 h-3 w-3" /> Preview
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[10px]"
                  onClick={() => void navigator.clipboard.writeText(code).then(() => toast.success("Code copied")).catch(() => toast.error("Could not copy code"))}
                >
                  <Copy className="mr-1 h-3 w-3" /> Copy
                </Button>
                </div>
              </div>
              {streaming ? <pre className="max-h-[420px] overflow-auto whitespace-pre rounded-b-lg p-3 text-xs leading-5 text-[#dce6f3] [tab-size:2]">{code.split("\n").map((line, lineIndex, lines) => lineIndex < lines.length - 24 ? line + "\n" : <span key={lineIndex} className="expertai-code-line-reveal">{line || " "}\n</span>)}</pre> : <div className="max-h-[420px] overflow-auto [&_.cm-editor]:max-h-[420px] [&_.cm-scroller]:overflow-auto"><CodeMirror value={code} theme={oneDark} editable={false} basicSetup={{ lineNumbers: true, foldGutter: true, highlightActiveLine: false }} extensions={language === "html" || language === "svg" ? [html()] : language === "css" ? [css()] : language === "json" ? [json()] : ["js", "jsx", "ts", "tsx"].includes(language) ? [javascript({ jsx: language === "jsx" || language === "tsx", typescript: language === "ts" || language === "tsx" })] : []} className="text-xs [&_.cm-editor]:bg-[#0b111b] [&_.cm-gutters]:bg-[#0b111b]" /></div>}
            </div>
          );
        }

        const lines = part.trim().split("\n");
        const blocks: React.ReactNode[] = [];
        let paragraph: string[] = [];
        let listItems: string[] = [];
        let listType: "ul" | "ol" | null = null;
        const flushParagraph = () => {
          if (paragraph.length) {
            blocks.push(<p key={`p-${blocks.length}`} className="whitespace-pre-wrap">{renderInline(paragraph.join("\n"), streaming)}</p>);
            paragraph = [];
          }
        };
        const flushList = () => {
          if (!listItems.length || !listType) return;
          const List = listType;
          blocks.push(<List key={`l-${blocks.length}`} className={listType === "ul" ? "list-disc" : "list-decimal"} style={{ paddingLeft: "1.35rem" }}>
            {listItems.map((item, itemIndex) => <li key={itemIndex} className="pl-1">{renderInline(item, streaming)}</li>)}
          </List>);
          listItems = [];
          listType = null;
        };

        for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
          const rawLine = lines[lineIndex] ?? "";
          const line = rawLine.trim();
          if (!line) { flushParagraph(); flushList(); continue; }
          if (line.startsWith("|") && /^\s*\|?\s*:?-{3,}/.test(lines[lineIndex + 1] ?? "")) {
            flushParagraph();
            flushList();
            const cells = (value: string) => value.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
            const header = cells(line);
            const rows: string[][] = [];
            lineIndex += 2;
            while (lineIndex < lines.length && (lines[lineIndex] ?? "").trim().startsWith("|")) {
              rows.push(cells(lines[lineIndex] ?? ""));
              lineIndex += 1;
            }
            lineIndex -= 1;
            blocks.push(
              <div key={`table-${blocks.length}`} className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-background/70"><tr>{header.map((cell, cellIndex) => <th key={cellIndex} className="border-b border-border px-3 py-2 font-semibold">{renderInline(cell, streaming)}</th>)}</tr></thead>
                  <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex} className="odd:bg-background/30">{header.map((_, cellIndex) => <td key={cellIndex} className="border-b border-border/60 px-3 py-2 align-top">{renderInline(row[cellIndex] ?? "", streaming)}</td>)}</tr>)}</tbody>
                </table>
              </div>,
            );
            continue;
          }
          if (line.startsWith("> ")) {
            flushParagraph();
            flushList();
            blocks.push(<blockquote key={`quote-${blocks.length}`} className="border-l-2 border-primary/60 pl-3 text-muted-foreground">{renderInline(line.slice(2), streaming)}</blockquote>);
            continue;
          }
          const heading = line.match(/^(#{1,4})\s+(.+)$/);
          if (heading) {
            flushParagraph(); flushList();
            blocks.push(<h3 key={`h-${blocks.length}`} className="font-semibold leading-snug">{renderInline(heading[2] ?? "", streaming)}</h3>);
            continue;
          }
          if (/^[-*_]{3,}$/.test(line)) { flushParagraph(); flushList(); blocks.push(<hr key={`hr-${blocks.length}`} className="border-border" />); continue; }
          const bullet = line.match(/^(?:[-*+]\s+)(.+)$/);
          const numbered = line.match(/^\d+[.)]\s+(.+)$/);
          if (bullet || numbered) {
            flushParagraph();
            const nextType = bullet ? "ul" : "ol";
            if (listType && listType !== nextType) flushList();
            listType = nextType;
            const listItem = (bullet ?? numbered)?.[1];
      if (listItem) listItems.push(listItem);
            continue;
          }
          flushList();
          paragraph.push(line);
        }
        flushParagraph();
        flushList();
        return <div key={index} className="space-y-2">{blocks}</div>;
      })}
    </div>
  );
}

function fileToText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const isTextLike =
      file.type.startsWith("text/") ||
      file.name.endsWith(".txt") ||
      file.name.endsWith(".md") ||
      file.name.endsWith(".json") ||
      file.name.endsWith(".csv") ||
      file.name.endsWith(".js") ||
      file.name.endsWith(".ts") ||
      file.name.endsWith(".tsx") ||
      file.name.endsWith(".jsx") ||
      file.name.endsWith(".html") ||
      file.name.endsWith(".css") ||
      file.name.endsWith(".sql") ||
      file.name.endsWith(".yaml") ||
      file.name.endsWith(".yml") ||
      file.name.endsWith(".xml");

    if (!isTextLike) {
      resolve("");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsText(file);
  });
}

async function compressImageForAi(file: File): Promise<UploadedFile> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error(`Could not decode ${file.name}.`));
      element.src = objectUrl;
    });
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image compression is unavailable in this browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.76;
    let blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error("Could not compress image."))),
        "image/jpeg",
        quality,
      ),
    );
    while (blob.size > 850_000 && quality > 0.42) {
      quality -= 0.06;
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Could not compress image."))),
          "image/jpeg",
          quality,
        ),
      );
    }
    if (blob.size > 1_000_000) {
      throw new Error(`${file.name} is still too large after compression. Try a smaller image.`);
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error(`Could not read compressed ${file.name}.`));
      reader.readAsDataURL(blob);
    });
    return {
      name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
      mimeType: "image/jpeg",
      dataUrl,
      size: blob.size,
    };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

type PdfJsPage = {
  getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
  getViewport: (options: { scale: number }) => { width: number; height: number };
  render: (options: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }) => { promise: Promise<void> };
};
type PdfJsDocument = { numPages: number; getPage: (page: number) => Promise<PdfJsPage> };
type PdfJsApi = { getDocument: (options: { data: Uint8Array }) => { promise: Promise<PdfJsDocument> }; GlobalWorkerOptions: { workerSrc: string } };
type TesseractWorker = { recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>; terminate: () => Promise<void> };
type TesseractApi = { createWorker: (languages: string, oem: number, options: { workerPath: string; corePath: string; langPath: string }) => Promise<TesseractWorker> };

function loadExternalScript(src: string, marker: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-expertai-lib="' + marker + '"]');
    if (existing?.dataset.loaded === "true") { resolve(); return; }
    const script = existing ?? document.createElement("script");
    const fail = () => reject(new Error("Could not load the free document-reading engine. Check your internet connection and try again."));
    script.addEventListener("error", fail, { once: true });
    script.addEventListener("load", () => { script.dataset.loaded = "true"; resolve(); }, { once: true });
    if (!existing) {
      script.src = src;
      script.async = true;
      script.dataset.expertaiLib = marker;
      document.head.appendChild(script);
    }
  });
}

async function readPdfWithOcr(file: File): Promise<string> {
  const pdfJsUrl = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
  const tesseractUrl = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  await loadExternalScript(pdfJsUrl, "pdfjs");
  const pdfjs = (window as Window & { pdfjsLib?: PdfJsApi }).pdfjsLib;
  if (!pdfjs) throw new Error("The PDF reader could not start. Please retry the upload.");
  pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const pageCount = Math.min(pdf.numPages, 20);
  const extracted: string[] = [];
  let selectableCharacters = 0;

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = content.items.map((item) => item.str ?? "").join(" ").replace(/\s+/g, " ").trim();
    if (pageText) {
      extracted.push("Page " + pageNumber + "\n" + pageText);
      selectableCharacters += pageText.length;
    }
  }

  if (selectableCharacters >= 80) {
    const note = pdf.numPages > pageCount ? "\n\n[Only the first 20 pages were processed.]" : "";
    return extracted.join("\n\n").slice(0, 100_000) + note;
  }

  await loadExternalScript(tesseractUrl, "tesseract");
  const tesseract = (window as Window & { Tesseract?: TesseractApi }).Tesseract;
  if (!tesseract) throw new Error("The scanned-PDF OCR engine could not start. Please retry the upload.");
  const worker = await tesseract.createWorker("eng+fra", 1, {
    workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js",
    corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1",
    langPath: "https://tessdata.projectnaptha.com/4.0.0",
  });
  try {
    const ocrPages: string[] = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1.6 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Your browser could not prepare a PDF page for OCR.");
      await page.render({ canvasContext: context, viewport }).promise;
      const result = await worker.recognize(canvas);
      const text = result.data.text.trim();
      if (text) ocrPages.push("Page " + pageNumber + "\n" + text);
      canvas.width = 1;
      canvas.height = 1;
    }
    if (!ocrPages.length) {
      throw new Error("No readable text could be detected in this scanned PDF. Try a clearer scan or upload individual page images.");
    }
    const note = pdf.numPages > pageCount ? "\n\n[OCR processed the first 20 of " + pdf.numPages + " pages.]" : "";
    return "[Text extracted from PDF using on-device OCR]\n\n" + ocrPages.join("\n\n").slice(0, 100_000) + note;
  } finally {
    await worker.terminate();
  }
}

async function loadFileForAi(file: File): Promise<UploadedFile> {
  const textLike =
    file.type.startsWith("text/") ||
    /\.(txt|md|json|csv|js|ts|tsx|jsx|html|css|sql|yaml|yml|xml)$/i.test(file.name);
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  const documentLike = ["pdf", "docx", "pptx", "xlsx"].includes(extension);
  if (textLike && file.size > 200_000) {
    throw new Error(file.name + " is too large. Text files must be under 200 KB.");
  }
  if (documentLike && file.size > 3_000_000) {
    throw new Error(file.name + " is too large. Documents must be under 3 MB.");
  }
  if (file.type.startsWith("image/") && file.size > 12_000_000) {
    throw new Error(file.name + " is too large. Images must be under 12 MB before compression.");
  }
  if (!textLike && !documentLike && !file.type.startsWith("image/")) {
    throw new Error(file.name + " is not supported. Upload text, PDF, DOCX, PPTX, XLSX or image files. Use the microphone button for voice input.");
  }
  if (extension === "pdf" || file.type === "application/pdf") {
    const text = await readPdfWithOcr(file);
    return { name: file.name, mimeType: "application/pdf", text: text.slice(0, 100_000), size: file.size };
  }
  if (documentLike) {
    const documentMimeTypes: Record<string, string> = {
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
    return new Promise<UploadedFile>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({
        name: file.name,
        mimeType: file.type || documentMimeTypes[extension] || "application/octet-stream",
        dataUrl: String(reader.result ?? ""),
        size: file.size,
      });
      reader.onerror = () => reject(new Error("Could not read " + file.name + "."));
      reader.readAsDataURL(file);
    });
  }
  if (textLike) {
    const text = await fileToText(file);
    return { name: file.name, mimeType: file.type || "text/plain", text: text.slice(0, 24_000), size: file.size };
  }
  return compressImageForAi(file);
}

export function ChrisAiChat({
  onMinimize,
  compact = false,
}: {
  onMinimize?: () => void;
  /** Compact floating assistant hides the saved-conversations sidebar. */
  compact?: boolean;
} = {}) {
  const { user, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const [welcomePromptOpen, setWelcomePromptOpen] = useState(false);
  const welcomePromptCheckedRef = useRef(false);
  const [input, setInput] = useState("");
  useEffect(() => {
    if (authLoading || welcomePromptCheckedRef.current) return;
    welcomePromptCheckedRef.current = true;
    if (!user) setWelcomePromptOpen(true);
  }, [authLoading, user]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<UploadedFile[]>([]);
  const [streamingReply, setStreamingReply] = useState("");
  const [animatedMessageId, setAnimatedMessageId] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [isVoiceMode, setIsVoiceMode] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [threadSearch, setThreadSearch] = useState("");
  const [showArchivedThreads, setShowArchivedThreads] = useState(false);
  const [folderFilter, setFolderFilter] = useState("");
  const [thinkingMode, setThinkingMode] = useState(false);
  const [responseMode, setResponseMode] = useState("auto");
  const [chatContext, setChatContext] = useState({ customInstructions: "", memoryNotes: "", projectInstructions: "", responseStyle: "balanced" });
  const [artifactPreview, setArtifactPreview] = useState<{ code: string; language: string } | null>(null);
  const [artifactTab, setArtifactTab] = useState<"preview" | "code">("preview");
  const [attachmentPreview, setAttachmentPreview] = useState<UploadedFile | null>(null);
  const [isBranching, setIsBranching] = useState(false);
  const [chatNotice, setChatNotice] = useState("");
  const [chatLimitUnlocked, setChatLimitUnlocked] = useState(false);
  const [optimisticMessages, setOptimisticMessages] = useState<ChatRow[]>([]);
  const [guestMessages, setGuestMessages] = useState<ChatRow[]>([]);
  const [guestSessionId] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      const existing = window.localStorage.getItem("experts-team:guest-session");
      if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
      const created = crypto.randomUUID();
      window.localStorage.setItem("experts-team:guest-session", created);
      return created;
    } catch {
      return crypto.randomUUID();
    }
  });
  const [guestCredits, setGuestCredits] = useState(() => {
    if (typeof window === "undefined") return 15;
    try {
      const saved = window.localStorage.getItem(`experts-team:guest-ai-credits:${guestSessionId}`);
      return saved === null ? 15 : Math.max(0, Math.min(15, Number(saved) || 0));
    } catch {
      return 15;
    }
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const shouldFollowChatRef = useRef(true);
  const streamUpdateTimerRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceLocalPreparingRef = useRef(false);
  const voiceModeRef = useRef(false);
  const voiceTranscriptRef = useRef("");
  const voiceInputBaseRef = useRef("");
  const sendRef = useRef<(variables: SendVariables) => void>(() => {});
  const voicePauseTimerRef = useRef<number | null>(null);
  const voiceSpeechQueueRef = useRef<string[]>([]);
  const voiceSpeechBufferRef = useRef("");
  const voiceStreamFinishedRef = useRef(false);
  const voiceSpeechActiveRef = useRef(false);
  const voiceCaptureSuppressedRef = useRef(false);
  const voiceGeneratingRef = useRef(false);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    setSidebarOpen(media.matches);
    const sync = () => setSidebarOpen(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => () => {
    voiceModeRef.current = false;
    recognitionRef.current?.stop();
    abortControllerRef.current?.abort();
    if (streamUpdateTimerRef.current !== null) window.clearInterval(streamUpdateTimerRef.current);
    if (voicePauseTimerRef.current !== null) window.clearTimeout(voicePauseTimerRef.current);
    voiceSpeechQueueRef.current = [];
    voiceSpeechBufferRef.current = "";
    voiceSpeechActiveRef.current = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const storageKey = `experts-team:ai-thread:${user.id}`;

    const restoreThread = async () => {
      let savedThreadId: string | null = null;
      try {
        savedThreadId = window.localStorage.getItem(storageKey);
      } catch {
        // Continue with the database's latest conversation when browser storage is unavailable.
      }

      if (savedThreadId) {
        if (!cancelled) setThreadId(savedThreadId);
        return;
      }

      const { data, error } = await supabase
        .from("ai_chats")
        .select("thread_id")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const restoredId = !error && data?.thread_id ? data.thread_id : crypto.randomUUID();
      if (cancelled) return;
      try {
        window.localStorage.setItem(storageKey, restoredId);
      } catch {
        // The conversation still works for this session without local storage.
      }
      setThreadId(restoredId);
    };

    void restoreThread();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user || !threadId) return;
    try {
      window.localStorage.setItem(`experts-team:ai-thread:${user.id}`, threadId);
    } catch {
      // Keep the active thread in component state if browser storage is unavailable.
    }
  }, [user?.id, threadId]);

  const {
    data: savedMessages = [],
    isError: messagesError,
    refetch: refetchMessages,
  } = useQuery({
    queryKey: ["ai-chats", user?.id, threadId],
    enabled: !!user && !!threadId,
    queryFn: async () => {
      if (!threadId) return [] as ChatRow[];
      const { data, error } = await supabase
        .from("ai_chats")
        .select("id, role, content, created_at, thread_id")
        .eq("user_id", user!.id)
        .eq("thread_id", threadId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ChatRow[];
    },
  });
  const { data: chatThreads = [] } = useQuery({
    queryKey: ["ai-chat-threads", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [messagesResult, metadataResult] = await Promise.all([
        supabase
          .from("ai_chats")
          .select("thread_id, role, content, created_at")
          .eq("user_id", user!.id)
          .order("created_at", { ascending: false })
          .limit(500),
        supabase
          .from("ai_chat_thread_metadata")
          .select("thread_id, title, is_pinned, is_archived, folder_id, project_id")
          .eq("user_id", user!.id),
      ]);
      if (messagesResult.error) throw messagesResult.error;
      if (metadataResult.error) throw metadataResult.error;
      const grouped = new Map<string, { threadId: string; title: string; updatedAt: string; searchText: string; folderId: string | null; projectId: string | null }>();
      for (const row of messagesResult.data ?? []) {
        if (!row.thread_id) continue;
        const current = grouped.get(row.thread_id);
        if (!current) {
          grouped.set(row.thread_id, {
            threadId: row.thread_id,
            title:
              row.role === "user"
                ? String(row.content).replace(/\s+/g, " ").slice(0, 52)
                : "New conversation",
            updatedAt: row.created_at,
            searchText: String(row.content ?? ""),
            folderId: null,
            projectId: null,
          });
        } else {
          current.searchText += " " + String(row.content ?? "");
          if (row.role === "user") current.title = String(row.content).replace(/\s+/g, " ").slice(0, 52) || current.title;
        }
      }
      const metadataByThread = new Map((metadataResult.data ?? []).map((row) => [row.thread_id, row]));
      return [...grouped.values()]
        .map((thread) => {
          const metadata = metadataByThread.get(thread.threadId);
          return {
            ...thread,
            title: metadata?.title?.trim() || thread.title,
            isPinned: metadata?.is_pinned ?? false,
            isArchived: metadata?.is_archived ?? false,
            folderId: metadata?.folder_id ?? null,
            projectId: metadata?.project_id ?? null,
          };
        })
        .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || b.updatedAt.localeCompare(a.updatedAt));
    },
  });
  const { data: chatFolders = [] } = useQuery({
    queryKey: ["ai-chat-folders", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("ai_chat_folders").select("id,name").eq("user_id", user!.id).order("name");
      if (error) throw error;
      return data ?? [];
    },
  });
  const visibleThreads = useMemo(
    () => chatThreads.filter((thread) => {
      if (showArchivedThreads !== thread.isArchived) return false;
      if (folderFilter && thread.folderId !== folderFilter) return false;
      const query = threadSearch.trim().toLowerCase();
      return !query || thread.title.toLowerCase().includes(query) || thread.searchText.toLowerCase().includes(query);
    }),
    [chatThreads, threadSearch, showArchivedThreads, folderFilter],
  );

  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase
      .channel(`expert-chat-thread-metadata:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "ai_chat_thread_metadata", filter: `user_id=eq.${user.id}` },
        () => void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user.id] }),
      )
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id, queryClient]);

  // Keep the signed-in conversation synchronized across tabs and devices.
  // The database table is explicitly enabled in the Supabase Realtime publication.
  useEffect(() => {
    if (!user?.id || !threadId) return;
    const channel = supabase
      .channel(`expert-chat:${user.id}:${threadId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "ai_chats", filter: `user_id=eq.${user.id}` },
        (payload) => {
          const row = payload.new as Partial<ChatRow>;
          if (row.thread_id !== threadId) return;
          void queryClient.invalidateQueries({ queryKey: ["ai-chats", user.id, threadId] });
          void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user.id] });
        },
      )
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id, threadId, queryClient]);

  const messages = user ? [...savedMessages, ...optimisticMessages] : guestMessages;

  useEffect(() => {
    if (!threadId) return;
    try {
      setChatLimitUnlocked(window.localStorage.getItem("experts-team:chat-unlocked:" + threadId) === "1");
    } catch {
      setChatLimitUnlocked(false);
    }
  }, [threadId]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container || !shouldFollowChatRef.current) return;
    // Follow only while the reader is already at the bottom. Use an instant
    // layout correction for long streamed/code messages to avoid scroll lag.
    const frame = window.requestAnimationFrame(() => {
      if (shouldFollowChatRef.current) container.scrollTop = container.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages.length, messages[messages.length - 1]?.content]);

  useEffect(() => {
    const textarea = composerTextareaRef.current;
    if (!textarea) return;
    textarea.style.height = "0px";
    textarea.style.height = Math.min(Math.max(textarea.scrollHeight, 52), 180) + "px";
    textarea.style.overflowY = textarea.scrollHeight > 180 ? "auto" : "hidden";
  }, [input]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container || !streamingReply || !shouldFollowChatRef.current) return;
    // Wait until streamed markdown has committed before measuring its height.
    const frame = window.requestAnimationFrame(() => {
      if (shouldFollowChatRef.current) container.scrollTop = container.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [streamingReply]);


  function getExpertAiVoice() {
    const voices = window.speechSynthesis.getVoices();
    const language = (navigator.language || "en-US").toLowerCase().split("-")[0] ?? "en";
    const matching = voices.filter((voice) => voice.lang.toLowerCase().startsWith(language));
    const pool = matching.length ? matching : voices;
    return pool.slice().sort((left, right) => {
      const score = (voice: SpeechSynthesisVoice) =>
        (voice.default ? -3 : 0) +
        (/natural|neural|premium|enhanced/i.test(voice.name) ? 5 : 0) +
        (/google|microsoft|samantha|aria/i.test(voice.name) ? 2 : 0) +
        (voice.localService ? 1 : 0);
      return score(right) - score(left);
    })[0];
  }

  function drainVoiceSpeechQueue() {
    if (!voiceModeRef.current || voiceSpeechActiveRef.current || !("speechSynthesis" in window)) return;
    const next = voiceSpeechQueueRef.current.shift();
    if (!next) {
      if (voiceStreamFinishedRef.current) {
        setIsSpeaking(false);
        // Give the output device and speech engine time to go silent before
        // reopening recognition, preventing the final syllables feeding back.
        window.setTimeout(() => {
          if (voiceModeRef.current && !window.speechSynthesis.speaking &&
            !voiceSpeechActiveRef.current && voiceSpeechQueueRef.current.length === 0 &&
            !voiceGeneratingRef.current) {
            voiceTranscriptRef.current = "";
            voiceCaptureSuppressedRef.current = false;
            beginVoiceCapture();
          }
        }, 1000);
      }
      return;
    }
    const utterance = new SpeechSynthesisUtterance(next);
    const voice = getExpertAiVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = navigator.language || "en-US";
    }
    // Expert Intelligence Signature: a slightly warmer, lower and quicker delivery than
    // the browser's default narrator, while staying clear at conversational speed.
    utterance.pitch = 0.86;
    utterance.rate = 1.08;
    utterance.onstart = () => {
      voiceSpeechActiveRef.current = true;
      setIsSpeaking(true);
    };
    utterance.onend = () => {
      voiceSpeechActiveRef.current = false;
      if (voiceSpeechQueueRef.current.length) drainVoiceSpeechQueue();
      else if (voiceStreamFinishedRef.current) {
        drainVoiceSpeechQueue();
      } else {
        setIsSpeaking(false);
      }
    };
    utterance.onerror = (event) => {
      voiceSpeechActiveRef.current = false;
      setIsSpeaking(false);
      if (event.error !== "canceled" && event.error !== "interrupted") {
        stopVoiceConversation("The Expert Intelligence voice playback was interrupted. You can restart voice chat.");
      }
    };
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(utterance);
  }

  function enqueueVoiceStreamText(text: string, flush = false) {
    if (!voiceModeRef.current || !("speechSynthesis" in window)) return;
    // Stop any lingering recognition before the first spoken chunk.
    if (text && recognitionRef.current && !voiceSpeechActiveRef.current) {
      voiceCaptureSuppressedRef.current = true;
      const activeRecognition = recognitionRef.current;
      recognitionRef.current = null;
      voiceTranscriptRef.current = "";
      activeRecognition.stop();
      setIsListening(false);
    }
    voiceSpeechBufferRef.current += text;
    // Speak completed sentences immediately; for long unpunctuated output,
    // release a short phrase at a nearby word boundary instead of waiting.
    while (voiceSpeechBufferRef.current.trim()) {
      const sentence = voiceSpeechBufferRef.current.match(/^[\s\S]*?[.!?](?:["')\]]*)\s+/);
      let cut = sentence?.[0].length ?? 0;
      if (!cut && voiceSpeechBufferRef.current.length >= 64) {
        const boundary = voiceSpeechBufferRef.current.lastIndexOf(" ", 60);
        if (boundary >= 48) cut = boundary + 1;
      }
      if (!cut && flush) cut = voiceSpeechBufferRef.current.length;
      if (!cut) break;
      const phrase = voiceSpeechBufferRef.current.slice(0, cut).trim();
      voiceSpeechBufferRef.current = voiceSpeechBufferRef.current.slice(cut);
      if (phrase) voiceSpeechQueueRef.current.push(phrase);
    }
    drainVoiceSpeechQueue();
  }

  function finishVoiceStream() {
    if (!voiceModeRef.current) return;
    enqueueVoiceStreamText("", true);
    voiceStreamFinishedRef.current = true;
    drainVoiceSpeechQueue();
  }

  const send = useMutation({
    mutationFn: async ({ prompt, historyOverride, saveUserMessage = true, editMessageId }: SendVariables) => {
      // A new user turn should bring the conversation back to the live bottom.
      shouldFollowChatRef.current = true;
      const activeThreadId = threadId ?? crypto.randomUUID();
      if (user && !threadId) setThreadId(activeThreadId);

      // Send full recent turns; the server performs budget-aware compaction for Kilo.
      // Saved chat rows are never modified or truncated.
      const history = (historyOverride ?? messages.slice(-100)).map((message) => ({
        role: message.role,
        content: message.content,
      }));
      let persistedUserMessageId: string | undefined;
      if (editMessageId) {
        const editedIndex = messages.findIndex((message) => message.id === editMessageId);
        const editedMessage = editedIndex >= 0 ? messages[editedIndex] : undefined;
        if (!editedMessage || editedMessage.role !== "user") {
          throw new Error("That message can no longer be edited. Please refresh the conversation.");
        }
        if (user) {
          const laterIds = messages.slice(editedIndex + 1)
            .filter((message) => message.thread_id === activeThreadId)
            .map((message) => message.id);
          const { error: updateError } = await supabase
            .from("ai_chats")
            .update({ content: prompt })
            .eq("id", editMessageId)
            .eq("user_id", user.id)
            .eq("thread_id", activeThreadId);
          if (updateError) throw updateError;
          if (laterIds.length) {
            const { error: deleteError } = await supabase
              .from("ai_chats")
              .delete()
              .eq("user_id", user.id)
              .eq("thread_id", activeThreadId)
              .in("id", laterIds);
            if (deleteError) throw deleteError;
          }
          queryClient.setQueryData<ChatRow[]>(["ai-chats", user.id, activeThreadId], (current) =>
            (current ?? savedMessages).slice(0, editedIndex).concat({
              ...editedMessage,
              content: prompt,
            }).sort((a, b) => a.created_at.localeCompare(b.created_at)),
          );
        } else {
          setGuestMessages((current) => {
            const index = current.findIndex((message) => message.id === editMessageId);
            return index < 0 ? current : current.slice(0, index).concat({ ...current[index]!, content: prompt });
          });
        }
      }
      if (saveUserMessage) {
        const userMessage: ChatRow = {
          id: crypto.randomUUID(),
          role: "user",
          content: prompt,
          created_at: new Date().toISOString(),
          thread_id: activeThreadId,
        };
        if (user) {
          setOptimisticMessages((current) => [...current, userMessage]);
          const { data: savedUserMessage, error: userMessageError } = await supabase
            .from("ai_chats")
            .insert({
              user_id: user.id,
              thread_id: activeThreadId,
              role: "user",
              content: prompt,
            })
            .select("id, role, content, created_at, thread_id")
            .single();
          if (userMessageError) throw userMessageError;
          persistedUserMessageId = savedUserMessage.id;

          queryClient.setQueryData<ChatRow[]>(
            ["ai-chats", user.id, activeThreadId],
            (current) => {
              const existing = current ?? savedMessages;
              if (existing.some((message) => message.id === savedUserMessage.id)) return existing;
              return [...existing, savedUserMessage as ChatRow].sort(
                (a, b) => a.created_at.localeCompare(b.created_at),
              );
            },
          );
          setOptimisticMessages((current) => current.filter((message) => message.id !== userMessage.id));
        } else {
          setGuestMessages((current) => [...current, userMessage]);
        }
      }

      setStreamingReply("");
      setAnimatedMessageId(null);
      setChatNotice("");
      voiceGeneratingRef.current = true;
      if (voiceModeRef.current) {
        voiceSpeechQueueRef.current = [];
        voiceSpeechBufferRef.current = "";
        voiceStreamFinishedRef.current = false;
        voiceSpeechActiveRef.current = false;
        if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (user) {
        const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || !sessionData.session?.access_token) {
          throw new Error("Your session expired. Please sign in again.");
        }
        headers.Authorization = `Bearer ${sessionData.session.access_token}`;
      } else {
        headers["X-Guest-Session"] = guestSessionId;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      const response = await fetch("/api/ai/stream", {
        method: "POST",
        headers,
        body: JSON.stringify({ prompt, history, attachments, messageId: persistedUserMessageId, thinkingMode, responseMode, customInstructions: chatContext.customInstructions, memoryNotes: chatContext.memoryNotes, projectInstructions: chatContext.projectInstructions, responseStyle: chatContext.responseStyle }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => ({}))) as { error?: string };
        if (response.status === 504) {
          throw new Error("Expert Intelligence took too long to respond. Your chat is still here—try a shorter prompt or retry in a moment.");
        }
        if (response.status === 503 || response.status === 502) {
          throw new Error(typeof errorBody.error === "string" ? errorBody.error : "Expert Intelligence is temporarily unavailable. Please retry shortly.");
        }
        throw new Error(typeof errorBody.error === "string" ? errorBody.error : `Expert Intelligence request failed (${response.status}).`);
      }
      if (!response.body) throw new Error("The AI response stream was unavailable.");

      const reader = response.body.getReader();
      readerRef.current = reader;
      const decoder = new TextDecoder();
      let buffer = "";
      let streamedText = "";
      let visibleCharacters = 0;
      // Reveal incoming provider text progressively. A small multi-character
      // step keeps the fade/typing effect visible without making long answers crawl.
      streamUpdateTimerRef.current = window.setInterval(() => {
        if (visibleCharacters < streamedText.length) {
          visibleCharacters = Math.min(streamedText.length, visibleCharacters + 3);
          setStreamingReply(streamedText.slice(0, visibleCharacters));
        }
      }, 16);
      const consumeEvent = async (event: string) => {
        const payload = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .filter(Boolean)
          .join("\n");
        if (!payload || payload === "[DONE]") return;
        const chunk = JSON.parse(payload) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
          error?: string;
        };
        if (chunk.error) throw new Error(chunk.error);
        const text =
          chunk.candidates?.[0]?.content?.parts
            ?.filter((part) => !part.thought)
            .map((part) => part.text ?? "")
            .join("") ?? "";
        if (text) {
          streamedText += text;
          if (voiceModeRef.current) enqueueVoiceStreamText(text);
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? "";
        for (const event of events) await consumeEvent(event);
      }
      if (controller.signal.aborted) throw new DOMException("Response generation stopped.", "AbortError");
      readerRef.current = null;
      buffer += decoder.decode();
      if (buffer.trim()) await consumeEvent(buffer);
      if (voiceModeRef.current) finishVoiceStream();
      // Finish revealing any buffered text before replacing the live bubble
      // with the persisted message, so the final characters never pop in.
      while (visibleCharacters < streamedText.length && !controller.signal.aborted) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 16));
      }
      if (streamUpdateTimerRef.current !== null) {
        window.clearInterval(streamUpdateTimerRef.current);
        streamUpdateTimerRef.current = null;
      }
      if (controller.signal.aborted) throw new DOMException("Response generation stopped.", "AbortError");
      setStreamingReply(streamedText);
      const reply = streamedText.trim();
      if (!reply) {
        throw new Error("Expert Intelligence returned an empty answer. Please try again.");
      }

      if (user) {
        const { data: savedAiMessage, error: aiMessageError } = await supabase
          .from("ai_chats")
          .insert({ user_id: user.id, thread_id: activeThreadId, role: "ai", content: reply })
          .select("id, role, content, created_at, thread_id")
          .single();
        if (aiMessageError || !savedAiMessage) {
          throw new Error("Expert Intelligence replied, but the reply could not be saved. Please try again.");
        }
        // Cache the final row before removing the temporary stream bubble so
        // the reply never disappears during the database refetch.
        const savedRow = savedAiMessage as ChatRow;
        setAnimatedMessageId(savedRow.id);
        queryClient.setQueryData<ChatRow[]>(["ai-chats", user.id, activeThreadId], (current) => {
          const existing = current ?? [];
          if (existing.some((message) => message.id === savedRow.id)) return existing;
          return [...existing, savedRow].sort((a, b) => a.created_at.localeCompare(b.created_at));
        });
      } else {
        const guestReply: ChatRow = {
          id: crypto.randomUUID(),
          role: "ai",
          content: reply,
          created_at: new Date().toISOString(),
          thread_id: activeThreadId,
        };
        setAnimatedMessageId(guestReply.id);
        setGuestMessages((current) => [...current, guestReply]);
        setGuestCredits((current) => {
          const limitReached = /reached the 15-message guest limit/i.test(reply);
          const temporaryProviderIssue = /^Expert Intelligence is (?:busy|temporarily unavailable)/i.test(reply);
          const next = limitReached ? 0 : temporaryProviderIssue ? current : Math.max(0, current - 1);
          try {
            window.localStorage.setItem(
              `experts-team:guest-ai-credits:${guestSessionId}`,
              String(next),
            );
          } catch {
            /* Server also enforces the guest limit. */
          }
          return next;
        });
      }

      setAttachments([]);
      setEditingMessageId(null);
      setStreamingReply("");
      abortControllerRef.current = null;
      readerRef.current = null;
      return reply;
    },
    onSuccess: (reply) => {
      voiceGeneratingRef.current = false;
      // Voice chat speaks incrementally as stream chunks arrive; do not replay the full answer.
      if (user) void queryClient.invalidateQueries({ queryKey: ["ai-chats", user.id] });
      if (user) void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user.id] });
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
    onError: (error: Error) => {
      voiceGeneratingRef.current = false;
      abortControllerRef.current = null;
      void readerRef.current?.cancel().catch(() => undefined);
      readerRef.current = null;
      if (streamUpdateTimerRef.current !== null) {
        window.clearInterval(streamUpdateTimerRef.current);
        streamUpdateTimerRef.current = null;
      }
      setStreamingReply("");
      voiceSpeechQueueRef.current = [];
      voiceSpeechBufferRef.current = "";
      voiceStreamFinishedRef.current = true;
      voiceSpeechActiveRef.current = false;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      if (error.name !== "AbortError") setChatNotice(error.message);
      if (voiceModeRef.current) {
        toast.error("Expert Intelligence couldn't complete that voice turn. Listening will resume.");
        window.setTimeout(() => {
          if (voiceModeRef.current) beginVoiceCapture();
        }, 900);
      }
      if (error.name !== "AbortError") void queryClient.invalidateQueries({ queryKey: ["ai-chats", user?.id] });
    },
  });

  sendRef.current = (variables) => send.mutate(variables);

  const clear = useMutation({
    mutationFn: async () => {
      if (!user) {
        setGuestMessages([]);
        return;
      }
      const activeThreadId = threadId ?? crypto.randomUUID();
      if (!threadId) setThreadId(activeThreadId);
      const [messagesDelete, metadataDelete] = await Promise.all([
        supabase.from("ai_chats").delete().eq("user_id", user.id).eq("thread_id", activeThreadId),
        supabase.from("ai_chat_thread_metadata").delete().eq("user_id", user.id).eq("thread_id", activeThreadId),
      ]);
      if (messagesDelete.error) throw messagesDelete.error;
      if (metadataDelete.error) throw metadataDelete.error;
    },
    onSuccess: () => {
      toast.success("Chat cleared");
      void queryClient.invalidateQueries({ queryKey: ["ai-chats", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user?.id] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const deleteThread = useMutation({
    mutationFn: async (targetThreadId: string) => {
      if (!user) return;
      const [messagesDelete, metadataDelete] = await Promise.all([
        supabase.from("ai_chats").delete().eq("user_id", user.id).eq("thread_id", targetThreadId),
        supabase.from("ai_chat_thread_metadata").delete().eq("user_id", user.id).eq("thread_id", targetThreadId),
      ]);
      if (messagesDelete.error) throw messagesDelete.error;
      if (metadataDelete.error) throw metadataDelete.error;
      return targetThreadId;
    },
    onSuccess: (deletedThreadId) => {
      if (deletedThreadId === threadId) newChat();
      void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["ai-chats", user?.id] });
      toast.success("Conversation deleted");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const updateThreadMetadata = useMutation({
    mutationFn: async (input: {
      threadId: string;
      patch: { title?: string; is_pinned?: boolean; is_archived?: boolean };
    }) => {
      if (!user) throw new Error("Sign in to organize saved conversations.");
      const { error } = await supabase.from("ai_chat_thread_metadata").upsert({
        user_id: user.id,
        thread_id: input.threadId,
        ...input.patch,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,thread_id" });
      if (error) throw error;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user?.id] }),
    onError: (error: Error) => toast.error(error.message),
  });

  const handleFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const includesPdf = Array.from(files).some((file) => file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"));
    const loadingToast = includesPdf ? toast.loading("Reading PDF pages and checking for scanned text...") : undefined;
    try {
      const next = await Promise.all(Array.from(files).slice(0, 3).map(loadFileForAi));
      setAttachments((current) => {
        const combined = [...current, ...next].slice(0, 3);
        if (
          combined.reduce(
            (total, item) => total + (item.dataUrl?.length ?? item.text?.length ?? 0),
            0,
          ) > 4_300_000
        ) {
          toast.error("Attachments must stay under 4 MB in total.");
          return current;
        }
        return combined;
      });
      if (loadingToast !== undefined) toast.success("PDF text is ready. Ask Expert Intelligence about its contents.", { id: loadingToast });
    } catch (error) {
      if (loadingToast !== undefined) toast.error(error instanceof Error ? error.message : "Could not read that PDF.", { id: loadingToast });
      else toast.error(error instanceof Error ? error.message : "Could not load that attachment.");
    }
  };

  const chatIsFull = !user && messages.length >= 50 && !chatLimitUnlocked;
  const guestCreditsExhausted = !user && guestCredits <= 0;

  function getSpeechRecognitionConstructor() {
    const speechWindow = window as Window & {
      SpeechRecognition?: BrowserSpeechRecognitionConstructor;
      webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
    };
    return speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
  }

  async function prepareOnDeviceSpeechRecognition(
    SpeechRecognitionApi: BrowserSpeechRecognitionConstructor,
  ): Promise<boolean> {
    if (!SpeechRecognitionApi.available || !SpeechRecognitionApi.install) return false;
    const language = navigator.language || "en-US";
    const options = { langs: [language], processLocally: true as const, quality: "dictation" as const };
    try {
      const availability = await SpeechRecognitionApi.available(options);
      if (availability === "available") return true;
      if (availability === "downloadable" || availability === "downloading") {
        toast.message("Preparing private, on-device speech recognition. The language pack downloads once.");
        const installed = await SpeechRecognitionApi.install(options);
        if (installed) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function stopVoiceConversation(message?: string) {
    voiceModeRef.current = false;
    setIsVoiceMode(false);
    if (voicePauseTimerRef.current !== null) {
      window.clearTimeout(voicePauseTimerRef.current);
      voicePauseTimerRef.current = null;
    }
    const activeRecognition = recognitionRef.current;
    recognitionRef.current = null;
    activeRecognition?.stop();
    voiceTranscriptRef.current = "";
    setIsListening(false);
    setIsSpeaking(false);
    voiceSpeechQueueRef.current = [];
    voiceSpeechBufferRef.current = "";
    voiceStreamFinishedRef.current = true;
    voiceSpeechActiveRef.current = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (message) toast.message(message);
  }

  async function beginVoiceCapture() {
    // Never reopen the microphone while Expert Intelligence audio is playing or queued.
    if (!voiceModeRef.current || recognitionRef.current || voiceGeneratingRef.current ||
      voiceCaptureSuppressedRef.current || voiceSpeechActiveRef.current ||
      voiceSpeechQueueRef.current.length > 0 ||
      ("speechSynthesis" in window && window.speechSynthesis.speaking)) return;
    const SpeechRecognitionApi = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionApi) {
      stopVoiceConversation();
      toast.error("This browser does not support on-device speech recognition. Text chat is still available.");
      return;
    }
    if (voiceLocalPreparingRef.current) return;
    voiceLocalPreparingRef.current = true;
    const localReady = await prepareOnDeviceSpeechRecognition(SpeechRecognitionApi);
    voiceLocalPreparingRef.current = false;
    if (!localReady) {
      stopVoiceConversation();
      toast.error("On-device speech recognition is unavailable for your browser language. No microphone audio was sent to a remote transcription service.");
      return;
    }
    if (!voiceModeRef.current) return;
    const recognition = new SpeechRecognitionApi();
    recognition.processLocally = true;
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.onstart = () => setIsListening(true);
    recognition.onresult = (event) => {
      // Ignore acoustic echo if the browser delivers a late mic event during TTS.
      if (voiceSpeechActiveRef.current || ("speechSynthesis" in window && window.speechSynthesis.speaking)) return;
      let finalTranscript = "";
      let interimTranscript = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result) continue;
        const transcript = result[0]?.transcript?.trim();
        if (!transcript) continue;
        if (result.isFinal) finalTranscript += (finalTranscript ? " " : "") + transcript;
        else interimTranscript += (interimTranscript ? " " : "") + transcript;
      }
      if (finalTranscript) {
        voiceTranscriptRef.current = (voiceTranscriptRef.current + " " + finalTranscript).trim();
        setInput(voiceTranscriptRef.current);
        // End the current listening turn after a natural pause, not after every browser phrase.
        if (voicePauseTimerRef.current !== null) window.clearTimeout(voicePauseTimerRef.current);
        voicePauseTimerRef.current = window.setTimeout(() => {
          voicePauseTimerRef.current = null;
          if (voiceModeRef.current && !voiceGeneratingRef.current) recognitionRef.current?.stop();
        }, 1250);
      } else if (interimTranscript) {
        setInput((voiceTranscriptRef.current + " " + interimTranscript).trim());
      }
    };
    recognition.onerror = (event) => {
      setIsListening(false);
      if (event.error === "not-allowed" || event.error === "service-not-allowed" || event.error === "audio-capture") {
        stopVoiceConversation();
        toast.error(event.error === "audio-capture"
          ? "No microphone was detected. Connect or enable a microphone and try again."
          : "Microphone access was blocked. Allow microphone access for this site in your browser settings.");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        toast.error("Voice recognition error: " + event.error);
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (voicePauseTimerRef.current !== null) {
        window.clearTimeout(voicePauseTimerRef.current);
        voicePauseTimerRef.current = null;
      }
      setIsListening(false);
      if (!voiceModeRef.current || voiceCaptureSuppressedRef.current || voiceGeneratingRef.current) return;
      // Speech recognition can end as playback starts. Discard anything captured
      // during playback instead of sending Expert Intelligence's own spoken words back to it.
      if (voiceSpeechActiveRef.current || ("speechSynthesis" in window && window.speechSynthesis.speaking)) {
        voiceTranscriptRef.current = "";
        return;
      }
      const transcript = voiceTranscriptRef.current.trim();
      if (transcript) {
        voiceTranscriptRef.current = "";
        setInput("");
        sendRef.current({ prompt: transcript });
      } else {
        window.setTimeout(() => {
          if (voiceModeRef.current && !voiceCaptureSuppressedRef.current && !voiceGeneratingRef.current) beginVoiceCapture();
        }, 500);
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      window.setTimeout(() => {
        if (voiceModeRef.current) beginVoiceCapture();
      }, 700);
    }
  }

  function toggleVoiceMode() {
    if (voiceModeRef.current) {
      stopVoiceConversation("Voice conversation stopped.");
      return;
    }
    if (send.isPending) {
      toast.message("Wait for the current AI response to finish before starting voice chat.");
      return;
    }
    if (!getSpeechRecognitionConstructor()) {
      toast.error("This browser does not support on-device speech recognition. Text chat is still available.");
      return;
    }
    voiceTranscriptRef.current = "";
    voiceCaptureSuppressedRef.current = false;
    voiceModeRef.current = true;
    setIsVoiceMode(true);
    beginVoiceCapture();
    toast.success("Preparing private voice chat. Speak when the microphone indicator appears.");
  }

  async function startVoiceInput() {
    if (recognitionRef.current) {
      const activeRecognition = recognitionRef.current;
      recognitionRef.current = null;
      activeRecognition.stop();
      setIsListening(false);
      return;
    }
    const SpeechRecognitionApi = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionApi) {
      toast.error("This browser does not support on-device speech recognition. Text input is still available.");
      return;
    }
    if (voiceLocalPreparingRef.current) return;
    voiceLocalPreparingRef.current = true;
    const localReady = await prepareOnDeviceSpeechRecognition(SpeechRecognitionApi);
    voiceLocalPreparingRef.current = false;
    if (!localReady) {
      toast.error("On-device speech recognition is unavailable for your browser language. Microphone audio was not sent to a remote transcription service.");
      return;
    }
    const recognition = new SpeechRecognitionApi();
    recognition.processLocally = true;
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    voiceInputBaseRef.current = input.trim();
    recognition.onstart = () => setIsListening(true);
    recognition.onresult = (event) => {
      const finalParts: string[] = [];
      const interimParts: string[] = [];
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result) continue;
        const transcript = result[0]?.transcript?.trim();
        if (!transcript) continue;
        (result.isFinal ? finalParts : interimParts).push(transcript);
      }
      const recognized = [...finalParts, ...interimParts].join(" ").trim();
      if (recognized) {
        const base = voiceInputBaseRef.current;
        setInput((base ? base + " " : "") + recognized);
      }
    };
    recognition.onerror = (event) => {
      setIsListening(false);
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (event.error !== "no-speech" && event.error !== "aborted") {
        toast.error(event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "Microphone access was blocked. Allow microphone access for this site in browser settings."
          : event.error === "audio-capture"
            ? "No microphone was detected. Connect or enable a microphone and try again."
            : "Voice typing error: " + event.error);
      }
    };
    recognition.onend = () => {
      setIsListening(false);
      if (recognitionRef.current === recognition) recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      toast.error("Could not start voice typing. Check microphone permissions and try again.");
    }
  }

  function speakResponse(content: string) {
    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      if (voiceModeRef.current) {
        stopVoiceConversation();
        toast.error("Spoken replies are not supported in this browser.");
      } else toast.error("Read aloud is not supported in this browser.");
      return;
    }
    if (recognitionRef.current) {
      const activeRecognition = recognitionRef.current;
      recognitionRef.current = null;
      activeRecognition.stop();
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(content);
    utterance.lang = navigator.language || "en-US";
    utterance.rate = 1;
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => {
      setIsSpeaking(false);
      if (voiceModeRef.current) window.setTimeout(() => beginVoiceCapture(), 250);
    };
    utterance.onerror = (event) => {
      setIsSpeaking(false);
      if (voiceModeRef.current) {
        stopVoiceConversation();
        toast.error("Could not play the AI voice reply: " + event.error);
      } else toast.error("Could not play this response aloud.");
    };
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(utterance);
  }

  function exportConversation() {
    if (!messages.length) {
      toast.message("There are no messages to export yet.");
      return;
    }
    const markdown = [
      "# Expert Intelligence conversation",
      "",
      ...messages.map((message) => (message.role === "user" ? "## You" : "## Expert Intelligence") + "\n\n" + message.content),
    ].join("\n\n---\n\n");
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "expertai-conversation-" + new Date().toISOString().slice(0, 10) + ".md";
    link.click();
    URL.revokeObjectURL(url);
  }

  function submit() {
    if (guestCreditsExhausted) {
      setChatNotice("You've reached the guest message limit. Sign in to use unlimited Expert Intelligence chat.");
      return;
    }
    if (chatIsFull) {
      setChatNotice("This guest conversation is full. Sign in to continue with unlimited Expert Intelligence chat.");
      return;
    }
    const prompt = input.trim();
    if (!prompt && attachments.length === 0) return;
    if (send.isPending) return;
    setInput("");
    if (editingMessageId) {
      const editedIndex = messages.findIndex((message) => message.id === editingMessageId);
      if (editedIndex >= 0) {
        send.mutate({
          prompt: prompt || "Review the uploaded files and analyze them.",
          historyOverride: messages.slice(0, editedIndex).map((message) => ({ role: message.role, content: message.content })),
          saveUserMessage: false,
          editMessageId: editingMessageId,
        });
        return;
      }
      setEditingMessageId(null);
    }
    send.mutate({ prompt: prompt || "Review the uploaded files and analyze them." });
  }

  function continueChatting() {
    setChatLimitUnlocked(true);
    if (threadId) {
      try { window.localStorage.setItem("experts-team:chat-unlocked:" + threadId, "1"); } catch { /* Current session remains unlocked. */ }
    }
    toast.success("Chat limit lifted. Continue in this conversation.");
  }

  async function branchConversationAt(messageIndex: number) {
    if (!user || isBranching) return;
    const branchMessages = messages.slice(0, messageIndex + 1);
    if (!branchMessages.length) return;
    setIsBranching(true);
    const nextThreadId = crypto.randomUUID();
    try {
      const { error } = await supabase.from("ai_chats").insert(
        branchMessages.map((message) => ({
          user_id: user.id,
          thread_id: nextThreadId,
          role: message.role,
          content: message.content,
        })),
      );
      if (error) throw error;
      setThreadId(nextThreadId);
      setOptimisticMessages([]);
      setAttachments([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ai-chats", user.id] }),
        queryClient.invalidateQueries({ queryKey: ["ai-chat-threads", user.id] }),
      ]);
      toast.success("Conversation branched. Your original chat is unchanged.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create this conversation branch.");
    } finally {
      setIsBranching(false);
    }
  }

  function newChat() {
    setAttachments([]);
    setInput("");
    setEditingMessageId(null);
    setShowArchivedThreads(false);
    setChatLimitUnlocked(false);
    if (user) {
      setThreadId(crypto.randomUUID());
      void queryClient.invalidateQueries({ queryKey: ["ai-chats", user.id] });
    } else {
      setGuestMessages([]);
    }
  }

  return (
    <div
      className="expert-chat-shell relative flex h-full min-h-0 w-full overflow-hidden bg-transparent"
      onDragOver={(event) => {
        event.preventDefault();
        setIsDraggingFiles(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggingFiles(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsDraggingFiles(false);
        void handleFiles(event.dataTransfer.files);
      }}
    >
      {isDraggingFiles && (
        <div className="pointer-events-none absolute inset-3 z-50 grid place-items-center rounded-2xl border-2 border-dashed border-primary bg-background/90 text-center shadow-2xl">
          <div>
            <Paperclip className="mx-auto mb-2 h-8 w-8 text-primary" />
            <p className="font-semibold">Drop files to attach</p>
            <p className="mt-1 text-xs text-muted-foreground">Images, text, PDF, DOCX, PPTX and XLSX</p>
          </div>
        </div>
      )}
      {attachmentPreview && (
        <Dialog open={Boolean(attachmentPreview)} onOpenChange={(open) => { if (!open) setAttachmentPreview(null); }}>
          <DialogContent className="max-h-[85vh] max-w-3xl overflow-hidden border-[#26364b] bg-[#101a29] text-slate-100">
            <DialogHeader><DialogTitle className="truncate">{attachmentPreview.name}</DialogTitle><DialogDescription>Attachment preview · {attachmentPreview.mimeType}</DialogDescription></DialogHeader>
            <div className="max-h-[65vh] overflow-auto rounded-lg border border-[#26364b] bg-[#0b111b] p-3">
              {attachmentPreview.dataUrl && attachmentPreview.mimeType.startsWith("image/") ? <img src={attachmentPreview.dataUrl} alt={attachmentPreview.name} className="mx-auto max-h-[58vh] max-w-full object-contain" /> : attachmentPreview.text ? <pre className="whitespace-pre-wrap break-words text-xs leading-6 text-slate-200">{attachmentPreview.text.slice(0, 50000)}</pre> : <p className="text-sm text-slate-400">A visual preview is not available for this file type, but its extracted contents can still be used in your conversation.</p>}
            </div>
          </DialogContent>
        </Dialog>
      )}
      {artifactPreview && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-[#080d16]/95 p-3 backdrop-blur-md sm:p-6" role="dialog" aria-modal="true" aria-label="Interactive artifact preview">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 rounded-t-xl border border-[#26364b] bg-[#101a29] px-4 py-3">
            <div className="min-w-0"><p className="text-sm font-semibold text-white">Interactive preview</p><p className="text-[11px] text-slate-400">{artifactPreview.language.toUpperCase()} · isolated sandbox</p></div>
            <div className="flex items-center gap-1 rounded-lg border border-[#26364b] bg-[#0b111b] p-1"><Button type="button" size="sm" variant={artifactTab === "preview" ? "secondary" : "ghost"} className="h-7 px-2 text-xs" onClick={() => setArtifactTab("preview")}>Preview</Button><Button type="button" size="sm" variant={artifactTab === "code" ? "secondary" : "ghost"} className="h-7 px-2 text-xs" onClick={() => setArtifactTab("code")}>Code</Button></div>
            <div className="flex shrink-0 items-center gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => {
                const isSvg = artifactPreview.language === "svg";
                const exportContent = artifactPreview.language === "mermaid"
                  ? buildArtifactPreviewDocument(artifactPreview.code, artifactPreview.language)
                  : artifactPreview.code;
                const blob = new Blob([exportContent], { type: isSvg ? "image/svg+xml;charset=utf-8" : "text/html;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = isSvg ? "expert-intelligence-artifact.svg" : "expert-intelligence-artifact.html";
                link.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}><Download className="mr-1.5 h-4 w-4" /> Export</Button>
              <Button type="button" size="icon" variant="ghost" aria-label="Close preview" onClick={() => setArtifactPreview(null)}><X className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="mx-auto min-h-0 w-full max-w-6xl flex-1 overflow-hidden rounded-b-xl border-x border-b border-[#26364b] bg-white">
            {artifactTab === "preview" ? <iframe title="Generated interactive artifact" className="h-full w-full border-0" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={buildArtifactPreviewDocument(artifactPreview.code, artifactPreview.language)} /> : <div className="h-full overflow-auto bg-[#0b111b]"><CodeMirror value={artifactPreview.code} height="100%" theme={oneDark} editable basicSetup={{ lineNumbers: true, foldGutter: true }} onChange={(code) => setArtifactPreview((current) => current ? { ...current, code } : current)} extensions={artifactPreview.language === "html" || artifactPreview.language === "svg" ? [html()] : artifactPreview.language === "css" ? [css()] : artifactPreview.language === "json" ? [json()] : ["js", "jsx", "ts", "tsx", "react"].includes(artifactPreview.language) ? [javascript({ jsx: true, typescript: artifactPreview.language === "ts" || artifactPreview.language === "tsx" })] : []} className="h-full text-xs [&_.cm-editor]:min-h-full [&_.cm-editor]:bg-[#0b111b] [&_.cm-gutters]:bg-[#0b111b]" /></div>}
          </div>
        </div>
      )}
      <style>{`@keyframes expertai-character-fade { from { opacity: 0; } to { opacity: 1; } }
 .expertai-character-reveal { display: inline; animation: expertai-character-fade 320ms ease-out both; }
.expertai-code-line-reveal { display: block; animation: expertai-character-fade 320ms ease-out both; }
@media (prefers-reduced-motion: reduce) { .expertai-character-reveal, .expertai-code-line-reveal { animation: none !important; } }
.expert-chat-messages { overflow-anchor: auto; scrollbar-gutter: stable; }
.expert-chat-messages pre { max-width: 100%; }
.expert-chat-shell { background: transparent; color: #e8eef8; }
.expert-chat-panel { border: 0; border-radius: 0; background: rgba(11,17,27,.72); box-shadow: none; backdrop-filter: blur(10px); }
.expert-chat-shell aside { width: 248px; background: #0b111b; border-color: #1c293a; }
.expert-chat-shell aside > div:first-child { min-height: 64px; padding-inline: 18px; border-color: #1c293a; }
.expert-chat-shell aside input { height: 38px; border-radius: 11px; border-color: #243247; background: #101a29; color: #e8eef8; }
.expert-chat-header { min-height: 56px; padding: 8px 14px; border-color: #1c293a; background: rgba(11,17,27,.96); }
.expert-chat-header p { color: #f1f5fb; }
.expert-chat-messages { padding: 30px clamp(16px, 5vw, 76px); scroll-padding-bottom: 32px; }
.expert-chat-messages > * { width: 100%; max-width: 1160px; margin-inline: auto; }
.expert-chat-message-wrap { width: 100%; max-width: min(96%, 1160px); }
.expert-chat-message { padding: 14px 17px; border-radius: 18px; line-height: 1.75; box-shadow: 0 8px 28px rgba(0,0,0,.12); }
.expert-chat-message[data-role="user"] { border: 1px solid rgba(83,145,230,.22); background: #172b46; color: #eff6ff; border-bottom-right-radius: 6px; }
.expert-chat-message[data-role="ai"] { border: 1px solid #202d40; background: #111a27; color: #dce6f3; border-bottom-left-radius: 6px; }
.expert-chat-composer { padding: 12px clamp(12px, 4vw, 48px) 14px; border-color: #1c293a; background: linear-gradient(180deg, rgba(11,17,27,.96), #0b111b 35%); }
.expert-chat-composer > div { max-width: 1160px; margin-inline: auto; }
 .expert-chat-composer textarea { min-height: 52px; max-height: 180px; color: #f3f7fc; font-size: 14px; line-height: 1.6; }
.expert-chat-composer textarea:focus { border-color: transparent; box-shadow: none; }
.expert-chat-composer button { transition: transform .16s ease, background .16s ease, border-color .16s ease; }
.expert-chat-composer button:active { transform: scale(.96); }
@media (max-width: 767px) { .expert-chat-shell aside { display:flex; } .expert-chat-header { min-height:52px; padding:6px 8px; gap:6px; } .expert-chat-header > div:first-child { gap:5px; } .expert-chat-header > div:last-child { gap:3px; } .expert-chat-header .expert-chat-brand-mark { width:28px; height:28px; } .expert-chat-messages { padding:14px 9px 18px; scroll-padding-bottom:18px; } .expert-chat-message-wrap { max-width:100%; } .expert-chat-message { padding:11px 12px; border-radius:15px; line-height:1.65; } .expert-chat-composer { padding:8px 8px max(9px, env(safe-area-inset-bottom)); } .expert-chat-composer > div { gap:5px; } .expert-chat-composer textarea { min-height:48px; padding:9px 11px; font-size:14px; line-height:1.45; } .expert-chat-composer .composer-tools { flex-wrap:nowrap; gap:2px; padding:5px 6px; } .expert-chat-composer .composer-tools button { height:34px; min-width:32px; } .expert-chat-composer .composer-tools .think-label { display:none; } .expert-chat-composer .composer-tools .send-label { display:inline; } }`}</style>
      {user && !compact && sidebarOpen && <button type="button" aria-label="Close chat sidebar" className="absolute inset-0 z-30 bg-black/45 md:hidden" onClick={() => setSidebarOpen(false)} />}
      {user && !compact && sidebarOpen && (
        <aside className="absolute inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-border/70 bg-card shadow-2xl transition-[width] duration-200 md:relative md:inset-auto md:z-auto md:w-[248px] md:shadow-none">
          <div className="flex items-center justify-between border-b border-border/70 p-3">
            <div className="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <MessageSquare className="h-4 w-4 shrink-0 text-primary" />
              <span className="truncate">Your chats</span>
            </div>
          </div>
          <div className="border-b border-border/70 p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={threadSearch}
                onChange={(event) => setThreadSearch(event.target.value)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <div className="mt-2 flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => setShowArchivedThreads((current) => !current)}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-pressed={showArchivedThreads}
              >
                <Archive className="h-3.5 w-3.5" />
                {showArchivedThreads ? "Back to chats" : "Archived chats"}
              </button>
              <span className="text-[10px] text-muted-foreground">{visibleThreads.length}</span>
            </div>
          </div>
          <div className="border-b border-border/70 px-2 pb-2">
            <select aria-label="Filter conversations by folder" value={folderFilter || "all"} onChange={(event) => setFolderFilter(event.target.value === "all" ? "" : event.target.value)} className="h-8 w-full rounded-md border border-[#243247] bg-[#101a29] px-2 text-xs text-slate-200">
              <option value="all">All folders</option>
              {chatFolders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {visibleThreads.length === 0 && (
              <p className="px-2 py-5 text-xs leading-relaxed text-muted-foreground">
                Your conversations will appear here when you start chatting.
              </p>
            )}
            {visibleThreads.map((thread) => (
              <div
                key={thread.threadId}
                className={`group flex items-center gap-1 rounded-lg ${threadId === thread.threadId ? "bg-primary/10 text-foreground" : "hover:bg-secondary/70"}`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setThreadId(thread.threadId);
                    setAttachments([]);
                  }}
                  className="min-w-0 flex-1 px-3 py-2.5 text-left"
                  title={thread.title}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {thread.isPinned && <Pin className="h-3 w-3 shrink-0 text-primary" />}
                    <span className="block truncate text-xs font-medium">{thread.title || "New conversation"}</span>
                  </span>
                  <span className="mt-1 block text-[10px] text-muted-foreground">
                    {formatDateOnly(thread.updatedAt)}
                  </span>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="mr-1 h-8 w-8 shrink-0 text-muted-foreground opacity-100 transition md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100"
                      aria-label={`Conversation actions for ${thread.title}`}
                      title="Conversation actions"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem onSelect={async () => {
                      const nextTitle = await promptDialog({ title: "Rename conversation", action: "Save", field: { label: "Name", defaultValue: thread.title, maxLength: 120 } });
                      if (nextTitle === null || !nextTitle.trim()) return;
                      updateThreadMetadata.mutate({ threadId: thread.threadId, patch: { title: nextTitle.trim().slice(0, 120) } });
                    }}>
                      <Pencil className="h-4 w-4" /> Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => updateThreadMetadata.mutate({ threadId: thread.threadId, patch: { is_pinned: !thread.isPinned } })}>
                      <Pin className="h-4 w-4" /> {thread.isPinned ? "Unpin" : "Pin"}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => updateThreadMetadata.mutate({ threadId: thread.threadId, patch: { is_archived: !thread.isArchived } })}>
                      <Archive className="h-4 w-4" /> {thread.isArchived ? "Unarchive" : "Archive"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={async () => {
                        if (await confirmDialog({ title: "Delete this conversation?", description: "This cannot be undone.", action: "Delete", danger: true })) {
                          deleteThread.mutate(thread.threadId);
                        }
                      }}
                    >
                      <Trash2 className="h-4 w-4" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))}
          </div>
          <div className="border-t border-border/70 p-3 text-[11px] text-muted-foreground">
            Private conversations · saved to your account
          </div>
        </aside>
      )}
      <Card className="expert-chat-panel glow-panel flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="expert-chat-header flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {user && !compact && (
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => setSidebarOpen((open) => !open)} aria-label={sidebarOpen ? "Collapse chat sidebar" : "Expand chat sidebar"} title={sidebarOpen ? "Collapse sidebar" : "Show sidebar"}>
                <PanelLeft className="h-4 w-4" />
              </Button>
            )}
            <a href="/" aria-label="ExpertsTeam home" title="ExpertsTeam home" className="expert-chat-brand-mark grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/15">
              <img src="/logo.svg?v=20261228-1" alt="" className="h-7 w-7 object-contain" />
            </a>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold tracking-tight sm:text-sm">Expert Intelligence</p>
              {isVoiceMode && (
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-medium text-primary" role="status" aria-live="polite">
                  {isListening ? "Listening to you…" : send.isPending ? "Thinking…" : isSpeaking ? "Speaking…" : "Voice chat active"}
                </p>
              )}
              {!user && (
                <p className="text-xs font-medium text-blue-300">{guestCredits} free messages</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <Button type="button" variant="ghost" size="sm" className="hidden h-8 px-2 text-xs sm:inline-flex" onClick={() => window.location.assign("/")}>Home</Button>
            <Button type="button" variant="outline" size="sm" className="hidden h-8 gap-1.5 px-2 text-xs sm:inline-flex" onClick={() => window.location.assign("/devstudio")}><Code2 className="h-3.5 w-3.5"/><span className="hidden xs:inline sm:inline">DevStudio</span></Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Export conversation"
              title="Export conversation as Markdown"
              onClick={exportConversation}
              disabled={messages.length === 0}
            >
              <Download className="h-4 w-4" />
            </Button>
            {onMinimize && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Minimize Expert Intelligence"
                title="Minimize Expert Intelligence"
                onClick={onMinimize}
              >
                <Minimize2 className="h-4 w-4" />
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={newChat} disabled={send.isPending}>
              New chat
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Conversation options" title="Conversation options" disabled={send.isPending}>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={exportConversation} disabled={messages.length === 0}>
                  <Download className="h-4 w-4" /> Export conversation
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={async () => {
                  if (await confirmDialog({ title: "Clear every message in this conversation?", description: "This cannot be undone.", action: "Clear", danger: true })) clear.mutate();
                }} disabled={clear.isPending}>
                  <Trash2 className="h-4 w-4" /> Clear conversation
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <Dialog open={welcomePromptOpen && !user} onOpenChange={setWelcomePromptOpen}>
          <DialogContent className="max-w-sm border-[#26364b] bg-[#101a29] text-slate-100">
            <DialogHeader>
              <DialogTitle>Welcome to Expert Intelligence</DialogTitle>
              <DialogDescription>Sign in or create an account to keep your chats. You can also continue as a guest.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Button onClick={() => window.location.assign("/auth?next=%2Fchat&mode=signup")}>Create account</Button>
              <Button variant="outline" onClick={() => window.location.assign("/auth?next=%2Fchat&mode=signin")}>Sign in</Button>
              <Button variant="ghost" onClick={() => setWelcomePromptOpen(false)}>Continue as a guest</Button>
            </div>
          </DialogContent>
        </Dialog>
        <ChatWorkspaceControls user={user ? { id: user.id, email: user.email ?? "" } : null} threadId={threadId} messages={messages} onContextChange={setChatContext} responseMode={responseMode} onResponseModeChange={setResponseMode} />
        <div ref={messagesContainerRef} onScroll={(event) => { const element = event.currentTarget; shouldFollowChatRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 120; }} className="expert-chat-messages min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          {chatNotice && (
            <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              {chatNotice}
              {!user && /limit|full/i.test(chatNotice) && (
                <button type="button" className="ml-2 font-semibold text-primary underline" onClick={() => window.location.assign("/auth?next=%2Fchat")}>
                  Sign in for unlimited chat
                </button>
              )}
            </div>
          )}
          {messagesError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
            >
              <p className="text-sm text-destructive">
                Could not load your saved messages. Check the database migration, then try again.
              </p>
              <Button size="sm" variant="outline" onClick={() => void refetchMessages()}>
                Retry
              </Button>
            </div>
          )}
          {messages.length === 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                "Show me how to use DevStudio step by step",
                "Explore the features available on ExpertsTeam",
                "Help me understand a coding concept",
                "Research the latest tools for my project",
              ].map((idea) => (
                <button
                  key={idea}
                  onClick={() => setInput(idea)}
                  className="animate-rise rounded-lg border border-border bg-secondary/60 p-3 text-left text-sm transition-colors hover:border-primary/60"
                >
                  {idea}
                </button>
              ))}
            </div>
          )}
          {messages.map((message, messageIndex) => (
            <div
              key={message.id}
              className={`flex gap-2 ${message.role === "user" ? "justify-end" : "justify-start"}`}
            >
              {message.role !== "user" && (
                <span className="mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/15">
                  <Bot className="h-3.5 w-3.5 text-primary" />
                </span>
              )}
              <div className="expert-chat-message-wrap max-w-full min-w-0">
                <div
                  className={`expert-chat-message rounded-2xl px-4 py-2 ${
                    message.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-secondary"
                  }`}
                  data-role={message.role}
                >
                  <MessageBody content={message.content} animateCharacters={message.role === "ai" && message.id === animatedMessageId} onPreviewArtifact={(code, language) => { setArtifactPreview({ code, language }); setArtifactTab("preview"); }} />
                  {message.role === "ai" && extractMarkdownSources(message.content).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border/50 pt-2">
                      {extractMarkdownSources(message.content).map((source) => (
                        <a
                          key={source.url}
                          href={source.url}
                          target="_blank"
                          rel="noreferrer"
                          title={source.url}
                          className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/20 bg-primary/5 px-2.5 py-1 text-[10px] text-primary transition hover:border-primary/50 hover:bg-primary/10"
                        >
                          <Globe className="h-3 w-3 shrink-0" />
                          <span className="max-w-48 truncate">{source.title}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <div className={`mt-1 flex items-center gap-1 px-1 ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                  {message.role === "ai" ? (
                    <>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-muted-foreground"
                      title="Copy response"
                      aria-label="Copy response"
                      onClick={() => {
                        void navigator.clipboard.writeText(message.content)
                          .then(() => toast.success("Response copied"))
                          .catch(() => toast.error("Could not copy this response"));
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    {user && (
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground" title="Branch conversation from this response" aria-label="Branch conversation from this response" disabled={isBranching || send.isPending} onClick={() => void branchConversationAt(messageIndex)}>
                        <GitBranch className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-muted-foreground"
                      title="Read response aloud"
                      aria-label="Read response aloud"
                      onClick={() => speakResponse(message.content)}
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </Button>
                    <ChatMessageFeedback userId={user?.id} messageId={message.id} threadId={message.thread_id ?? threadId ?? undefined} />
                    {messageIndex === messages.length - 1 && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-muted-foreground"
                        title="Regenerate response"
                        aria-label="Regenerate response"
                        disabled={send.isPending}
                        onClick={() => {
                          let priorUserIndex = -1;
                          for (let index = messageIndex - 1; index >= 0; index -= 1) {
                            if (messages[index]?.role === "user") {
                              priorUserIndex = index;
                              break;
                            }
                          }
                          if (priorUserIndex < 0) return;
                          const priorUser = messages[priorUserIndex];
                          if (!priorUser) return;
                          send.mutate({
                            prompt: priorUser.content,
                            historyOverride: messages.slice(0, priorUserIndex),
                            saveUserMessage: false,
                          });
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    </>
                  ) : (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-muted-foreground"
                      title="Edit message"
                      aria-label="Edit message"
                      onClick={() => {
                        setInput(message.content);
                        setEditingMessageId(message.id);
                        toast.message("Editing this message will replace it and regenerate the conversation from here.");
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
              {message.role === "user" && (
                <span className="mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-secondary">
                  <User className="h-3.5 w-3.5" />
                </span>
              )}
            </div>
          ))}
          {send.isPending && (
            <div className="flex justify-start gap-2">
              <span className="mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/15">
                <Bot className="h-3.5 w-3.5 text-primary" />
              </span>
              <div className="w-full max-w-[1160px] rounded-2xl border border-border bg-secondary px-4 py-2">
                {streamingReply ? (
                  <MessageBody content={streamingReply} streaming onPreviewArtifact={(code, language) => setArtifactPreview({ code, language })} />
                ) : (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" /> Expert Intelligence is thinking…
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="expert-chat-composer border-t border-border/70 p-3">
          {editingMessageId && (
            <div className="mb-2 flex items-center justify-between rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
              <span>Editing a previous message — later replies will be replaced.</span>
              <Button type="button" size="sm" variant="ghost" className="h-6 px-2" onClick={() => { setEditingMessageId(null); setInput(""); }}>
                <X className="mr-1 h-3 w-3" /> Cancel
              </Button>
            </div>
          )}
          {guestCreditsExhausted && (
            <div
              role="status"
              className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
            >
              You've reached your guest message limit. Sign in to use unlimited chat.{" "}
              <button
                type="button"
                className="ml-2 font-semibold text-primary underline"
                onClick={() => window.location.assign("/auth?next=%2Fchat")}
              >
                Sign in / Create account
              </button>
            </div>
          )}
          {chatIsFull && (
            <div
              role="status"
              className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
            >
              <span>This chat has reached its message limit. Your conversation is saved.</span>
              <Button size="sm" onClick={continueChatting}>Continue chatting</Button>
            </div>
          )}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((attachment) => (
                <span
                  key={`${attachment.name}-${attachment.size ?? 0}`}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/70 px-2 py-1 text-xs"
                >
                  {attachment.dataUrl && attachment.mimeType?.startsWith("image/") ? (
                    <img src={attachment.dataUrl} alt="" className="h-6 w-6 rounded object-cover" />
                  ) : (
                    <Paperclip className="h-3 w-3 text-muted-foreground" />
                  )}
                  <button type="button" className="max-w-48 truncate text-left hover:text-primary" onClick={() => setAttachmentPreview(attachment)} title="Preview attachment">{attachment.name}</button>
                  <button
                    type="button"
                    aria-label={`Remove ${attachment.name}`}
                    onClick={() =>
                      setAttachments((current) =>
                        current.filter((item) => item.name !== attachment.name),
                      )
                    }
                    className="ml-1 text-muted-foreground hover:text-foreground"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {thinkingMode && <p className="mb-2 flex items-center gap-2 text-[11px] text-primary"><Brain className="h-3.5 w-3.5" /> Deeper analysis enabled</p>}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.txt,.md,.json,.csv,.js,.ts,.tsx,.jsx,.html,.css,.sql,.yaml,.yml,.xml,.pdf,.docx,.pptx,.xlsx"
            className="hidden"
            onChange={(event) => {
              void handleFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <div className="w-full rounded-2xl border border-[#26364b] bg-[#111b2a] shadow-[0_12px_36px_rgba(0,0,0,.22)] transition-colors focus-within:border-[#4b8ee8] focus-within:shadow-[0_0_0_3px_rgba(59,130,246,.12)]">
            <Textarea
              ref={composerTextareaRef}
              value={input}
              rows={1}
              aria-label="Message to Expert Intelligence"
              placeholder="Ask Expert Intelligence anything…"
              onChange={(event) => setInput(event.target.value)}
              disabled={chatIsFull || guestCreditsExhausted}
              onKeyDownCapture={(event) => {
                // Capture Enter before parent composer/shortcut handlers can consume it.
                if ((event.key === "Enter" || event.code === "NumpadEnter") &&
                    !event.shiftKey && event.nativeEvent.isComposing !== true) {
                  event.preventDefault();
                  event.stopPropagation();
                  submit();
                }
              }}
              className="min-h-[52px] max-h-[180px] w-full resize-none overflow-y-hidden border-0 bg-transparent px-4 py-3 text-sm leading-6 shadow-none focus-visible:ring-0"
            />
            <div className="composer-tools flex flex-wrap items-center gap-1.5 border-t border-[#26364b]/80 px-2.5 py-2">
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground" onClick={() => fileInputRef.current?.click()} aria-label="Attach files" title="Attach files">
                <Paperclip className="h-4 w-4" />
              </Button>

              <Button
                type="button"
                variant={thinkingMode ? "default" : "ghost"}
                size="sm"
                onClick={() => setThinkingMode((current) => !current)}
                aria-pressed={thinkingMode}
                aria-label={thinkingMode ? "Turn deeper analysis off" : "Think more deeply about this message"}
                title="Use deeper analysis"
                className={thinkingMode ? "h-8 shrink-0 gap-1.5 bg-primary px-2.5 text-xs text-primary-foreground" : "h-8 shrink-0 gap-1.5 px-2.5 text-xs text-muted-foreground"}
              >
                <Brain className="h-4 w-4" /><span className="think-label">Think</span>
              </Button>
              <Button type="button" variant={isVoiceMode ? "destructive" : "ghost"} size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" onClick={toggleVoiceMode} aria-label={isVoiceMode ? "Stop voice conversation" : "Start voice conversation"} title={isVoiceMode ? "Stop voice conversation" : "Voice conversation"}>
                {isVoiceMode ? <MicOff className="h-4 w-4" /> : <Headphones className="h-4 w-4" />}
              </Button>
              {!isVoiceMode && (
                <Button type="button" variant={isListening ? "destructive" : "ghost"} size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" onClick={startVoiceInput} aria-label={isListening ? "Stop voice typing" : "Voice typing"} title={isListening ? "Stop voice typing" : "Voice typing"}>
                  {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </Button>
              )}
              <span className="flex-1" />
              {send.isPending ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-8 shrink-0 gap-1.5"
                  onClick={() => {
                    abortControllerRef.current?.abort();
                    void readerRef.current?.cancel().catch(() => undefined);
                    if (streamUpdateTimerRef.current !== null) {
                      window.clearInterval(streamUpdateTimerRef.current);
                      streamUpdateTimerRef.current = null;
                    }
                    voiceSpeechQueueRef.current = [];
                    voiceSpeechBufferRef.current = "";
                    voiceSpeechActiveRef.current = false;
                    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
                    toast.message("Response generation stopped.");
                  }}
                  aria-label="Stop generating"
                  title="Stop generating"
                >
                  <Square className="h-3.5 w-3.5 fill-current" /><span className="text-xs">Stop</span>
                </Button>
              ) : (
                <Button onClick={submit} disabled={chatIsFull || guestCreditsExhausted} size="sm" className="h-8 shrink-0 gap-1.5 px-3" aria-label="Send message">
                  <Send className="h-3.5 w-3.5" /><span className="send-label text-xs">Send</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}

export const ExpertAiChat = ChrisAiChat;
