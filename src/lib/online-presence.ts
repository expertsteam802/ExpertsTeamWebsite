import { useSyncExternalStore } from "react";

// One channel tracks who is online. Supabase returns the same channel object for
// the same topic, so a second owner would break the first one. Only
// GlobalMessageNotifications opens it; every other component reads this store.
const EMPTY: string[] = [];
let onlineIds: string[] = EMPTY;
const listeners = new Set<() => void>();

export function publishOnlineIds(ids: string[]) {
  const next = [...new Set(ids)].sort();
  if (next.join() === onlineIds.join()) return;
  onlineIds = next.length ? next : EMPTY;
  listeners.forEach((listener) => listener());
}

/** Ids of the members who have the site open now, the current user included. */
export function useOnlineIds() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => onlineIds,
    () => EMPTY,
  );
}
