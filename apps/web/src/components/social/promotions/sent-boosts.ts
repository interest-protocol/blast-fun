"use client";

import { useSyncExternalStore } from "react";
import { z } from "zod";

import { deviceStore } from "#web/components/ui-libraries/device-store.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

const KEY = "blast.boosts";

const sentBoost = z.object({
  /** The order its payment was sent for. */
  id: z.uuidv4(),
  /** When the coin's paid time ended as the buyer was shown it. */
  until: z.number().nullable(),
  at: z.number(),
});
export type SentBoost = Readonly<z.infer<typeof sentBoost>>;
type SentBoosts = Readonly<Record<string, SentBoost>>;

function read(): SentBoosts {
  try {
    return z.record(z.string(), sentBoost).parse(JSON.parse(readBrowserStorage("local", KEY) ?? "{}"));
  } catch {
    return {};
  }
}

const boosts = deviceStore(read);

let unsaved = false;

/** What the device holds, with what a full or blocked storage could not take: that lives as long as the page. */
const current = (): SentBoosts => unsaved ? { ...read(), ...boosts.get() } : read();

function write(next: SentBoosts) {
  unsaved = !writeBrowserStorage("local", KEY, JSON.stringify(next));
  boosts.set(next);
}

/** Another tab's payment counts here at once, or when this page comes back, so it stops offering to pay for the same boost. */
function subscribe(listener: () => void) {
  boosts.hold(current());
  const off = boosts.subscribe(listener);
  const onStorage = ({ key }: StorageEvent) => {
    if (key !== null && key !== KEY) return;
    boosts.hold(current());
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    off();
    window.removeEventListener("storage", onStorage);
  };
}

/** A payment belongs to the wallet that signed it and the coin it boosts. */
const slot = (address: string, coinKey: string) => `${address}:${coinKey}`;

/** What this device holds right now, which the card then shows too. */
export function readSentBoost(address: string, coinKey: string): SentBoost | null {
  const kept = current();
  boosts.set(kept);
  return kept[slot(address, coinKey)] ?? null;
}

/**
 * Keeps on this device the boost a wallet is about to send a payment for. It is
 * written before the payment goes out, so a lost answer or a closed tab leaves
 * the order to ask about, never a reason to pay again.
 */
export function keepSentBoost(address: string, coinKey: string, boost: SentBoost): void {
  write({ ...current(), [slot(address, coinKey)]: boost });
}

/** Forgets that order once its end is known; a newer payment, from this tab or another, stays. */
export function dropSentBoost(address: string, coinKey: string, id: string): void {
  const key = slot(address, coinKey);
  write(Object.fromEntries(Object.entries(current()).filter(([other, boost]) => other !== key || boost.id !== id)));
}

export function useSentBoost(address: string | null, coinKey: string | null): SentBoost | null {
  return useSyncExternalStore(subscribe, () => address && coinKey ? boosts.get()[slot(address, coinKey)] ?? null : null, () => null);
}
