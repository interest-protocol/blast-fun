import { divideExact, exactAtoms, exactDecimal, exactText, groupedExact, multiplyExact, shiftExact, subtractExact, unitsAt, type Exact } from "@blast/core/web/exact-amount.ts";
import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";
import { compactFigure, readableUsd } from "#web/lib/market-format.ts";

/** A holder's coin in the active wallet's PnL: the basis of the coins its history accounts for (null when unknown), and those coins, in atoms. */
export type HeldCoin = Pick<PnlAsset, "basis_usd" | "tracked_balance">;

/** "Entry cap $12K · +$340 · +600%": the entry price scaled to today’s supply, and the P&L at today's. */
export type HolderLine =
  | Readonly<{ value: string; basis: null; entry?: never; pnl?: never; percent?: never; tone?: never }>
  | Readonly<{ value: string; basis: string; entry: string; pnl: string; percent: string; tone: "up" | "down" | "flat" }>;

/**
 * The holder's entry and P&L in market-cap terms. The average cost per coin times the supply in
 * circulation is the entry price scaled to today’s supply; the balance's share of today's market cap
 * is its value. An unknown cost permits valuation alone.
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
  if (!basis?.n) return { value: readableUsd(exactText(value)), basis: null };
  const entry = divideExact(multiplyExact(basis, supply), balance);
  if (!entry) return null;
  return openPosition(value, basis, entry);
}

function openPosition(value: Exact, basis: Exact, entry: Exact): HolderLine | null {
  const gain = subtractExact(value, basis);
  const loss = gain ? null : subtractExact(basis, value);
  const move = gain ?? loss;
  if (!move) return null;
  // Under half a cent is no move, as Home's P&L reads: `$0`, flat.
  const flat = unitsAt(move, 2, "half-up") === 0n;
  const tone = flat ? "flat" : gain ? "up" : "down";
  const sign = tone === "up" ? "+" : tone === "down" ? "−" : "";
  const ratio = divideExact(move, basis, 3);
  if (!ratio) return null;
  return {
    value: readableUsd(exactText(value)),
    basis: readableUsd(exactText(basis)),
    entry: readableUsd(exactText(entry)),
    pnl: flat ? "$0" : `${sign}${readableUsd(exactText(move))}`,
    percent: flat ? "0%" : `${sign}${gainPercent(ratio)}%`,
    tone,
  };
}

/** A non-flat P&L must not read as signed zero. Keep tenths without rounding up to a milestone. */
function gainPercent(ratio: Exact) {
  return ratio.n === 0n ? "<0.1" : groupedExact(shiftExact(ratio, -2), 1);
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
