import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  Eye,
  Globe,
  ImagePlus,
  Loader2,
  Mic,
  RotateCcw,
  Sparkles,
  Square,
  Undo2,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { ChatMarkdown } from "@/components/chat/chat-markdown-view";
import { useAuth } from "@/hooks/use-auth";
import { useChatVoice } from "@/hooks/use-chat-voice";
import { studioUsageKey, useStudioUsage } from "@/hooks/use-studio-usage";
import type { AgentFramework } from "@/lib/framework-scaffolds";
import type { BrowserPreviewDiagnostic } from "@/lib/preview-diagnostics";
import {
  loadBuilder,
  readBuilder,
  sendToBuilder,
  subscribeBuilder,
  takeFirstBuild,
  undoBuilderChange,
  type BuilderImage,
} from "@/lib/studio-builder";
import {
  unansweredMessage,
  type BuilderMessage,
  type BuilderMode,
  type BuilderTier,
} from "@/lib/studio-builder-messages";
import { readStudioImages } from "@/lib/studio-images";
import { BUILD_CREDITS } from "@/lib/studio-plans";
import { cn } from "@/lib/utils";
import { resetText } from "./studio-usage";
import { StudioButton, studioFocus } from "./studio-ui";

const IDEAS = [
  "Change the colours to match my brand",
  "Add a contact form that opens WhatsApp",
  "Add a gallery with photos",
  "Make the text bigger and easier to read",
];

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function Working({ mode, startedAt }: { mode: BuilderMode; startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const title = mode === "ask" ? "Thinking" : mode === "fix" ? "Repairing the error" : "Building";
  return (
    <div role="status" className="rounded-xl border border-[#26364D] bg-[#111827] p-3">
      <p className="flex items-center gap-2 text-[13px] font-medium text-white">
        <Loader2
          size={14}
          className="animate-spin text-[#60A5FA] motion-reduce:animate-none"
          aria-hidden
        />
        {title}
        <span
          className="ml-auto font-mono text-xs font-normal tabular-nums text-[#94A3B8]"
          aria-hidden
        >
          {clock(seconds)}
        </span>
      </p>
      {mode !== "ask" && (
        <p className="mt-1.5 text-xs leading-5 text-[#94A3B8]">
          {seconds < 60
            ? "Small changes are quick, bigger ones can take a few minutes. Keep this tab open."
            : "Still working on it. A whole app takes longer than a small change. Keep this tab open."}
        </p>
      )}
    </div>
  );
}

function Message({
  message,
  canUndo,
  onUndo,
  onShowPreview,
  onRetry,
}: {
  message: BuilderMessage;
  canUndo: boolean;
  onUndo: () => void;
  onShowPreview: () => void;
  onRetry: (() => void) | null;
}) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-[#1D4ED8] px-3.5 py-2.5 text-sm leading-6 text-white">
          {message.content}
        </p>
      </div>
    );
  }
  const changed = message.changed?.length ?? 0;
  return (
    <div className={cn("min-w-0", message.undone && "opacity-60")}>
      <div
        className={cn(
          "break-words text-[#E2E8F0] [&_*]:max-w-full",
          message.failed && "rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/[0.06] px-3 py-2",
        )}
      >
        <ChatMarkdown content={message.content} />
      </div>
      {message.undone ? (
        <p className="mt-2 text-xs text-[#94A3B8]">You undid this change.</p>
      ) : changed > 0 ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <StudioButton onClick={onShowPreview} icon={<Eye size={13} />}>
            See it
          </StudioButton>
          {canUndo && (
            <StudioButton tone="ghost" onClick={onUndo} icon={<Undo2 size={13} />}>
              Undo
            </StudioButton>
          )}
          <span className="text-[11px] text-[#94A3B8]" title={message.changed?.join("\n")}>
            {changed === 1 ? "1 file changed" : changed + " files changed"}
          </span>
        </div>
      ) : null}
      {onRetry && (
        <StudioButton className="mt-2.5" onClick={onRetry} icon={<RotateCcw size={13} />}>
          Try again
        </StudioButton>
      )}
    </div>
  );
}

export function StudioBuilderChat({
  projectId,
  ownerId,
  framework,
  filesReady,
  hasFiles,
  diagnostics,
  previewRunning,
  published,
  onShowPreview,
  onPublish,
  onSeePlans,
  seed,
}: {
  projectId: string;
  ownerId: string;
  framework: AgentFramework | undefined;
  filesReady: boolean;
  hasFiles: boolean;
  diagnostics: BrowserPreviewDiagnostic[];
  previewRunning: boolean;
  published: boolean;
  onShowPreview: () => void;
  onPublish: () => void;
  onSeePlans: () => void;
  /** Text to start the next message with, for example the part picked in the preview. */
  seed: { text: string; id: number } | null;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const usage = useStudioUsage();
  const state = useSyncExternalStore(
    subscribeBuilder,
    () => readBuilder(projectId),
    () => readBuilder(projectId),
  );
  const [input, setInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [tier, setTier] = useState<BuilderTier>("fast");
  const [images, setImages] = useState<BuilderImage[]>([]);
  const [dismissedError, setDismissedError] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputValueRef = useRef(input);
  inputValueRef.current = input;
  const draftKey = "devstudio.builder-draft:" + projectId;

  const cost = BUILD_CREDITS[tier];
  const limited = Boolean(usage.data && !usage.data.unlimited);
  const outOfCredits = Boolean(limited && usage.data!.available < cost);
  const blocked = outOfCredits && !asking;
  const working = Boolean(state.job);

  const run = useCallback(
    async (
      prompt: string,
      mode: BuilderMode,
      options: {
        tier?: BuilderTier;
        images?: BuilderImage[];
        error?: { message: string; stack?: string };
      } = {},
    ) => {
      await sendToBuilder({
        projectId,
        ownerId,
        prompt,
        mode,
        tier: options.tier ?? "fast",
        framework,
        ...(options.images ? { images: options.images } : {}),
        ...(options.error ? { error: options.error } : {}),
      });
      void queryClient.invalidateQueries({ queryKey: studioUsageKey(user?.id) });
    },
    [framework, ownerId, projectId, queryClient, user?.id],
  );
  const runRef = useRef(run);
  runRef.current = run;

  // The home page hands over the first request; it starts as soon as the files are open.
  useEffect(() => {
    if (!filesReady || !ownerId) return;
    const first = takeFirstBuild(projectId);
    if (first) {
      void runRef.current(first.prompt, "build", {
        tier: first.tier,
        ...(first.images ? { images: first.images } : {}),
      });
      return;
    }
    void loadBuilder(projectId);
  }, [filesReady, ownerId, projectId]);

  useEffect(() => {
    try {
      setInput(window.localStorage.getItem(draftKey) ?? "");
    } catch {
      setInput("");
    }
    setImages([]);
  }, [draftKey]);
  const changeInput = (value: string) => {
    setInput(value);
    try {
      if (value.trim()) window.localStorage.setItem(draftKey, value);
      else window.localStorage.removeItem(draftKey);
    } catch {
      /* The text stays in the box even when it cannot be remembered. */
    }
  };

  const changeInputRef = useRef(changeInput);
  changeInputRef.current = changeInput;
  const seedId = seed?.id;
  useEffect(() => {
    if (!seedId || !seed) return;
    setAsking(false);
    changeInputRef.current(seed.text + inputValueRef.current);
    window.setTimeout(() => {
      const field = inputRef.current;
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    }, 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedId]);

  const voice = useChatVoice({
    getInput: () => inputValueRef.current,
    setInput: changeInput,
    onSend: () => undefined,
  });

  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = Math.min(field.scrollHeight, 180) + "px";
  }, [input]);

  const count = state.messages.length;
  useEffect(() => {
    const box = scrollRef.current;
    if (box) box.scrollTo({ top: box.scrollHeight });
  }, [count, working, state.status]);

  const send = () => {
    const prompt = input.trim();
    if (!prompt || working || !filesReady || blocked) return;
    const attached = images;
    changeInput("");
    setImages([]);
    void run(prompt, asking ? "ask" : "build", { tier, images: attached });
  };

  const addImages = async (files: FileList | File[]) => {
    try {
      const added = await readStudioImages([...files], 3 - images.length);
      setImages((current) => [...current, ...added].slice(0, 3));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "This picture could not be added.");
    }
  };

  const pickIdea = (idea: string) => {
    setAsking(false);
    changeInput(idea);
    inputRef.current?.focus();
  };

  const last = state.messages[count - 1];
  const unanswered = working ? null : unansweredMessage(state.messages);
  const retryOf = (index: number) => {
    const message = state.messages[index];
    if (working || index !== count - 1 || !message?.failed) return null;
    const question = state.messages[index - 1];
    if (!question || question.role !== "user" || question.mode === "fix") return null;
    return () => void run(question.content, question.mode, { tier });
  };

  const newestError = diagnostics[diagnostics.length - 1];
  const showError = Boolean(
    newestError && !working && previewRunning && newestError.id !== dismissedError,
  );
  const showNextSteps =
    !working && !unanswered && last?.role === "assistant" && Boolean(last.changed?.length);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {state.status === "error" ? (
          <div className="py-8 text-center">
            <p className="text-sm text-[#CBD5E1]">The conversation could not be loaded.</p>
            <StudioButton className="mt-3" onClick={() => void loadBuilder(projectId)}>
              Try again
            </StudioButton>
          </div>
        ) : state.status !== "ready" ? (
          <p
            role="status"
            className="flex items-center justify-center gap-2 py-8 text-xs text-[#94A3B8]"
          >
            <Loader2 size={14} className="animate-spin motion-reduce:animate-none" /> Opening your
            conversation
          </p>
        ) : !count && !working ? (
          <div className="pt-4">
            <h3 className="text-lg font-semibold tracking-tight text-white">
              {hasFiles ? "What should we change?" : "What do you want to make?"}
            </h3>
            <p className="mt-1.5 text-[13px] leading-5 text-[#94A3B8]">
              Write it the way you would tell a friend, in any language. You see the result in the
              preview, and you can undo it.
            </p>
            <div className="mt-4 flex flex-col items-start gap-2">
              {(hasFiles
                ? IDEAS
                : [
                    "A website for my restaurant with a menu and a map",
                    "A shop page where people order on WhatsApp",
                    "An app to track my income and spending",
                  ]
              ).map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => pickIdea(idea)}
                  className={cn(
                    "rounded-xl border border-[#26364D] bg-[#111827] px-3 py-2 text-left text-[13px] leading-5 text-[#CBD5E1] transition-colors hover:border-[#3B82F6]/60 hover:text-white",
                    studioFocus,
                  )}
                >
                  {idea}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {state.messages.map((message, index) => (
              <Message
                key={message.id}
                message={message}
                canUndo={!working && state.undo?.messageId === message.id}
                onUndo={() =>
                  void undoBuilderChange(projectId, ownerId)
                    .then((done) => {
                      if (done) toast.success("The change was undone.");
                    })
                    .catch((error) =>
                      toast.error(
                        error instanceof Error ? error.message : "The change could not be undone.",
                      ),
                    )
                }
                onShowPreview={onShowPreview}
                onRetry={retryOf(index)}
              />
            ))}
            {state.job && <Working mode={state.job.mode} startedAt={state.job.startedAt} />}
            {unanswered && (
              <div className="rounded-xl border border-[#26364D] bg-[#111827] p-3">
                <p className="text-[13px] leading-5 text-[#CBD5E1]">
                  This message was not finished, probably because the tab was closed.
                </p>
                <StudioButton
                  className="mt-2.5"
                  disabled={!filesReady || (outOfCredits && unanswered.mode !== "ask")}
                  onClick={() =>
                    void run(unanswered.content, unanswered.mode === "ask" ? "ask" : "build", {
                      tier,
                    })
                  }
                  icon={<RotateCcw size={13} />}
                >
                  Send it again
                </StudioButton>
              </div>
            )}
            {showNextSteps && (
              <div className="border-t border-[#1E293B] pt-4">
                <p className="text-xs text-[#94A3B8]">Next, you could</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {IDEAS.slice(0, 2).map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => pickIdea(idea)}
                      className={cn(
                        "rounded-full border border-[#26364D] px-3 py-1.5 text-left text-xs text-[#CBD5E1] transition-colors hover:border-[#3B82F6]/60 hover:text-white",
                        studioFocus,
                      )}
                    >
                      {idea}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={onPublish}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border border-[#3B82F6]/50 px-3 py-1.5 text-xs text-[#BFDBFE] transition-colors hover:bg-[#3B82F6]/10",
                      studioFocus,
                    )}
                  >
                    <Globe size={12} aria-hidden />
                    {published ? "Update the live link" : "Put it online"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-[#1E293B] bg-[#0D1322] p-3">
        {showError && newestError && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/[0.07] p-3"
          >
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-[13px] leading-5 text-rose-100">
                The preview has an error.
                <span className="mt-0.5 line-clamp-2 block break-words text-xs text-rose-200/80">
                  {newestError.message}
                </span>
              </p>
              <button
                type="button"
                aria-label="Hide this error"
                onClick={() => setDismissedError(newestError.id)}
                className={cn("rounded p-1 text-rose-200/80 hover:text-white", studioFocus)}
              >
                <X size={14} />
              </button>
            </div>
            <StudioButton
              className="mt-2"
              onClick={() => {
                setDismissedError(newestError.id);
                void run("Fix this error: " + newestError.message.slice(0, 400), "fix", {
                  error: {
                    message: newestError.message.slice(0, 3000),
                    ...(newestError.stack ? { stack: newestError.stack.slice(0, 5000) } : {}),
                  },
                });
              }}
              icon={<Wrench size={13} />}
            >
              Fix it for me, free
            </StudioButton>
          </div>
        )}
        {blocked && usage.data && (
          <div className="mb-3 rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/[0.06] p-3">
            <p className="text-[13px] leading-5 text-[#FDE68A]">
              {usage.data.available > 0
                ? `The stronger mode needs ${cost} credits and you have ${usage.data.available} left.`
                : `You used today's credits. ${usage.data.dailyLimit} new ones arrive ${resetText(usage.data.resetsAt)}.`}{" "}
              Questions stay free.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <StudioButton onClick={() => setAsking(true)}>Ask a question</StudioButton>
              <StudioButton tone="primary" onClick={onSeePlans}>
                See plans
              </StudioButton>
            </div>
          </div>
        )}
        {images.length > 0 && (
          <ul className="mb-2 flex gap-2">
            {images.map((image, index) => (
              <li key={index} className="relative">
                <img
                  src={`data:${image.mimeType};base64,${image.data}`}
                  alt={image.name}
                  className="h-14 w-14 rounded-lg border border-[#26364D] object-cover"
                />
                <button
                  type="button"
                  aria-label={"Remove " + image.name}
                  onClick={() => setImages((current) => current.filter((_, at) => at !== index))}
                  className={cn(
                    "absolute -right-1.5 -top-1.5 rounded-full border border-[#26364D] bg-[#0B0F17] p-0.5 text-[#CBD5E1]",
                    studioFocus,
                  )}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="rounded-2xl border border-[#26364D] bg-[#0B0F17] focus-within:border-[#3B82F6]/70">
          <textarea
            ref={inputRef}
            value={input}
            rows={2}
            maxLength={20_000}
            aria-label={asking ? "Your question" : "What to build or change"}
            placeholder={
              asking ? "Ask anything about your app" : "Describe what to build or change"
            }
            onChange={(event) => changeInput(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing ||
                window.matchMedia("(pointer: coarse)").matches
              )
                return;
              event.preventDefault();
              send();
            }}
            onPaste={(event) => {
              const pictures = [...event.clipboardData.files].filter((file) =>
                file.type.startsWith("image/"),
              );
              if (!pictures.length) return;
              event.preventDefault();
              void addImages(pictures);
            }}
            className="block max-h-[180px] min-h-[60px] w-full resize-none bg-transparent px-3.5 pt-3 text-[15px] leading-6 text-white outline-none placeholder:text-[#7C8BA1] sm:text-sm"
          />
          <div className="flex items-center gap-1 px-2 pb-2 pt-1">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              hidden
              onChange={(event) => {
                if (event.target.files?.length) void addImages(event.target.files);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              title="Add a picture to copy from"
              aria-label="Add a picture to copy from"
              disabled={images.length >= 3}
              onClick={() => fileRef.current?.click()}
              className={cn(
                "grid h-8 w-8 place-items-center rounded-lg text-[#94A3B8] hover:bg-white/[0.06] hover:text-white disabled:opacity-40",
                studioFocus,
              )}
            >
              <ImagePlus size={16} />
            </button>
            <button
              type="button"
              title={voice.isListening ? "Stop listening" : "Speak instead of typing"}
              aria-label={voice.isListening ? "Stop listening" : "Speak instead of typing"}
              aria-pressed={voice.isListening}
              onClick={() => void voice.startVoiceInput()}
              className={cn(
                "grid h-8 w-8 place-items-center rounded-lg hover:bg-white/[0.06] hover:text-white",
                voice.isListening ? "bg-rose-500/15 text-rose-300" : "text-[#94A3B8]",
                studioFocus,
              )}
            >
              {voice.isListening ? <Square size={14} /> : <Mic size={16} />}
            </button>
            {!asking && (
              <button
                type="button"
                aria-pressed={tier === "architect"}
                title="Thinks longer. Good for big or difficult changes."
                onClick={() => setTier(tier === "architect" ? "fast" : "architect")}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs",
                  tier === "architect"
                    ? "bg-[#3B82F6]/15 text-[#BFDBFE]"
                    : "text-[#94A3B8] hover:bg-white/[0.06] hover:text-white",
                  studioFocus,
                )}
              >
                <Sparkles size={14} aria-hidden />
                Stronger
              </button>
            )}
            <button
              type="button"
              aria-label="Send"
              title="Send"
              disabled={!input.trim() || working || !filesReady || blocked}
              onClick={send}
              className={cn(
                "ml-auto grid h-8 w-8 place-items-center rounded-lg bg-[#2563EB] text-white transition-colors hover:bg-[#3B82F6] disabled:bg-[#1E293B] disabled:text-[#64748B]",
                studioFocus,
              )}
            >
              <ArrowUp size={16} />
            </button>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <div
            role="radiogroup"
            aria-label="What should happen"
            className="flex rounded-lg border border-[#26364D] p-0.5"
          >
            {(
              [
                [false, "Build"],
                [true, "Just ask"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={asking === value}
                onClick={() => setAsking(value)}
                className={cn(
                  "h-6 rounded-md px-2.5 text-xs transition-colors",
                  asking === value ? "bg-[#1E293B] text-white" : "text-[#94A3B8] hover:text-white",
                  studioFocus,
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-[#94A3B8]" aria-live="polite">
            {asking
              ? "Free. Nothing in your app changes."
              : blocked
                ? `Needs ${cost} ${cost === 1 ? "credit" : "credits"}`
                : !usage.data || usage.data.unlimited
                  ? `Uses ${cost} ${cost === 1 ? "credit" : "credits"}`
                  : `Uses ${cost} of your ${usage.data.available.toLocaleString("en-US")} ${usage.data.available === 1 ? "credit" : "credits"}`}
          </p>
        </div>
      </div>
    </div>
  );
}
