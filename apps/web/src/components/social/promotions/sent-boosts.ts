"use client";

import { useSyncExternalStore } from "react";
import { z } from "zod";

import { deviceStore } from "#web/components/ui-libraries/device-store.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";

const KEY = "blast.boosts";
const KEPT_MS = 24 * 3_600_000;

const sentBoost = z.object({
  /** The order its payment was sent for. */
  id: z.uuidv4(),
  /** When the coin's paid time ended as the buyer was shown it. */
  until: z.number().nullable(),
  at: z.number(),
});
export type SentBoost = Readonly<z.infer<typeof sentBoost>>;
type SentBoosts = Readonly<Record<string, SentBoost>>;

/** Yesterday's payments are over either way, so none is kept longer than a day. */
function read(): SentBoosts {
  try {
    const kept = z.record(z.string(), sentBoost).parse(JSON.parse(readBrowserStorage("local", KEY) ?? "{}"));
    return Object.fromEntries(Object.entries(kept).filter(([, { at }]) => Date.now() - at < KEPT_MS));
  } catch {
    return {};
  }
}

const boosts = deviceStore(read);

/**
 * Keeps on this device the boost a trader (`owner`) just sent a payment for, or
 * drops it with null. It is written before the payment goes out, so a lost
 * answer or a closed tab leaves the order to ask about, never a reason to pay again.
 */
export function keepSentBoost(owner: string, boost: SentBoost | null): void {
  const next: Record<string, SentBoost> = { ...read() };
  if (boost) next[owner] = boost;
  else delete next[owner];
  writeBrowserStorage("local", KEY, JSON.stringify(next));
  boosts.set(next);
}

export function useSentBoost(owner: string | null): SentBoost | null {
  return useSyncExternalStore(boosts.subscribe, () => owner === null ? null : boosts.get()[owner] ?? null, () => null);
}
