import { divideExact, exactAtoms, exactDecimal, exactText, multiplyExact, subtractExact, unitsAt, type Exact } from "@blast/core/web/exact-amount.ts";
import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";
import { compactFigure, gainOver, readableUsd } from "#web/lib/market-format.ts";

/** A holder's coin in the active wallet's PnL: the basis of the coins its history accounts for (null when unknown), the same before rounding to cents, and those coins, in atoms. */
export type HeldCoin = Pick<PnlAsset, "basis_usd" | "tracked_balance"> & Readonly<{ basis_usd_exact?: string }>;

/** "Entry cap $12K · +$340 · +600.0%": the entry price scaled to today’s supply, and the P&L at today's. `percent` is null until the read carries the exact cost. */
export type HolderLine =
  | Readonly<{ value: string; basis: null; entry?: never; pnl?: never; percent?: never; tone?: never }>
  | Readonly<{ value: string; basis: string; entry: string; pnl: string; percent: string | null; tone: "up" | "down" | "flat" }>;

const UNDER_A_CENT = "<$0.01";
/** The entry and P&L of a position whose cost is $0.00. */
export const NO_FIGURE = "—";

/**
 * The holder's entry and P&L in market-cap terms. The average cost per coin times the supply in
 * circulation is the entry price scaled to today’s supply; the balance's share of today's market cap
 * is its value. An unknown cost permits valuation alone; a known one of $0.00 is shown, with no gain measured from it.
 */
export function holderLine(held: HeldCoin | null | undefined, supplyAtoms: bigint | string, capUsd: string | null): HolderLine | null {
  if (!held) return null;
  const balance = exactAtoms(held.tracked_balance, 0);
  const supply = exactAtoms(supplyAtoms, 0);
  const cap = exactDecimal(capUsd);
  if (!balance?.n || !supply?.n || balance.n > supply.n || !cap) return null;
  const value = divideExact(multiplyExact(cap, balance), supply);
  if (!value) return null;
  const basis = exactDecimal(held.basis_usd);
  const exact = exactDecimal(held.basis_usd_exact);
  const cost = exact ?? basis;
  if (!basis || !cost) return { value: readableUsd(exactText(value)), basis: null };
  // Nothing paid, or under half a cent in a read without the exact cost: as on the profile, no gain to measure.
  if (!cost.n) return { value: readableUsd(exactText(value)), basis: UNDER_A_CENT, entry: NO_FIGURE, pnl: NO_FIGURE, percent: null, tone: "flat" };
  const entry = divideExact(multiplyExact(cost, supply), balance);
  if (!entry) return null;
  // A cost under half a cent reads $0.00: measure from what was paid, or the whole value would pass for gain.
  return openPosition(value, basis.n ? basis : cost, exact && gainOver(value, exact), entry);
}

/** The dollars are measured from the cost as shown, so the figures add up; the direction and percent from the exact one. */
function openPosition(value: Exact, basis: Exact, over: ReturnType<typeof gainOver>, entry: Exact): HolderLine | null {
  const gain = subtractExact(value, basis);
  const move = gain ?? subtractExact(basis, value);
  if (!move) return null;
  const subcent = unitsAt(move, 2, "half-up") === 0n;
  const tone = over?.dir ?? (subcent ? "flat" : gain ? "up" : "down");
  const sign = tone === "up" ? "+" : tone === "down" ? "−" : "";
  return {
    value: readableUsd(exactText(value)),
    basis: readableUsd(exactText(basis)),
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
