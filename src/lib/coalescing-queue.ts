/**
 * Runs one job per key at a time and keeps only the newest waiting value.
 * Callers that were waiting on a superseded value resolve together with the
 * newer one, so a burst of saves costs at most two runs.
 */
export function createCoalescingQueue<Value>(run: (key: string, value: Value) => Promise<void>) {
  type Entry = { running: Promise<void>; next: { value: Value; promise: Promise<void> } | null };
  const entries = new Map<string, Entry>();

  const start = (key: string, value: Value, entry?: Entry): Promise<void> => {
    const current: Entry = entry ?? { running: Promise.resolve(), next: null };
    current.running = Promise.resolve().then(() => run(key, value)).finally(() => {
      if (!current.next && entries.get(key) === current) entries.delete(key);
    });
    entries.set(key, current);
    return current.running;
  };

  return {
    push(key: string, value: Value): Promise<void> {
      const entry = entries.get(key);
      if (!entry) return start(key, value);
      if (entry.next) {
        entry.next.value = value;
        return entry.next.promise;
      }
      const next = { value, promise: Promise.resolve() };
      next.promise = entry.running.catch(() => undefined).then(() => {
        entry.next = null;
        return start(key, next.value, entry);
      });
      entry.next = next;
      return next.promise;
    },
    /** Resolves once nothing is running or waiting for this key. */
    async idle(key: string): Promise<void> {
      for (;;) {
        const entry = entries.get(key);
        if (!entry) return;
        await (entry.next?.promise ?? entry.running).catch(() => undefined);
      }
    },
  };
}
