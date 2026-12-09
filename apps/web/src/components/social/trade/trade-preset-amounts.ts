"use client";

import { useSyncExternalStore } from "react";

import { browserStorage, readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import {
  DEFAULT_TRADE_PRESETS,
  tradePresetsSchema,
  type TradePresets,
} from "@blast/core/web/contracts/settings.ts";

/**
 * The four buy and sell amount buttons. The account owns them
 * (`GET/PUT /api/social/me/settings`, field `trade_presets`), so the amounts a
 * reader set in Blast mode are the ones every Buy sheet offers, on their phone
 * too. This device keeps a copy under the prototype's key, written from the
 * account on sync (`use-account-settings-sync.ts`) and read without a request;
 * a visitor's own amounts live only here.
 */
export const TRADE_PRESETS_KEY = "blast.workspace.trade-presets.v1";
/**
 * Set while the amounts on this device are the reader's own and no account has
 * them yet — the ones a session hands to an account that has set none. It holds
 * whose they are (`{"owner": <account id>}`, or `{"owner": null}` for a reader
 * not signed in to an account), because on a shared device one account's
 * amounts must never be handed to the next account that signs in. An older
 * bare `true` names no owner, so it hands nothing up.
 */
export const TRADE_PRESETS_PENDING_KEY = "blast.workspace.trade-presets.pending";

/** This tab's own change, which `storage` events do not report to the tab that made it. */
const CHANGED = "blast:trade-presets";

/**
 * How many times this device's reader has set the amounts. A read of the
 * account compares the mark it started with, so amounts saved while the read
 * was in flight are not overwritten by the older answer.
 */
let changes = 0;
export function tradePresetsChangeMark(): number {
  return changes;
}

export function validateTradePresets(value: unknown): value is TradePresets {
  return tradePresetsSchema.safeParse(value).success;
}

/** The last text read, so a render that re-reads the same amounts does not parse them again. */
let parsed: Readonly<{ raw: string | null; presets: TradePresets }> = { raw: null, presets: DEFAULT_TRADE_PRESETS };

/** The stored amounts; anything missing, malformed or outside the rules reads as the defaults. */
export function readTradePresets(raw: string | null): TradePresets {
  if (raw === parsed.raw) return parsed.presets;
  parsed = { raw, presets: parseTradePresets(raw) };
  return parsed.presets;
}

function parseTradePresets(raw: string | null): TradePresets {
  try {
    const result = tradePresetsSchema.safeParse(canonical(JSON.parse(raw ?? "null")));
    return result.success ? result.data : DEFAULT_TRADE_PRESETS;
  } catch {
    return DEFAULT_TRADE_PRESETS;
  }
}

/**
 * `050` is `50` written oddly. The rules take the plain form alone, and a
 * browser may hold an older one, so a stored amount is read as what it means
 * instead of throwing the whole row away.
 */
function canonical(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const row = (side: unknown) =>
    Array.isArray(side) ? side.map((one) => (typeof one === "string" ? one.replace(/^0+(?=\d)/, "") : one)) : side;
  const { buy, sell, ...rest } = value as Record<string, unknown>;
  return { ...rest, buy: row(buy), sell: row(sell) };
}

/** Whose unsaved amounts these are: an account id, or null for a reader with no account. */
type PendingMark = Readonly<{ owner: string | null }>;

/** The mark, for a page whose storage refuses it. */
let pendingInMemory: PendingMark | false = false;
/**
 * The amounts row storage held when the mark was set. The page's own mark
 * speaks only for those amounts: once another tab writes a new row, the
 * amounts in use are that tab's, and this page's mark says nothing about them.
 */
let pendingOver: string | null = null;
/**
 * False once a write of the mark failed. A storage that starts refusing could
 * otherwise leave a stored mark that nothing can clear, and the next account
 * to sign in here would be handed amounts an account already keeps — so from
 * then on this page's own mark is the one that counts.
 */
let pendingStored = true;

function setPending(pending: PendingMark | false): void {
  pendingInMemory = pending;
  pendingOver = readBrowserStorage("local", TRADE_PRESETS_KEY);
  try {
    pendingStored = writeBrowserStorage("local", TRADE_PRESETS_PENDING_KEY, JSON.stringify(pending));
  } catch {
    pendingStored = false;
  }
  if (pendingStored) return;
  // The stored mark is now out of date (a claimed `{"owner": null}` would still
  // hand these amounts to anyone after a reload), so drop it if storage lets us.
  try {
    browserStorage("local")?.removeItem(TRADE_PRESETS_PENDING_KEY);
  } catch {
    // Nothing more to do: this page's own mark still counts here.
  }
}

function readPending(): PendingMark | false {
  if (!pendingStored) {
    return readBrowserStorage("local", TRADE_PRESETS_KEY) === pendingOver ? pendingInMemory : false;
  }
  const raw = readBrowserStorage("local", TRADE_PRESETS_PENDING_KEY);
  // Storage holds the mark, so it alone counts: another tab may have cleared it.
  if (raw === null) return false;
  try {
    const mark: unknown = JSON.parse(raw);
    if (mark === null || typeof mark !== "object" || !("owner" in mark)) return false;
    const { owner } = mark;
    return owner === null || typeof owner === "string" ? { owner } : false;
  } catch {
    return false;
  }
}

/**
 * True when this device's amounts are unsaved and `accountId` may have them:
 * they were set here by that account, or by a reader with no account.
 */
export function tradePresetsPending(accountId: string): boolean {
  if (typeof window === "undefined") return false;
  const mark = readPending();
  return mark !== false && (mark.owner === null || mark.owner === accountId);
}

/**
 * The amounts in use on this device now, or null when it has none: the page's
 * own copy when storage refused to keep them, the stored row otherwise.
 */
export function tradePresetsNow(): TradePresets | null {
  return typeof window === "undefined" ? null : effective(readBrowserStorage("local", TRADE_PRESETS_KEY));
}

/**
 * The pending amounts are being handed to `accountId`: from now on they are
 * that account's alone, even if the save never lands.
 */
export function claimTradePresets(accountId: string): void {
  if (tradePresetsPending(accountId)) setPending({ owner: accountId });
}

/**
 * An account now keeps `presets` (a save answered). The amounts stop being
 * pending, unless the reader has changed them again since.
 */
export function markTradePresetsSaved(presets: TradePresets): void {
  if (JSON.stringify(tradePresetsNow()) === JSON.stringify(presets)) setPending(false);
}

function snapshot() {
  return readBrowserStorage("local", TRADE_PRESETS_KEY);
}

function subscribe(notify: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === TRADE_PRESETS_KEY || event.key === null) notify();
  };
  window.addEventListener("storage", storage);
  window.addEventListener(CHANGED, notify);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(CHANGED, notify);
  };
}

/** This device's amounts (the defaults on the server and while hydrating). */
export function useTradePresets(): TradePresets {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return effective(raw) ?? DEFAULT_TRADE_PRESETS;
}

/**
 * The amounts in use for a stored row: this page's own copy when the browser
 * refused to keep it, and the row itself once another tab has written one —
 * that tab's write is newer than anything this page is holding on to.
 */
function effective(raw: string | null): TradePresets | null {
  if (memory !== null && raw === memoryOver) return memory;
  return raw === null ? null : readTradePresets(raw);
}

/**
 * Keeps the amounts on this device and tells every reader. False only when the
 * amounts break the rules: storage that refuses keeps them for this page
 * instead, and the account save is separate (`saveAccountTradePresets`), so a
 * reader in a private window still has their amounts follow them. `owner` is
 * the reader's account id, null when they have none, or undefined when they
 * are signed in but their account id is not known yet.
 */
export function writeDeviceTradePresets(presets: TradePresets, owner: string | null | undefined): boolean {
  changes += 1;
  const kept = storeTradePresets(presets);
  // The reader's own amounts, until an account keeps them (`markTradePresetsSaved`).
  // A signed-in reader whose account is not known yet leaves no mark: an open
  // one would hand their amounts to whichever account signs in here next.
  if (kept) setPending(owner === undefined ? false : { owner });
  return kept;
}

/** The amounts in use on this page when the browser refused to store them (private mode, quota). */
let memory: TradePresets | null = null;
/** The row storage held when it refused them, so a write by another tab is seen for what it is: newer. */
let memoryOver: string | null = null;

/**
 * Puts the account's amounts on this device. Nothing is saved back and the
 * change mark does not move: these amounts came from the account.
 */
export function adoptTradePresets(presets: TradePresets): boolean {
  const kept = storeTradePresets(presets);
  // These are the account's: there is nothing here to hand to anyone.
  if (kept) setPending(false);
  return kept;
}

function storeTradePresets(presets: TradePresets): boolean {
  if (!validateTradePresets(presets)) return false;
  let stored = false;
  try {
    stored = writeBrowserStorage("local", TRADE_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    stored = false;
  }
  // Storage that refuses keeps the amounts for this page, so the buttons still change and the
  // account save still goes: a reader in a private window keeps their own amounts.
  memory = stored ? null : presets;
  memoryOver = stored ? null : readBrowserStorage("local", TRADE_PRESETS_KEY);
  try {
    window.dispatchEvent(new window.Event(CHANGED));
  } catch {
    // No window to tell (a server render): the next read sees the value.
  }
  return true;
}

/** The words on a preset button: `$50` to buy with, `25%` to sell, `Max` for everything. */
export function tradePresetLabel(side: "buy" | "sell", value: string): string {
  return value === "max" ? "Max" : side === "sell" ? `${value}%` : `$${value}`;
}
