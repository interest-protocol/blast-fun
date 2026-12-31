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

/** Lists kept in this browser, by key. While it refuses to store one, this page still knows it. */
export function browserLists<Item>(isItem: (kept: unknown) => kept is Item): Readonly<{ read(key: string): readonly Item[]; write(key: string, items: readonly Item[]): void }> {
  const refused = new Map<string, readonly Item[]>();
  return {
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
    write(key, items) {
      refused.delete(key);
      if (items.length === 0) removeBrowserStorage("local", key);
      else if (!writeBrowserStorage("local", key, JSON.stringify(items))) refused.set(key, items);
    },
  };
}
