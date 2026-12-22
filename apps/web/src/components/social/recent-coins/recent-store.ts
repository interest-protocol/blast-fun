import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { parseRecents, updateRecents, type RecentCoin, type Recents } from "./recent-coins.ts";

/** Each mounted account and coin records one visit after hydration. Renders,
 * price ticks and a second Strict Mode subscription must not reinsert a removal. */
export function recentStore(key: string, coin: RecentCoin) {
  let snapshot: Recents | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(change => change());
  function apply(action: Parameters<typeof updateRecents>[1]) {
    const raw = readBrowserStorage("local", key);
    const next = updateRecents(parseRecents(raw), action);
    const serialized = JSON.stringify(next);
    if (serialized !== raw && !writeBrowserStorage("local", key, serialized)) return false;
    snapshot = next;
    notify();
    return true;
  }
  function sync(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    snapshot = parseRecents(readBrowserStorage("local", key));
    notify();
  }
  return {
    snapshot: () => snapshot,
    subscribe(change: () => void) {
      listeners.add(change);
      // With storage blocked, this visit still shows; only saving a change needs storage.
      if (!snapshot && !apply({ kind: "visit", coin })) snapshot = updateRecents(parseRecents(readBrowserStorage("local", key)), { kind: "visit", coin });
      window.addEventListener("storage", sync);
      return () => {
        listeners.delete(change);
        if (!listeners.size) window.removeEventListener("storage", sync);
      };
    },
    apply,
  };
}
