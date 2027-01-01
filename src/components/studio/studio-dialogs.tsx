import { useEffect, useRef, useState } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { studioFocus } from "./studio-ui";
import { cn } from "@/lib/utils";

type Field = { label: string; defaultValue?: string; type?: "text" | "email"; maxLength?: number; placeholder?: string; validate?: (value: string) => string | null };
type Request = { title: string; description?: string; action: string; danger?: boolean; field?: Field };
type Pending = Request & { resolve: (value: string | null) => void };

let present: ((request: Pending) => void) | null = null;

function open(request: Request): Promise<string | null> {
  return new Promise((resolve) => {
    if (present) present({ ...request, resolve });
    // No dialog host on this page: never skip the confirmation.
    else if (request.field) resolve(window.prompt(request.title, request.field.defaultValue ?? ""));
    else resolve(window.confirm(request.title + (request.description ? "\n\n" + request.description : "")) ? "" : null);
  });
}

/** Ask before something that cannot be undone. Resolves false when dismissed. */
export async function confirmDialog(request: Omit<Request, "field">): Promise<boolean> {
  return (await open(request)) !== null;
}

/** Ask for one value. Resolves null when dismissed. */
export function promptDialog(request: Request & { field: Field }): Promise<string | null> {
  return open(request);
}

/** Rendered once for the whole site, in the root route. */
export function StudioDialogHost() {
  const [request, setRequest] = useState<Pending | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const current = useRef<Pending | null>(null);

  useEffect(() => {
    const show = (next: Pending) => {
      current.current?.resolve(null);
      current.current = next;
      setValue(next.field?.defaultValue ?? "");
      setError("");
      setRequest(next);
    };
    present = show;
    return () => {
      if (present === show) present = null;
      current.current?.resolve(null);
      current.current = null;
    };
  }, []);

  const settle = (result: string | null) => {
    current.current?.resolve(result);
    current.current = null;
    setRequest(null);
  };
  const submit = () => {
    const problem = request?.field?.validate?.(value) ?? null;
    if (problem) { setError(problem); return; }
    settle(value);
  };

  return (
    <AlertDialog open={Boolean(request)} onOpenChange={(next) => { if (!next) settle(null); }}>
      {request && (
        <AlertDialogContent className="z-[200] max-w-[min(440px,calc(100vw-32px))] rounded-xl border-[#26364D] bg-[#0D1322] text-[#E2E8F0]">
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); submit(); }}>
            <AlertDialogHeader>
              <AlertDialogTitle className="text-base text-white">{request.title}</AlertDialogTitle>
              <AlertDialogDescription className={cn("text-[13px] leading-6 text-[#94A3B8]", !request.description && "sr-only")}>{request.description ?? request.title}</AlertDialogDescription>
            </AlertDialogHeader>
            {request.field && (
              <div>
                <label htmlFor="studio-dialog-field" className="text-xs font-medium text-[#CBD5E1]">{request.field.label}</label>
                <input id="studio-dialog-field" autoFocus type={request.field.type ?? "text"} value={value} maxLength={request.field.maxLength} placeholder={request.field.placeholder}
                  aria-invalid={Boolean(error)} aria-describedby={error ? "studio-dialog-error" : undefined}
                  onChange={(event) => { setValue(event.target.value); setError(""); }}
                  className={cn("mt-1.5 h-10 w-full rounded-lg border border-[#334155] bg-[#0B0F17] px-3 text-sm text-white placeholder:text-[#7C8BA1]", studioFocus)}/>
                {error && <p id="studio-dialog-error" role="alert" className="mt-1.5 text-xs text-rose-300">{error}</p>}
              </div>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel type="button" className="border-[#26364D] bg-transparent text-[#CBD5E1] hover:bg-white/5 hover:text-white">Cancel</AlertDialogCancel>
              <AlertDialogAction type="submit" onClick={(event) => { event.preventDefault(); submit(); }} className={request.danger ? "bg-rose-600 text-white hover:bg-rose-500" : "bg-[#2563EB] text-white hover:bg-[#3B82F6]"}>{request.action}</AlertDialogAction>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}

const focusable = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Escape, focus containment and focus return for the existing overlay panels. */
export function useOverlay<T extends HTMLElement>(openState: boolean, onClose: () => void) {
  const ref = useRef<T>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!openState) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = ref.current;
    if (panel && !panel.contains(document.activeElement)) panel.querySelector<HTMLElement>(focusable)?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="alertdialog"]')) return;
      if (event.key === "Escape") { closeRef.current(); return; }
      if (event.key !== "Tab" || !panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(focusable)].filter((item) => item.offsetParent !== null);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const inside = panel.contains(document.activeElement);
      if (event.shiftKey ? document.activeElement === first || !inside : document.activeElement === last || !inside) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus?.({ preventScroll: true });
    };
  }, [openState]);
  return ref;
}
