import { useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { AlertTriangle, Check, Cloud, Loader2, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

/** Shared controls of the DevStudio workspace: one height, one radius, one focus ring. */
export const studioFocus = "outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]/70 focus-visible:ring-offset-0";

type Tone = "default" | "primary" | "success" | "danger" | "ghost";
const tones: Record<Tone, string> = {
  default: "border border-[#26364D] bg-[#0B0F17] text-[#CBD5E1] hover:border-[#3B82F6]/50 hover:text-white",
  primary: "bg-[#2563EB] text-white hover:bg-[#3B82F6]",
  success: "bg-[#10B981] text-[#052E24] hover:bg-[#34D399]",
  danger: "border border-rose-500/30 text-rose-300 hover:bg-rose-500/10",
  ghost: "text-[#94A3B8] hover:bg-white/[0.06] hover:text-white",
};

export function StudioButton({ tone = "default", className, icon, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; icon?: ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        studioFocus, tones[tone], className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}

export function StudioIconButton({ label, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#94A3B8] transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40", studioFocus, className)}
      {...props}
    >
      {children}
    </button>
  );
}

export type SaveStatus = "loading" | "unsaved" | "saving" | "saved" | "error";

export function SaveIndicator({ status, error, onRetry }: { status: SaveStatus; error: string; onRetry: () => void }) {
  if (status === "error") {
    return (
      <button type="button" onClick={onRetry} title={error + " Your edits are kept in this browser."}
        className={cn("inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20", studioFocus)}>
        <AlertTriangle size={12}/> Not saved <span className="inline-flex items-center gap-1 border-l border-rose-500/30 pl-1.5"><RotateCcw size={11}/> Retry</span>
      </button>
    );
  }
  const view = {
    loading: { icon: <Loader2 size={12} className="animate-spin motion-reduce:animate-none"/>, text: "Loading", className: "text-[#94A3B8]" },
    unsaved: { icon: <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]"/>, text: "Unsaved changes", className: "text-[#FCD34D]" },
    saving: { icon: <Loader2 size={12} className="animate-spin motion-reduce:animate-none"/>, text: "Saving", className: "text-[#CBD5E1]" },
    saved: { icon: <Check size={12}/>, text: "Saved", className: "text-[#6EE7B7]" },
  }[status];
  return <span role="status" className={cn("inline-flex h-7 shrink-0 items-center gap-1.5 text-[11px] font-medium", view.className)}>{view.icon}<span className="max-sm:sr-only">{view.text}</span></span>;
}

export function StatusDot({ tone, label }: { tone: "on" | "busy" | "off" | "error"; label: string }) {
  const color = { on: "bg-[#10B981]", busy: "bg-[#60A5FA] animate-pulse motion-reduce:animate-none", off: "bg-[#64748B]", error: "bg-rose-400" }[tone];
  const text = { on: "text-[#6EE7B7]", busy: "text-[#93C5FD]", off: "text-[#94A3B8]", error: "text-rose-300" }[tone];
  return <span role="status" className={cn("inline-flex items-center gap-1.5 text-[11px] font-medium", text)}><span className={cn("h-1.5 w-1.5 rounded-full", color)}/>{label}</span>;
}

export function StudioTabs<Id extends string>({ tabs, active, onSelect, label, className }: {
  tabs: readonly { id: Id; label: string; icon: ReactNode }[];
  active: Id;
  onSelect: (id: Id) => void;
  label: string;
  className?: string;
}) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = tabs.findIndex((item) => item.id === active);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (!next) return;
    onSelect(next.id);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next.id}"]`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={move} className={cn("flex items-center gap-1 rounded-lg bg-[#0B0F17] p-0.5", className)}>
      {tabs.map((item) => (
        <button key={item.id} data-tab={item.id} type="button" role="tab" aria-selected={active === item.id} tabIndex={active === item.id ? 0 : -1}
          onClick={() => onSelect(item.id)}
          className={cn("inline-flex h-7 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors", studioFocus,
            active === item.id ? "bg-[#1E293B] text-white" : "text-[#94A3B8] hover:text-[#E2E8F0]")}>
          {item.icon}{item.label}
        </button>
      ))}
    </div>
  );
}

/** Drag, or focus and use the arrow keys. */
export function ResizeHandle({ label, value, min, max, onChange, onCommit, onActive, className }: {
  label: string; value: number; min: number; max: number;
  onChange: (value: number) => void;
  onCommit: (value: number) => void;
  onActive: (active: boolean) => void;
  className?: string;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const clamp = (next: number) => Math.round(Math.max(min, Math.min(max, next)));
  const finish = () => {
    if (!start.current) return;
    start.current = null;
    onActive(false);
    onCommit(value);
  };
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={Math.round(max)} tabIndex={0}
      className={cn("group relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-[#1E293B] transition-colors hover:bg-[#3B82F6] focus-visible:bg-[#3B82F6] focus-visible:outline-none", className)}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 16 : event.key === "ArrowLeft" ? -16 : 0;
        if (!step) return;
        event.preventDefault();
        const next = clamp(value + step);
        onChange(next);
        onCommit(next);
      }}
      onPointerDown={(event) => { start.current = { x: event.clientX, width: value }; event.currentTarget.setPointerCapture(event.pointerId); onActive(true); }}
      onPointerMove={(event) => { if (start.current) onChange(clamp(start.current.width + event.clientX - start.current.x)); }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}>
      <span className="absolute inset-y-0 -left-1.5 w-3"/>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="grid h-full min-h-0 flex-1 place-items-center p-6 text-center">
      <div className="max-w-sm">
        <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-xl border border-[#1E293B] bg-[#111827] text-[#60A5FA]">{icon ?? <Cloud size={20}/>}</div>
        <p className="text-sm font-medium text-[#E2E8F0]">{title}</p>
        {children && <div className="mt-1.5 text-xs leading-5 text-[#94A3B8]">{children}</div>}
      </div>
    </div>
  );
}

export function StudioField({ label, hint, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-xs font-medium text-[#CBD5E1]">{label}</label>
      <input id={id} aria-describedby={hint ? id + "-hint" : undefined}
        className={cn("mt-1.5 h-9 w-full rounded-lg border border-[#334155] bg-[#0B0F17] px-3 text-[13px] text-white placeholder:text-[#7C8BA1] max-sm:text-base", studioFocus, className)} {...props}/>
      {hint && <p id={id + "-hint"} className="mt-1.5 text-[11px] leading-4 text-[#94A3B8]">{hint}</p>}
    </div>
  );
}

export function StudioFormError({ message }: { message: string }) {
  return message ? <p role="alert" className="break-words text-xs leading-5 text-rose-300">{message}</p> : null;
}
