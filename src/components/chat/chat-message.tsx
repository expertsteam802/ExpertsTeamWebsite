import { memo, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  GitBranch,
  Globe,
  Pencil,
  RefreshCw,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
} from "lucide-react";
import { toast } from "sonner";

import { ChatMarkdown, type CodeActions } from "@/components/chat/chat-markdown-view";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { splitAttachments } from "@/lib/chat-format";
import { collectLinks } from "@/lib/chat-markdown";
import type { ChatSource } from "@/lib/chat-stream";

export type ChatRow = {
  id: string;
  role: string;
  content: string;
  created_at: string;
  thread_id?: string;
};
export type RegenerateStyle = "again" | "shorter" | "longer" | "search";

/** Stable functions, so typing in the box never redraws the conversation. */
export type MessageActions = CodeActions & {
  onEdit: (id: string, text: string) => void;
  onRegenerate: (id: string, style: RegenerateStyle) => void;
  onBranch: (id: string) => void;
  onSpeak: (id: string, content: string) => void;
  onRate: (id: string, rating: 1 | -1 | 0) => void;
  onOpenFile: (file: { name: string; text: string }) => void;
};

const iconButton = "h-8 w-8 text-muted-foreground hover:text-foreground";

export function AssistantMark() {
  return (
    <span className="mt-0.5 hidden h-8 w-8 shrink-0 place-items-center rounded-full border border-primary/25 bg-primary/10 sm:grid">
      <img src="/logo.svg?v=20261228-1" alt="" className="h-6 w-6 object-contain" />
    </span>
  );
}

export function SourceChips({ sources }: { sources: ChatSource[] }) {
  const [open, setOpen] = useState(false);
  if (!sources.length) return null;
  const shown = open ? sources : sources.slice(0, 3);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Sources">
      {shown.map((source) => {
        let host = source.url;
        try {
          host = new URL(source.url).hostname.replace(/^www\./, "");
        } catch {
          /* Show the address as given. */
        }
        return (
          <a
            key={source.url}
            href={source.url}
            target="_blank"
            rel="noreferrer"
            title={source.title}
            className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] text-muted-foreground transition hover:border-primary/50 hover:text-foreground"
          >
            <Globe className="h-3 w-3 shrink-0 text-primary" />
            <span className="truncate">{host}</span>
          </a>
        );
      })}
      {sources.length > 3 && (
        <button
          type="button"
          className="rounded-full px-2 py-1 text-[11px] text-primary hover:underline"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Show fewer" : "+" + (sources.length - 3) + " more"}
        </button>
      )}
    </div>
  );
}

function UserMessage({
  message,
  busy,
  actions,
}: {
  message: ChatRow;
  busy: boolean;
  actions: MessageActions;
}) {
  const { text, files } = splitAttachments(message.content);
  const [draft, setDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const editing = draft !== null;
  useEffect(() => {
    const element = field.current;
    if (!editing || !element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [editing]);
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = Math.min(element.scrollHeight, 320) + "px";
  }, [draft]);
  const save = () => {
    const next = draft?.trim();
    if (!next || busy) return;
    setDraft(null);
    actions.onEdit(message.id, next);
  };
  return (
    <article className="group flex flex-col items-end" data-role="user" aria-label="Your message">
      {files.length > 0 && (
        <div className="mb-1.5 flex max-w-full flex-wrap justify-end gap-1.5">
          {files.map((file, index) => (
            <button
              key={index}
              type="button"
              onClick={() => actions.onOpenFile(file)}
              className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs hover:border-primary/50"
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="truncate">{file.name}</span>
            </button>
          ))}
        </div>
      )}
      {editing ? (
        <div className="w-full rounded-2xl border border-primary/50 bg-card p-3">
          <textarea
            ref={field}
            value={draft}
            aria-label="Edit your message"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setDraft(null);
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                save();
              }
            }}
            className="w-full resize-none bg-transparent text-[14.5px] leading-7 outline-none"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">
              Replies after this message will be replaced.
            </p>
            <div className="ml-auto flex gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="button" size="sm" disabled={busy || !draft?.trim()} onClick={save}>
                Save and send
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {text && (
            <div className="max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-primary/25 bg-primary/15 px-4 py-2.5 text-[14.5px] leading-7 sm:max-w-[80%]">
              {text}
            </div>
          )}
          <div className="mt-0.5 flex items-center opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className={iconButton}
              title="Copy message"
              aria-label="Copy message"
              onClick={() =>
                void navigator.clipboard.writeText(text).then(
                  () => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1600);
                  },
                  () => toast.error("Could not copy the message."),
                )
              }
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className={iconButton}
              title="Edit message"
              aria-label="Edit message"
              disabled={busy}
              onClick={() => setDraft(text)}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          </div>
        </>
      )}
    </article>
  );
}

function AssistantMessage({
  message,
  last,
  busy,
  signedIn,
  speaking,
  rating,
  sources,
  actions,
}: {
  message: ChatRow;
  last: boolean;
  busy: boolean;
  signedIn: boolean;
  speaking: boolean;
  rating: number;
  sources: ChatSource[] | undefined;
  actions: MessageActions;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <article className="group flex gap-3" data-role="ai" aria-label="Answer">
      <AssistantMark />
      <div className="min-w-0 flex-1">
        <div data-chat-answer>
          <ChatMarkdown content={message.content} actions={actions} />
        </div>
        <SourceChips sources={sources?.length ? sources : collectLinks(message.content)} />
        <div
          className={
            "mt-1.5 flex flex-wrap items-center gap-0.5 transition-opacity " +
            (last || speaking || rating
              ? ""
              : "md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100")
          }
        >
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={iconButton}
            title="Copy answer"
            aria-label="Copy answer"
            onClick={() =>
              void navigator.clipboard.writeText(message.content).then(
                () => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1600);
                },
                () => toast.error("Could not copy the answer."),
              )
            }
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={iconButton + (speaking ? " text-primary" : "")}
            title={speaking ? "Stop reading" : "Read aloud"}
            aria-label={speaking ? "Stop reading" : "Read aloud"}
            onClick={() => actions.onSpeak(message.id, message.content)}
          >
            {speaking ? (
              <Square className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </Button>
          {last && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 gap-0.5 px-2 text-muted-foreground hover:text-foreground"
                  title="Answer again"
                  aria-label="Answer again"
                  disabled={busy}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <ChevronDown className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => actions.onRegenerate(message.id, "again")}>
                  Try again
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => actions.onRegenerate(message.id, "shorter")}>
                  Make it shorter
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => actions.onRegenerate(message.id, "longer")}>
                  Add more detail
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => actions.onRegenerate(message.id, "search")}>
                  Check the web
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {signedIn && (
            <>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className={iconButton}
                title="Start a new chat from here"
                aria-label="Start a new chat from here"
                disabled={busy}
                onClick={() => actions.onBranch(message.id)}
              >
                <GitBranch className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-pressed={rating === 1}
                className={
                  iconButton + (rating === 1 ? " text-emerald-400 hover:text-emerald-300" : "")
                }
                title="Good answer"
                aria-label="Good answer"
                onClick={() => actions.onRate(message.id, rating === 1 ? 0 : 1)}
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-pressed={rating === -1}
                className={iconButton + (rating === -1 ? " text-rose-400 hover:text-rose-300" : "")}
                title="Bad answer"
                aria-label="Bad answer"
                onClick={() => actions.onRate(message.id, rating === -1 ? 0 : -1)}
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
          <time dateTime={message.created_at} className="ml-1 text-[11px] text-muted-foreground/70">
            {new Date(message.created_at).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })}
          </time>
        </div>
      </div>
    </article>
  );
}

export const ChatMessage = memo(function ChatMessage(props: {
  message: ChatRow;
  last: boolean;
  busy: boolean;
  signedIn: boolean;
  speaking: boolean;
  rating: number;
  sources: ChatSource[] | undefined;
  actions: MessageActions;
}) {
  return props.message.role === "user" ? (
    <UserMessage message={props.message} busy={props.busy} actions={props.actions} />
  ) : (
    <AssistantMessage {...props} />
  );
});
