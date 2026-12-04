"use client";

import { useSyncExternalStore } from "react";

import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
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

/** This tab's own change, which `storage` events do not report to the tab that made it. */
const CHANGED = "blast:trade-presets";

export function validateTradePresets(value: unknown): value is TradePresets {
  return tradePresetsSchema.safeParse(value).success;
}

/** The stored amounts; anything missing, malformed or outside the rules reads as the defaults. */
export function readTradePresets(raw: string | null): TradePresets {
  try {
    const parsed = tradePresetsSchema.safeParse(JSON.parse(raw ?? "null"));
    return parsed.success ? parsed.data : DEFAULT_TRADE_PRESETS;
  } catch {
    return DEFAULT_TRADE_PRESETS;
  }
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
  return readTradePresets(useSyncExternalStore(subscribe, snapshot, () => null));
}

/**
 * Keeps the amounts on this device and tells every reader. False when the
 * amounts break the rules or the browser refused to store them; the account
 * save is separate (`saveAccountTradePresets`), so a reader signed in on a
 * private window still sees their account's amounts follow them.
 */
export function writeDeviceTradePresets(presets: TradePresets): boolean {
  if (!validateTradePresets(presets)) return false;
  try {
    if (!writeBrowserStorage("local", TRADE_PRESETS_KEY, JSON.stringify(presets))) return false;
    window.dispatchEvent(new window.Event(CHANGED));
    return true;
  } catch {
    return false;
  }
}

/** The words on a preset button: `$50` to buy with, `25%` to sell, `Max` for everything. */
export function tradePresetLabel(side: "buy" | "sell", value: string): string {
  return value === "max" ? "Max" : side === "sell" ? `${value}%` : `$${value}`;
}
