import { addExact, divideExact, exactAtoms, exactDecimal, exactText, multiplyExact, subtractExact, unitsAt, type Exact } from "@blast/core/web/exact-amount.ts";
import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";
import { compactFigure, gainOver, readableUsd } from "#web/lib/market-format.ts";

/** A holder's coin in the active wallet's PnL: the basis of the coins its history accounts for (null when unknown), the same before rounding to cents, those coins, and the coins somebody sent beside them, in atoms. */
export type HeldCoin = Pick<PnlAsset, "basis_usd" | "tracked_balance"> & Readonly<{ basis_usd_exact?: string; received_atoms?: string }>;

/** "Entry cap $12K · +$340 · +600.0%": the entry price scaled to today’s supply, and the P&L at today's. `percent` is null until the read carries the exact cost. */
export type HolderLine =
  | Readonly<{ value: string; basis: null; entry?: never; pnl?: never; percent?: never; tone?: never }>
  | Readonly<{ value: string; basis: string; entry: string; pnl: string; percent: string | null; tone: "up" | "down" | "flat" }>;

const UNDER_A_CENT = "<$0.01";
/** The entry and P&L of a position whose cost is $0.00. */
export const NO_FIGURE = "—";
/** What a holding says in place of a cost when every coin of it was sent. */
export const NEVER_BOUGHT = "Received, not bought";
/** The same in the narrow place of a row's gain. */
export const RECEIVED = "Received";

/** A row's amount, with the part of it somebody sent: "5,170.93 · 625 received". */
export function amountWithReceived(amount: string, received: string | null | undefined): string {
  return received ? `${amount} · ${received} received` : amount;
}

/**
 * The holder's entry and P&L in market-cap terms. The average cost per coin times the supply in
 * circulation is the entry price scaled to today’s supply; the balance's share of today's market cap
 * is its value. An unknown cost permits valuation alone; a known one of $0.00 is shown, with no gain measured from it.
 * Coins somebody sent count in the value alone: the entry and the P&L are the bought coins'.
 */
export function holderLine(held: HeldCoin | null | undefined, supplyAtoms: bigint | string, capUsd: string | null): HolderLine | null {
  if (!held) return null;
  const tracked = exactAtoms(held.tracked_balance, 0);
  const received = exactAtoms(held.received_atoms ?? "0", 0);
  const balance = tracked && received && addExact(tracked, received);
  const supply = exactAtoms(supplyAtoms, 0);
  const cap = exactDecimal(capUsd);
  if (!balance?.n || !supply?.n || balance.n > supply.n || !cap) return null;
  const worth = (atoms: Exact) => divideExact(multiplyExact(cap, atoms), supply)!;
  const value = readableUsd(exactText(worth(balance)));
  const basis = exactDecimal(held.basis_usd);
  const exact = exactDecimal(held.basis_usd_exact);
  const cost = exact ?? basis;
  if (!tracked?.n || !basis || !cost) return { value, basis: null };
  // Nothing paid, or under half a cent in a read without the exact cost: as on the profile, no gain to measure.
  if (!cost.n) return { value, basis: UNDER_A_CENT, entry: NO_FIGURE, pnl: NO_FIGURE, percent: null, tone: "flat" };
  const entry = divideExact(multiplyExact(cost, supply), tracked);
  if (!entry) return null;
  const bought = worth(tracked);
  return openPosition(value, bought, cost, exact && gainOver(bought, cost), entry);
}

/** Round only when formatting. A cent-rounded cost can change the size or even the sign of a small gain. */
function openPosition(value: string, bought: Exact, cost: Exact, over: ReturnType<typeof gainOver>, entry: Exact): HolderLine | null {
  const gain = subtractExact(bought, cost);
  const move = gain ?? subtractExact(cost, bought);
  if (!move) return null;
  const subcent = unitsAt(move, 2, "half-up") === 0n;
  const tone = over?.dir ?? (subcent ? "flat" : gain ? "up" : "down");
  const sign = tone === "up" ? "+" : tone === "down" ? "−" : "";
  return {
    value,
    basis: readableUsd(exactText(cost)),
    entry: readableUsd(exactText(entry)),
    pnl: tone === "flat" ? "$0" : `${sign}${subcent ? UNDER_A_CENT : readableUsd(exactText(move))}`,
    percent: over?.pct ?? null,
    tone,
  };
}

/** The coin's ticker and decimals, to print a balance. */
export type PositionUnits = Readonly<{ symbol: string; memeDecimals: number }>;

/** The card's balance: the account's tokens, and how many of its wallets hold them when more than one,
 * or that another wallet holds them when the active one holds none. */
export function formatHolding(atoms: bigint, units: PositionUnits | null | undefined, wallets: number, elsewhere = false) {
  if (!units) return null;
  const amount = compactFigure(atoms.toString(), units.memeDecimals);
  if (!amount) return null;
  if (wallets > 1) return `${amount} ${units.symbol} · ${wallets} wallets`;
  return elsewhere ? `${amount} ${units.symbol} · in another wallet` : `${amount} ${units.symbol}`;
}
