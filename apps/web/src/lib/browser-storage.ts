type StorageScope = "local" | "session";

export function browserStorage(scope: StorageScope): Storage | null {
  try {
    return scope === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Optional device preferences can fall back when the browser denies storage. */
export function readBrowserStorage(scope: StorageScope, key: string): string | null {
  try {
    return browserStorage(scope)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeBrowserStorage(scope: StorageScope, key: string, value: string): boolean {
  try {
    const storage = browserStorage(scope);
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeBrowserStorage(scope: StorageScope, key: string): void {
  try {
    browserStorage(scope)?.removeItem(key);
  } catch {
    // A storage that refuses this is not read either.
  }
}

const ROOM_KEY = "blast:room";
/** Whether the browser denies its storage altogether: it holds nothing, and takes nothing. One that is only full holds something. */
export function browserKeepsNothing(): boolean {
  try {
    if ((browserStorage("local")?.length ?? 0) > 0) return false;
  } catch {
    return true;
  }
  const takes = writeBrowserStorage("local", ROOM_KEY, "0");
  removeBrowserStorage("local", ROOM_KEY);
  return !takes;
}

/** Whether so many more characters fit. */
export function browserHasRoom(characters: number): boolean {
  const fits = writeBrowserStorage("local", ROOM_KEY, "0".repeat(Math.max(0, characters - ROOM_KEY.length)));
  removeBrowserStorage("local", ROOM_KEY);
  return fits;
}

/**
 * Lists kept in this browser, by key. While it refuses to store one, this page still knows it. `smaller`: an item
 * without the parts it can do without. A list that does not fit is kept with those; what other lists hold stays as it is.
 * `write` says whether the browser has the list now. `growth`: how many more characters the storage holds with it.
 */
export function browserLists<Item>(isItem: (kept: unknown) => kept is Item, smaller?: (item: Item) => Item): Readonly<{ keys(prefix: string): readonly string[]; read(key: string): readonly Item[]; growth(key: string, items: readonly Item[]): number; write(key: string, items: readonly Item[]): boolean }> {
  const refused = new Map<string, readonly Item[]>();
  const store = (key: string, items: readonly Item[]) => writeBrowserStorage("local", key, JSON.stringify(items));
  return {
    keys(prefix) {
      const stored = () => {
        try {
          return Object.keys(browserStorage("local") ?? {});
        } catch {
          return [];
        }
      };
      return [...new Set([...stored(), ...refused.keys()])].filter((key) => key.startsWith(prefix));
    },
    read(key) {
      const here = refused.get(key);
      if (here) return here;
      try {
        const kept: unknown = JSON.parse(readBrowserStorage("local", key) ?? "[]");
        return Array.isArray(kept) ? kept.filter(isItem) : [];
      } catch {
        return [];
      }
    },
    growth(key, items) {
      const stored = readBrowserStorage("local", key);
      return JSON.stringify(items).length + (stored === null ? key.length : -stored.length);
    },
    write(key, items) {
      refused.delete(key);
      if (items.length === 0) removeBrowserStorage("local", key);
      else if (!store(key, items) && !(smaller && store(key, items.map(smaller)))) refused.set(key, items);
      return !refused.has(key);
    },
  };
}
