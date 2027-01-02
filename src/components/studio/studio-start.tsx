import { useEffect, useRef, useState } from "react";
import { ArrowRight, ImagePlus, Loader2, Mic, SlidersHorizontal, Square, X } from "lucide-react";
import { toast } from "sonner";

import { useChatVoice } from "@/hooks/use-chat-voice";
import { useStudioUsage } from "@/hooks/use-studio-usage";
import { FRAMEWORK_OPTIONS, type AgentFramework } from "@/lib/framework-scaffolds";
import type { BuilderImage } from "@/lib/studio-builder";
import type { BuilderTier } from "@/lib/studio-builder-messages";
import { readStudioImages } from "@/lib/studio-images";
import { BUILD_CREDITS, STUDIO_PLANS } from "@/lib/studio-plans";
import { STUDIO_STARTERS } from "@/lib/studio-starters";
import { cn } from "@/lib/utils";
import { resetText } from "./studio-usage";
import { studioFocus } from "./studio-ui";

export interface StartRequest {
  prompt: string;
  name: string;
  framework: "auto" | AgentFramework;
  tier: BuilderTier;
  images: BuilderImage[];
}

const field =
  "h-10 w-full rounded-lg border border-[#26364D] bg-[#080E18] px-3 text-sm text-white outline-none placeholder:text-[#7C8BA1] focus:border-[#3B82F6]";

/** The one box on the DevStudio home page: say what you want and it gets built. */
export function StudioStart({
  value,
  onChange,
  busy,
  onStart,
}: {
  value: StartRequest;
  onChange: (next: StartRequest) => void;
  busy: boolean;
  onStart: (request: StartRequest) => void;
}) {
  const usage = useStudioUsage();
  const [options, setOptions] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const set = (change: Partial<StartRequest>) => onChange({ ...valueRef.current, ...change });

  const voice = useChatVoice({
    getInput: () => valueRef.current.prompt,
    setInput: (prompt) => set({ prompt }),
    onSend: () => undefined,
  });

  useEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(Math.max(box.scrollHeight, 112), 260) + "px";
  }, [value.prompt]);

  const cost = BUILD_CREDITS[value.tier];
  const short = Boolean(usage.data && !usage.data.unlimited && usage.data.available < cost);
  const ready = Boolean(value.prompt.trim()) && !busy && !short;

  const addImages = async (files: FileList | File[]) => {
    try {
      const added = await readStudioImages([...files], 3 - valueRef.current.images.length);
      set({ images: [...valueRef.current.images, ...added].slice(0, 3) });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "This picture could not be added.");
    }
  };

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) onStart(value);
        }}
        className="rounded-2xl border border-[#2B3D58] bg-[#0D1422] shadow-[0_24px_80px_rgba(0,0,0,0.35)] focus-within:border-[#3B82F6]/80"
      >
        <textarea
          ref={inputRef}
          value={value.prompt}
          maxLength={22_000}
          aria-label="What do you want to make?"
          placeholder="Describe it in your own words, in any language. For example: a website for my bakery with photos, prices and a WhatsApp order button."
          onChange={(event) => set({ prompt: event.target.value })}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              window.matchMedia("(pointer: coarse)").matches
            )
              return;
            event.preventDefault();
            if (ready) onStart(value);
          }}
          onPaste={(event) => {
            const pictures = [...event.clipboardData.files].filter((file) =>
              file.type.startsWith("image/"),
            );
            if (!pictures.length) return;
            event.preventDefault();
            void addImages(pictures);
          }}
          className="block min-h-28 w-full resize-none bg-transparent px-4 pt-4 text-base leading-7 text-white outline-none placeholder:text-[#7C8BA1] sm:px-5"
        />
        {value.images.length > 0 && (
          <ul className="flex gap-2 px-4 pb-1 pt-2 sm:px-5">
            {value.images.map((image, index) => (
              <li key={index} className="relative">
                <img
                  src={`data:${image.mimeType};base64,${image.data}`}
                  alt={image.name}
                  className="h-14 w-14 rounded-lg border border-[#26364D] object-cover"
                />
                <button
                  type="button"
                  aria-label={"Remove " + image.name}
                  onClick={() => set({ images: value.images.filter((_, at) => at !== index) })}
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
        <div className="flex items-center gap-1 px-3 pb-3 pt-2">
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
            disabled={value.images.length >= 3}
            onClick={() => fileRef.current?.click()}
            className={cn(
              "grid h-10 w-10 place-items-center rounded-lg text-[#94A3B8] hover:bg-white/[0.06] hover:text-white disabled:opacity-40",
              studioFocus,
            )}
          >
            <ImagePlus size={18} />
          </button>
          <button
            type="button"
            title={voice.isListening ? "Stop listening" : "Speak instead of typing"}
            aria-label={voice.isListening ? "Stop listening" : "Speak instead of typing"}
            aria-pressed={voice.isListening}
            onClick={() => void voice.startVoiceInput()}
            className={cn(
              "grid h-10 w-10 place-items-center rounded-lg hover:bg-white/[0.06] hover:text-white",
              voice.isListening ? "bg-rose-500/15 text-rose-300" : "text-[#94A3B8]",
              studioFocus,
            )}
          >
            {voice.isListening ? <Square size={15} /> : <Mic size={18} />}
          </button>
          <button
            type="button"
            aria-expanded={options}
            aria-controls="devstudio-start-options"
            onClick={() => setOptions((open) => !open)}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs hover:bg-white/[0.06] hover:text-white",
              options ? "text-white" : "text-[#94A3B8]",
              studioFocus,
            )}
          >
            <SlidersHorizontal size={15} aria-hidden /> Options
          </button>
          <button
            type="submit"
            disabled={!ready}
            className={cn(
              "ml-auto inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-[#2563EB] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#3B82F6] disabled:bg-[#1E293B] disabled:text-[#7C8BA1]",
              studioFocus,
            )}
          >
            {busy ? (
              <>
                <Loader2 size={15} className="animate-spin motion-reduce:animate-none" /> Opening
              </>
            ) : (
              <>
                Build it <ArrowRight size={15} aria-hidden />
              </>
            )}
          </button>
        </div>
        {options && (
          <div
            id="devstudio-start-options"
            className="grid gap-4 border-t border-[#1E293B] px-4 py-4 text-left sm:grid-cols-3 sm:px-5"
          >
            <label className="block text-xs text-[#CBD5E1]">
              <span className="mb-1.5 block">Name</span>
              <input
                value={value.name}
                maxLength={100}
                placeholder="Chosen for you"
                onChange={(event) => set({ name: event.target.value })}
                className={field}
              />
            </label>
            <label className="block text-xs text-[#CBD5E1]">
              <span className="mb-1.5 block">Technology</span>
              <select
                value={value.framework}
                onChange={(event) =>
                  set({ framework: event.target.value as StartRequest["framework"] })
                }
                className={field}
              >
                {FRAMEWORK_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.value === "auto" ? "Choose for me" : option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-[#CBD5E1]">
              <span className="mb-1.5 block">How hard to think</span>
              <select
                value={value.tier}
                onChange={(event) => set({ tier: event.target.value as BuilderTier })}
                className={field}
              >
                <option value="fast">Normal, {BUILD_CREDITS.fast} credit</option>
                <option value="architect">Stronger, {BUILD_CREDITS.architect} credits</option>
              </select>
            </label>
          </div>
        )}
      </form>
      <p
        className={cn("mt-3 text-xs leading-5", short ? "text-[#FDE68A]" : "text-[#94A3B8]")}
        aria-live="polite"
      >
        {short ? (
          <>
            You have {usage.data!.available} credits and this needs {cost}. New credits arrive{" "}
            {resetText(usage.data!.resetsAt)}.{" "}
            <a href="/devstudio/pricing" className="underline underline-offset-2 hover:text-white">
              See plans
            </a>
          </>
        ) : usage.data && !usage.data.unlimited ? (
          `Uses ${cost} of your ${usage.data.available.toLocaleString("en-US")} credits. You see it live, and you can undo a change.`
        ) : (
          `Free: ${STUDIO_PLANS.free.dailyCredits} builds every day. No card, no code.`
        )}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2" aria-label="Ideas to start from">
        {STUDIO_STARTERS.map((starter) => (
          <button
            key={starter.id}
            type="button"
            aria-pressed={value.prompt === starter.prompt}
            onClick={() => {
              set({ prompt: starter.prompt });
              inputRef.current?.focus();
            }}
            className={cn(
              "h-9 rounded-full border px-3.5 text-[13px] transition-colors",
              value.prompt === starter.prompt
                ? "border-[#3B82F6] bg-[#3B82F6]/15 text-white"
                : "border-[#2B3D58] bg-[#0D1422]/80 text-[#CBD5E1] hover:border-[#3B82F6]/60 hover:text-white",
              studioFocus,
            )}
          >
            {starter.label}
          </button>
        ))}
      </div>
    </div>
  );
}
