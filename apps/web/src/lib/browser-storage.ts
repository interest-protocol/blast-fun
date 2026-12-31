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

/** Makes the stored lists small (`browserLists`), one for each kind that can be. */
const shrinkers: (() => void)[] = [];

/**
 * Lists kept in this browser, by key. While it refuses to store one, this page still knows it. `small`: the keys of a
 * kind of list whose items can do without a part, and an item without it. Once the storage is full, those parts go first.
 */
export function browserLists<Item>(isItem: (kept: unknown) => kept is Item, small?: Readonly<{ prefix: string; item: (item: Item) => Item }>): Readonly<{ keys(prefix: string): readonly string[]; read(key: string): readonly Item[]; write(key: string, items: readonly Item[]): void }> {
  const refused = new Map<string, readonly Item[]>();
  const store = (key: string, items: readonly Item[]) => writeBrowserStorage("local", key, JSON.stringify(items));
  const lists = {
    keys(prefix: string): readonly string[] {
      const stored = () => {
        try {
          return Object.keys(browserStorage("local") ?? {});
        } catch {
          return [];
        }
      };
      return [...new Set([...stored(), ...refused.keys()])].filter((key) => key.startsWith(prefix));
    },
    read(key: string): readonly Item[] {
      const here = refused.get(key);
      if (here) return here;
      try {
        const kept: unknown = JSON.parse(readBrowserStorage("local", key) ?? "[]");
        return Array.isArray(kept) ? kept.filter(isItem) : [];
      } catch {
        return [];
      }
    },
    write(key: string, items: readonly Item[]): void {
      refused.delete(key);
      if (items.length === 0) return removeBrowserStorage("local", key);
      if (store(key, items)) return;
      for (const shrink of shrinkers) shrink();
      if (!store(key, small ? items.map(small.item) : items)) refused.set(key, items);
    },
  };
  if (small) shrinkers.push(() => {
    for (const key of lists.keys(small.prefix)) if (!refused.has(key)) store(key, lists.read(key).map(small.item));
  });
  return lists;
}
