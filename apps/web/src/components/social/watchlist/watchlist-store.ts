import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";
import type { SocialPresaleSummary } from "@blast/core/web/contracts/presales.ts";
import type { SocialWatchlistItem, SocialWatchlistPage } from "@blast/core/web/contracts/watchlist.ts";

import type { ApiResult, SocialApiOptions } from "#web/components/social/social-api.ts";
import { fetchWatchlistKeys, fetchWatchlistPage, setWatched } from "./watchlist-client";

/**
 * One signed-in viewer's watchlist in the page (UI-12, OA-11): the starred
 * ids for every star on screen (read once), the first page of rows for the
 * right column's card (read when a card asks, again after a change), and
 * star toggles that show at once and roll back when the server refuses. A
 * star's key is a presale id, or a bonding-curve coin's type (in `ids`,
 * newest first, never in the card's rows). The card lists followed presales.
 * Framework-free; `WatchlistProvider` binds it to React.
 */
export type WatchlistRows = Readonly<{
  status: "loading" | "ready" | "error";
  errorMessage?: string;
  items: readonly SocialWatchlistItem[];
  total: number;
}>;

export type WatchlistSnapshot = Readonly<{
  /** "idle" until the ids are asked for. */
  status: "idle" | "loading" | "ready" | "error";
  ids: ReadonlySet<string>;
  rows: WatchlistRows | null;
}>;

export type ToggleOutcome = "on" | "off" | "limit" | "failed" | "pending" | "superseded";

type WatchTarget = Pick<SocialPresaleSummary, "presale_id"> & Partial<SocialPresaleSummary>;

export type WatchlistCalls = Readonly<{
  /** Every saved key, newest first. */
  keys: (options: SocialApiOptions, fresh?: boolean) => ReturnType<typeof fetchWatchlistKeys>;
  /** The card's first followed presales. */
  page: (options: SocialApiOptions, limit: number) => Promise<ApiResult<SocialWatchlistPage>>;
  set: (options: SocialApiOptions, key: string, on: boolean, sameViewer?: () => boolean) => Promise<ApiResult<null>>;
}>;

const DEFAULT_CALLS: WatchlistCalls = {
  keys: fetchWatchlistKeys,
  page: fetchWatchlistPage,
  set: setWatched,
};

/** The card's rows: the first of the watchlist (the header shows the total). */
export const WATCHLIST_CARD_ROWS = 10;

export class WatchlistStore {
  private snapshot: WatchlistSnapshot = { status: "idle", ids: new Set(), rows: null };
  private readonly listeners = new Set<() => void>();
  private options: SocialApiOptions;
  private readonly calls: WatchlistCalls;
  private readonly captureViewer: () => () => boolean;
  private rowsRead = 0;
  private confirmedRows: WatchlistRows | null = null;
  private readonly pendingChanges = new Map<string, { presale: WatchTarget; on: boolean }>();
  private refreshRowsAfterWrites = false;
  private refreshQueued = false;
  /** Stars changed while the ids were being read: they win over that read (it may predate them). */
  private readonly changedDuringRead = new Map<string, boolean>();

  private notifySaved: (() => void) | undefined;

  constructor(options: SocialApiOptions, calls: WatchlistCalls = DEFAULT_CALLS, captureViewer = () => () => true) {
    this.options = options;
    this.calls = calls;
    this.captureViewer = captureViewer;
  }

  setSavedHandler(handler: (() => void) | undefined): void {
    this.notifySaved = handler;
  }

  setOptions(options: SocialApiOptions): void {
    this.options = options;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): WatchlistSnapshot => this.snapshot;

  private set(next: Partial<WatchlistSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) listener();
  }

  /** Reads the starred ids once (again after a failure). */
  async loadIds(fresh = false): Promise<void> {
    if (this.snapshot.status === "loading" || (!fresh && this.snapshot.status === "ready")) return;
    const sameViewer = this.captureViewer();
    this.set({ status: "loading" });
    const result = await this.calls.keys(this.options, fresh);
    if (!sameViewer()) {
      // The old answer must not publish. If the same provider was remounted, let it ask again.
      this.changedDuringRead.clear();
      this.set({ status: "idle", ids: new Set() });
      return;
    }
    if (result.status !== "ok") {
      this.changedDuringRead.clear();
      this.set({ status: "error" });
      this.flushRefresh();
      return;
    }
    let ids: ReadonlySet<string> = new Set(result.body.keys);
    // A save the server already holds keeps the server's place.
    for (const [id, on] of this.changedDuringRead) if (!(on && ids.has(id))) ids = withKey(ids, id, on);
    this.changedDuringRead.clear();
    this.set({ status: "ready", ids });
    this.flushRefresh();
  }

  /** A sibling tab changed its list. Re-read this viewer's own keys, after any in-flight
   * read or optimistic write settles. Unopened lists stay lazy. */
  refresh(): void {
    if (this.snapshot.status === "idle") return;
    this.refreshQueued = true;
    this.flushRefresh();
  }

  private flushRefresh(): void {
    if (this.pendingChanges.size) return;
    if (this.refreshQueued && this.snapshot.status !== "loading") {
      this.refreshQueued = false;
      void this.loadIds(true);
      this.refreshRowsAfterWrites ||= this.confirmedRows !== null;
    }
    if (this.refreshRowsAfterWrites) {
      this.refreshRowsAfterWrites = false;
      void this.loadRows();
    }
  }

  /** Reads the card's rows (the first page); later changes read them again. */
  async loadRows(): Promise<void> {
    const read = ++this.rowsRead;
    if (!this.confirmedRows) {
      this.confirmedRows = { status: "loading", items: [], total: 0 };
      this.set({ rows: this.confirmedRows });
    }
    const result = await this.calls.page(this.options, WATCHLIST_CARD_ROWS);
    if (read !== this.rowsRead || (result.status === "error" && result.code === "request_cancelled")) return;
    // This read can predate an optimistic change or another write that already succeeded.
    if (this.pendingChanges.size > 0) {
      this.refreshRowsAfterWrites = true;
      return;
    }
    this.confirmedRows = result.status === "ok"
      ? { status: "ready", items: result.body.items, total: result.body.total }
      : { ...this.confirmedRows, status: "error", errorMessage: diagnosticMessage(publicErrorCopy(result.code, "Followed coins could not load. Try again."), result) };
    this.set({ rows: this.confirmedRows });
  }

  has(presaleId: string): boolean {
    return this.snapshot.ids.has(presaleId);
  }

  isPending(presaleId: string): boolean {
    return this.pendingChanges.has(presaleId);
  }

  /**
   * Stars or unstars `presale` (`on`): shown at once (the star, and the
   * card's rows: a new star leads and an unstarred row goes), then written;
   * a refusal puts everything back. A presale
   * summary lets a new star show in the card before the rows are read again.
   */
  async toggle(presale: WatchTarget, on: boolean): Promise<ToggleOutcome> {
    const id = presale.presale_id;
    if (this.isPending(id)) return "pending";
    const sameViewer = this.captureViewer();
    const before = this.snapshot;
    this.pendingChanges.set(id, { presale, on });
    if (before.status === "loading") this.changedDuringRead.set(id, on);
    this.set({ ids: withKey(before.ids, id, on), rows: before.rows ? optimisticRows(before.rows, presale, on) : null });
    const result = await this.calls.set(this.options, id, on, sameViewer);
    this.pendingChanges.delete(id);
    if (!sameViewer()) return "superseded";
    let ids = this.snapshot.ids;
    let outcome: ToggleOutcome = on ? "on" : "off";
    if (result.status !== "ok") {
      if (this.snapshot.status === "loading") this.changedDuringRead.delete(id);
      ids = restoreKey(ids, before.ids, id);
      outcome = result.status === "refused" && result.code === "watchlist_limit" ? "limit" : "failed";
    } else if (this.confirmedRows) {
      this.confirmedRows = optimisticRows(this.confirmedRows, presale, on);
      this.refreshRowsAfterWrites = true;
    }
    const rows = this.confirmedRows && [...this.pendingChanges.values()].reduce(
      (page, pending) => optimisticRows(page, pending.presale, pending.on),
      this.confirmedRows,
    );
    this.set({ ids, rows });
    if (result.status === "ok") this.notifySaved?.();
    this.flushRefresh();
    return outcome;
  }
}

/** The keys with `id` saved (newest, so first) or removed. */
function withKey(ids: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  return on ? new Set([id, ...ids]) : new Set([...ids].filter((key) => key !== id));
}

/** Restore a removed key to its previous position, after newly saved keys. */
function restoreKey(ids: ReadonlySet<string>, before: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!before.has(id)) return withKey(ids, id, false);
  return new Set([
    ...[...ids].filter((key) => !before.has(key)),
    ...[...before].filter((key) => key === id || ids.has(key)),
  ]);
}

function optimisticRows(rows: WatchlistRows, presale: WatchTarget, on: boolean): WatchlistRows {
  // A curve coin (its key a coin type) is never a card row: the card lists sales.
  if (presale.presale_id.includes("::")) return rows;
  const row = rows.items.find((item) => item.presale.presale_id === presale.presale_id);
  const others = rows.items.filter((item) => item !== row);
  if (!on) {
    if (!row) return rows;
    return { ...rows, items: others, total: Math.max(rows.total - 1, 0) };
  }
  // Keep the row counted once if a save overlaps the page read.
  if (row) return { ...rows, items: [{ ...row, starred: true, added_ms: Date.now() }, ...others] };
  const full = isSummary(presale) ? presale : null;
  return {
    ...rows,
    items: full ? [{ presale: full, added_ms: Date.now(), starred: true, followed: false }, ...rows.items].slice(0, WATCHLIST_CARD_ROWS) : rows.items,
    total: rows.total + 1,
  };
}

function isSummary(value: Partial<SocialPresaleSummary>): value is SocialPresaleSummary {
  return typeof value.name === "string" && typeof value.phase === "string" && typeof value.end_ms === "number";
}
