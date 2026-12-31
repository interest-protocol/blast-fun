// Trade amounts cross the display edge here and nowhere else: text becomes an
// exact atomic `bigint`, and atomic values become exact text. No floating
// point touches an amount.

import { hasUnsureComma } from "@blast/core/web/exact-amount.ts";
import type { TradeBlock } from "#web/components/social/trade/trade-ticket.ts";

export const DEFAULT_SLIPPAGE_BPS = 100n;

/** The most of a coin that Sui can carry, and the most an EVM chain can. */
export const U64_MAX = (1n << 64n) - 1n;
export const U256_MAX = (1n << 256n) - 1n;

/** `unfinished`: "1." on its way to 1.5. */
export type AmountRefusal = "empty" | "unfinished" | "negative" | "zero" | "malformed" | "grouping" | "precision" | "overflow";

export const AMOUNT_REFUSALS: Readonly<Record<AmountRefusal, string>> = {
  empty: "Enter an amount.",
  unfinished: "Finish the amount, or remove the point.",
  negative: "Enter an amount above zero; amounts cannot be negative.",
  zero: "Enter an amount above zero.",
  malformed: "Enter a plain number, such as 12.5.",
  grouping: "Remove the comma from the amount.",
  precision: "That amount has more decimal places than this asset allows.",
  overflow: "That amount is larger than Sui can carry.",
};

/** The same refusals in the main button's words. */
const AMOUNT_BLOCKS: Readonly<Record<AmountRefusal, string>> = {
  empty: "Enter an amount",
  unfinished: "Finish the amount",
  negative: "Enter an amount above zero",
  zero: "Enter an amount above zero",
  malformed: "Enter a plain number, like 12.5",
  grouping: "Remove the comma",
  precision: "Use fewer decimals",
  overflow: "Enter a smaller amount",
};

/** Nothing typed yet, or a number still being typed, is not a mistake. */
export const isMistyped = (refusal: AmountRefusal): boolean => refusal !== "empty" && refusal !== "unfinished";

/** Why an amount blocks the button. */
export function amountBlock(refusal: AmountRefusal): TradeBlock {
  return { reason: AMOUNT_BLOCKS[refusal], field: "pay", ...(isMistyped(refusal) && { tone: "wrong" }) };
}

/** The entry a success leaves: the same trade with an empty amount, so a finished amount is never typed into (#1012). */
export function freshTrade<Input extends Readonly<{ amount: string }>>(input: Input): Input {
  return { ...input, amount: "" };
}

export type ParsedAmount = Readonly<{ ok: true; atomic: bigint }> | Readonly<{ ok: false; reason: AmountRefusal }>;

/** Whole digits with commas only as complete thousands groups after a non-zero leading group: `1,000` or `12,345,678`, never `0,500`. */
const GROUPED = /^[1-9]\d{0,2}(,\d{3})+$/;

/**
 * Parses a plain decimal amount into atomic units of `10^-decimals`, refusing
 * anything a transaction could not carry exactly as a positive amount up to
 * `max`: Sui's own limit, unless another chain sends it. A comma
 * is accepted only as a thousands separator in the whole part (`1,000.5`);
 * any other comma is refused, never dropped, since in many locales it is the
 * decimal mark (`0,5`).
 */
export function parseTradeAmount(text: string, decimals: number, max = U64_MAX): ParsedAmount {
  let trimmed = text.trim();
  if (!trimmed || trimmed === ".") return { ok: false, reason: "empty" };
  if (hasUnsureComma(text)) return { ok: false, reason: "grouping" };
  if (trimmed.includes(",")) {
    const [whole = "", ...rest] = trimmed.split(".");
    if (rest.some((part) => part.includes(",")) || !GROUPED.test(whole)) return { ok: false, reason: "grouping" };
    trimmed = [whole.replaceAll(",", ""), ...rest].join(".");
  }
  if (/^\d+\.$/.test(trimmed)) return { ok: false, reason: "unfinished" };
  if (trimmed.startsWith("-")) return { ok: false, reason: "negative" };
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed) ?? /^()\.(\d+)$/.exec(trimmed);
  if (!match) return { ok: false, reason: "malformed" };
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return { ok: false, reason: "precision" };
  const atomic = BigInt(match[1] || "0") * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (atomic === 0n) return { ok: false, reason: "zero" };
  if (atomic > max) return { ok: false, reason: "overflow" };
  return { ok: true, atomic };
}

/** Parses text `atomsGrouped` wrote back to atomic units; null when it is not such text. */
export function parseFormattedAtomic(text: string, decimals: number): bigint | null {
  const result = parseTradeAmount(text, decimals);
  if (result.ok) return result.atomic;
  return result.reason === "zero" ? 0n : null;
}
