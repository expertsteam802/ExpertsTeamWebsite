import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { highlightTree, classHighlighter } from "@lezer/highlight";
import { Check, Copy, Download, Eye, Hammer, WrapText } from "lucide-react";
import { toast } from "sonner";

import { codeFileName } from "@/lib/chat-format";
import { parseInline, parseMarkdown, type Block, type Inline } from "@/lib/chat-markdown";

export type CodeActions = {
  onPreview?: (code: string, language: string) => void;
  onBuild?: (code: string, language: string) => void;
};

const PREVIEWABLE = new Set(["html", "svg", "mermaid", "react", "jsx", "tsx"]);
const LANGUAGE_ALIASES: Record<string, string> = {
  react: "jsx",
  bash: "shell",
  sh: "shell",
  zsh: "shell",
  svg: "html",
  vue: "html",
  py: "python",
  rb: "ruby",
  rs: "rust",
  "c#": "cs",
};

function InlineNodes({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.text;
      case "code":
        return (
          <code
            key={index}
            className="break-words rounded-md border border-border/60 bg-background/70 px-1.5 py-0.5 font-mono text-[0.86em]"
          >
            {node.text}
          </code>
        );
      case "strong":
        return (
          <strong key={index} className="font-semibold text-foreground">
            <InlineNodes nodes={node.children} />
          </strong>
        );
      case "em":
        return (
          <em key={index}>
            <InlineNodes nodes={node.children} />
          </em>
        );
      case "strike":
        return (
          <s key={index}>
            <InlineNodes nodes={node.children} />
          </s>
        );
      case "link": {
        const internal = node.url.startsWith("/") && !node.url.startsWith("//");
        return (
          <a
            key={index}
            href={node.url}
            {...(internal ? {} : { target: "_blank", rel: "noreferrer" })}
            className="break-words text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          >
            <InlineNodes nodes={node.children} />
          </a>
        );
      }
    }
  });
}

function Text({ text }: { text: string }) {
  return <InlineNodes nodes={parseInline(text)} />;
}

/** Colour code without mounting an editor for every block. */
function useHighlightedCode(code: string, language: string, enabled: boolean): ReactNode {
  const [nodes, setNodes] = useState<ReactNode>(null);
  useEffect(() => {
    setNodes(null);
    if (!enabled || !language || code.length > 60_000) return;
    let active = true;
    void (async () => {
      const [{ languages }, { LanguageDescription }] = await Promise.all([
        import("@codemirror/language-data"),
        import("@codemirror/language"),
      ]);
      const found = LanguageDescription.matchLanguageName(
        languages,
        LANGUAGE_ALIASES[language] ?? language,
        false,
      );
      if (!found) return;
      const support = await found.load();
      if (!active) return;
      const spans: ReactNode[] = [];
      let cursor = 0;
      highlightTree(support.language.parser.parse(code), classHighlighter, (from, to, classes) => {
        if (from > cursor) spans.push(code.slice(cursor, from));
        spans.push(
          <span key={from} className={classes}>
            {code.slice(from, to)}
          </span>,
        );
        cursor = to;
      });
      if (cursor < code.length) spans.push(code.slice(cursor));
      setNodes(spans);
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [code, language, enabled]);
  return nodes ?? code;
}

const codeButton =
  "inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition hover:bg-secondary hover:text-foreground";

function CodeBlock({
  code,
  language,
  live,
  actions,
}: {
  code: string;
  language: string;
  live: boolean;
  actions: CodeActions;
}) {
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const body = useHighlightedCode(code, language, !live);
  const lines = code.split("\n").length;
  const long = lines > 24 && !live;
  const copy = () =>
    void navigator.clipboard.writeText(code).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      },
      () => toast.error("Could not copy the code."),
    );
  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = codeFileName(language);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="chat-code overflow-hidden rounded-xl border border-border bg-[#0a0f18]">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-card/60 py-1 pl-3 pr-1">
        <span className="truncate font-mono text-[11px] text-muted-foreground">
          {language || "text"}
        </span>
        <div className="flex shrink-0 items-center">
          {!live && PREVIEWABLE.has(language) && actions.onPreview && (
            <button
              type="button"
              className={codeButton + " text-primary"}
              onClick={() => actions.onPreview?.(code, language)}
            >
              <Eye className="h-3.5 w-3.5" /> Preview
            </button>
          )}
          {!live && PREVIEWABLE.has(language) && language !== "mermaid" && actions.onBuild && (
            <button
              type="button"
              className={codeButton}
              title="Continue in DevStudio"
              aria-label="Continue in DevStudio"
              onClick={() => actions.onBuild?.(code, language)}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">DevStudio</span>
            </button>
          )}
          <button
            type="button"
            className={codeButton}
            aria-pressed={wrap}
            aria-label="Wrap long lines"
            title="Wrap long lines"
            onClick={() => setWrap((value) => !value)}
          >
            <WrapText className={"h-3.5 w-3.5" + (wrap ? " text-primary" : "")} />
          </button>
          <button
            type="button"
            className={codeButton}
            aria-label="Download code"
            title="Download code"
            onClick={download}
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button type="button" className={codeButton} aria-label="Copy code" onClick={copy}>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>
      <pre
        tabIndex={0}
        className={
          "overflow-auto p-3 font-mono text-[12.5px] leading-[1.65] text-[#dce6f3] [tab-size:2] " +
          (wrap ? "whitespace-pre-wrap break-words " : "whitespace-pre ") +
          (long && !expanded ? "max-h-[440px]" : "")
        }
      >
        <code>{body}</code>
      </pre>
      {long && (
        <button
          type="button"
          className="w-full border-t border-border/70 py-1.5 text-[11px] text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show less" : "Show all " + lines + " lines"}
        </button>
      )}
    </div>
  );
}

const headingSize = ["text-xl", "text-lg", "text-base", "text-[15px]", "text-sm", "text-sm"];

function Blocks({
  blocks,
  live,
  actions,
}: {
  blocks: Block[];
  live: boolean;
  actions: CodeActions;
}): ReactNode {
  return blocks.map((block, index) => {
    switch (block.type) {
      case "code":
        return (
          <CodeBlock
            key={index}
            code={block.code}
            language={block.language}
            live={live && !block.closed}
            actions={actions}
          />
        );
      case "heading": {
        const Heading = (["h2", "h3", "h4", "h5", "h6", "h6"] as const)[block.level - 1] ?? "h3";
        return (
          <Heading
            key={index}
            className={
              "pt-1 font-semibold leading-snug text-foreground " +
              (headingSize[block.level - 1] ?? "text-base")
            }
          >
            <Text text={block.text} />
          </Heading>
        );
      }
      case "paragraph":
        return (
          <p key={index} className="whitespace-pre-wrap break-words">
            <Text text={block.text} />
          </p>
        );
      case "quote":
        return (
          <blockquote
            key={index}
            className="space-y-2 border-l-2 border-primary/60 pl-3 text-muted-foreground"
          >
            <Blocks blocks={block.blocks} live={live} actions={actions} />
          </blockquote>
        );
      case "rule":
        return <hr key={index} className="border-border" />;
      case "list": {
        const List = block.ordered ? "ol" : "ul";
        return (
          <List
            key={index}
            {...(block.ordered ? { start: block.start } : {})}
            className={
              "space-y-1.5 pl-5 marker:text-muted-foreground " +
              (block.ordered ? "list-decimal" : "list-disc")
            }
          >
            {block.items.map((item, itemIndex) => (
              <li
                key={itemIndex}
                className={
                  "break-words pl-0.5" + (item.checked === undefined ? "" : " -ml-5 list-none")
                }
              >
                {item.checked !== undefined && (
                  <input
                    type="checkbox"
                    checked={item.checked}
                    readOnly
                    tabIndex={-1}
                    aria-label={item.checked ? "Done" : "Not done"}
                    className="mr-2 inline h-3.5 w-3.5 translate-y-0.5 accent-[var(--primary)]"
                  />
                )}
                <span className="whitespace-pre-wrap">
                  <Text text={item.text} />
                </span>
                {item.children.length > 0 && (
                  <div className="mt-1.5 space-y-2">
                    <Blocks blocks={item.children} live={live} actions={actions} />
                  </div>
                )}
              </li>
            ))}
          </List>
        );
      }
      case "table":
        return (
          <div key={index} className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-[13px]">
              <thead className="bg-secondary/60">
                <tr>
                  {block.header.map((cell, cellIndex) => (
                    <th
                      key={cellIndex}
                      style={{ textAlign: block.align[cellIndex] }}
                      className="border-b border-border px-3 py-2 font-semibold"
                    >
                      <Text text={cell} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="border-b border-border/60 last:border-0">
                    {block.header.map((_, cellIndex) => (
                      <td
                        key={cellIndex}
                        style={{ textAlign: block.align[cellIndex] }}
                        className="px-3 py-2 align-top"
                      >
                        <Text text={row[cellIndex] ?? ""} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export const ChatMarkdown = memo(function ChatMarkdown({
  content,
  live = false,
  actions = {},
}: {
  content: string;
  live?: boolean;
  actions?: CodeActions;
}) {
  const blocks = useMemo(() => parseMarkdown(content), [content]);
  return (
    <div className="min-w-0 space-y-3 text-[14.5px] leading-7">
      <Blocks blocks={blocks} live={live} actions={actions} />
    </div>
  );
});
