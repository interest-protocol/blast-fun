import { normalizeSuiAddress } from "@mysten/sui/utils";

import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { followTrade, LOST_ANSWER_MS } from "#web/components/social/trade/trade-settlement.ts";
import type { TradeSettlement } from "#web/components/social/trade/trade-kit.ts";

import type { TradeDirection } from "./curve-adapter";

/** A trade that was signed and that nobody has said the end of yet. */
export type OpenTrade = Readonly<{ digest: string; side: TradeDirection; atMs: number; untilMs: number }>;

type Place = Readonly<{ launchId: string; address: string }>;

/**
 * How long a trade can still go through. Blast's gas is held for two minutes, and Sui can be ten minutes behind; one
 * the wallet pays for itself stays valid until the next epoch ends.
 */
const SPONSORED_MS = 15 * 60_000;
const OWN_GAS_MS = 48 * 60 * 60_000;

/** How long the form that sent it has to say the end itself. */
const OWN_FORM_MS = 4_000;

const keyOf = ({ launchId, address }: Place) => `blast:open-trade:v1:${normalizeSuiAddress(address)}:${launchId}`;
/** The trades whose own form is still on them, in this tab. */
const attended = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };

/** Written before the trade is sent, so a reload or another tab knows of it. A later trade of the same coin takes its place. */
export function keepOpenTrade(place: Place, { digest, side, sponsored }: Readonly<{ digest: string; side: TradeDirection; sponsored: boolean }>, atMs = Date.now()): void {
  attended.add(digest);
  writeBrowserStorage("local", keyOf(place), JSON.stringify({ digest, side, atMs, untilMs: atMs + (sponsored ? SPONSORED_MS : OWN_GAS_MS) } satisfies OpenTrade));
  changed();
}

/** Its form has gone, or no longer waits for it. */
export function leaveOpenTrade(digest: string): void {
  if (attended.delete(digest)) changed();
}

/** Its end is known. Another trade that took its place stays. */
export function dropOpenTrade(place: Place, digest: string): void {
  attended.delete(digest);
  if (parseOpenTrade(readBrowserStorage("local", keyOf(place)))?.digest === digest) removeBrowserStorage("local", keyOf(place));
  changed();
}

/** The open trade no form of this tab is on, as it was written. */
export function leftOpen(place: Place): string | null {
  const text = readBrowserStorage("local", keyOf(place));
  const trade = parseOpenTrade(text);
  return trade === null || attended.has(trade.digest) ? null : text;
}

export function parseOpenTrade(text: string | null): OpenTrade | null {
  if (text === null) return null;
  try {
    const { digest, side, atMs, untilMs } = JSON.parse(text) as Partial<OpenTrade>;
    if (typeof digest !== "string" || (side !== "buy" && side !== "sell") || typeof atMs !== "number" || typeof untilMs !== "number") return null;
    return { digest, side, atMs, untilMs };
  } catch {
    return null;
  }
}

/** Hears a change made here, and one made in another tab. */
export function onOpenTrade(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/**
 * Asks Sui how an open trade ended. `onUnsure`: half a minute after its press nobody can say, so the form no longer
 * waits; the look goes on until it settles, can no longer go through, or nobody is there.
 */
export async function settleOpenTrade(look: () => Promise<TradeSettlement>, { atMs, untilMs }: OpenTrade, wanted: () => boolean, onUnsure: () => void): Promise<TradeSettlement> {
  // Another tab may be on it.
  await new Promise((resolve) => setTimeout(resolve, atMs + OWN_FORM_MS - Date.now()));
  if (!wanted()) return "pending";
  const first = await look().catch(() => "pending" as const);
  const now = first === "pending" ? await followTrade(look, wanted, atMs + LOST_ANSWER_MS - Date.now()) : first;
  if (now !== "pending" || !wanted()) return now;
  onUnsure();
  return followTrade(look, wanted, untilMs - Date.now());
}
