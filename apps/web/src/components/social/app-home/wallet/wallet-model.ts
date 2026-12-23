/**
 * The V2 Home wallet's words and rules, as the boards draw them (Main.dc.html `wsView`): number formats,
 * the Withdraw form's checks, labels and lines, and the Deposit QR. Pure, so the tests pin the copy.
 */
import { shortAddress as cutAddress } from "@blast/core/lib/format.ts";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";

import { maxWithdrawAtoms, USDC_MIN_WITHDRAW_ATOMS, type WalletCoinView } from "../../coins/coin-model.ts";
import { parseAtoms } from "../../trade/trade-ticket.ts";

function fmt(n: number, places: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: places, minimumFractionDigits: 0 });
}

/** "$1,930.12". */
export function usd(n: number): string {
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Where the compact amounts start, biggest first, with the places the board gives each. */
const TIERS = [
  { from: 1e12, by: 1e12, places: 2, mark: "T" },
  { from: 1e9, by: 1e9, places: 2, mark: "B" },
  { from: 1e6, by: 1e6, places: 2, mark: "M" },
  { from: 1e4, by: 1e3, places: 1, mark: "K" },
] as const;

/**
 * The board's compact amount: 29.04M, 15.2K, 140.1, 1.234, 0.00012, and dust as "<0.00001".
 *
 * Dust never rounds to "0": a balance that reads 0 cannot be told from an empty wallet, and the row
 * above it is already saying the coin is worth under a cent. Nor does a tier print a figure the tier
 * above owns, so 999,950 is "1M" rather than "1,000K".
 */
export function kfmt(n: number): string {
  const a = Math.abs(n);
  if (a > 0 && a < 0.000005) return `${n < 0 ? "\u2212" : ""}<0.00001`;
  for (const [i, tier] of TIERS.entries()) {
    if (a < tier.from) continue;
    const up = TIERS[i - 1];
    const step = 10 ** tier.places;
    if (up && Math.round((a / tier.by) * step) / step >= up.from / tier.by) return fmt(n / up.by, up.places) + up.mark;
    return fmt(n / tier.by, tier.places) + tier.mark;
  }
  return fmt(n, a >= 100 ? 2 : a >= 1 ? 3 : 5);
}

/** Dollars in a coin row: compact from $10K. */
export function shortUsd(n: number): string {
  return n >= 1e4 ? "$" + kfmt(n) : usd(n);
}

/** "0x7a3f…0b3d". */
export function shortAddress(address: string): string {
  return address.length > 12 ? cutAddress(address) : address;
}

/** What the amount field keeps of a keystroke: digits and the first dot (the board's `num`). */
export function cleanAmount(text: string): string {
  const digits = String(text).replace(/[^0-9.]/g, "");
  const dot = digits.indexOf(".");
  return dot < 0 ? digits : digits.slice(0, dot + 1) + digits.slice(dot + 1).replace(/\./g, "");
}

/** Whole-coin text of `atoms`, floored to `places` (all of them when left out), no trailing zeros. */
export function atomsText(atoms: bigint, decimals: number, places = decimals): string {
  const scale = 10n ** BigInt(decimals);
  const whole = atoms / scale;
  const fraction = (atoms % scale).toString().padStart(decimals, "0").slice(0, Math.min(places, decimals)).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

export const PRESETS = [25, 50, 75, 100] as const;
export type Preset = (typeof PRESETS)[number];

/** A preset's places on the board: 2 for USDC, 3 for SUI, whole coins for the rest. */
function presetPlaces(coin: Pick<WalletCoinView, "key" | "decimals">): number {
  if (coin.key === "usdc") return 2;
  if (coin.key === "sui") return 3;
  return 0;
}

/**
 * The field's text for a preset. 100% is the exact balance (Blast pays the fee, so Max sends it all);
 * the others are cut to the board's places, or exact when the cut would leave nothing.
 */
export function presetText(coin: Pick<WalletCoinView, "key" | "decimals">, max: bigint, preset: number): string {
  if (preset === 100) return atomsText(max, coin.decimals);
  const atoms = (max * BigInt(preset)) / 100n;
  const cut = atomsText(atoms, coin.decimals, presetPlaces(coin));
  return cut === "0" ? atomsText(atoms, coin.decimals) : cut;
}

/** The withdraw list: every coin you hold, by value, matched by ticker or name. */
/* Cash leads, then the biggest holding: the same order as the portfolio drawer's list. */
const CASH_FIRST: Readonly<Record<string, number>> = { sui: 0, usdc: 1 };
const cashRank = (coin: WalletCoinView) => CASH_FIRST[coin.key] ?? 2;

/** The rows Withdraw lists: what you hold that matches the search, cash first, then by value. */
export function withdrawRows(coins: readonly WalletCoinView[], query: string): WalletCoinView[] {
  const q = query.trim().toLowerCase();
  return coins
    .filter((coin) => coin.atoms > 0n)
    .filter((coin) => !q || coin.symbol.toLowerCase().includes(q) || coin.name.toLowerCase().includes(q))
    .sort((a, b) => cashRank(a) - cashRank(b) || (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol));
}

/** A row's accessible name: "SUI, 140.1, worth $448.32. Withdraw". */
export function rowAria(coin: WalletCoinView): string {
  return `${coin.symbol}, ${kfmt(coin.amount)}${coin.value === null ? "" : `, worth ${shortUsd(coin.value)}`}. Withdraw`;
}

const HEX = /^0x[0-9a-fA-F]{64}$/;
const NAME = /^[a-z0-9-]{3,63}\.sui$/i;

/** A name.sui lookup for the To field. */
export type NameLookup = Readonly<{ name: string; status: "pending" | "resolved" | "missing" | "error"; address: string | null }>;

export type WithdrawFailure = Readonly<{ message: string; cancelled: boolean }>;

export type WithdrawInput = Readonly<{
  coin: WalletCoinView;
  fee: SocialTransferFee;
  /** The viewer's own Blast wallet address. */
  own: string;
  amount: string;
  to: string;
  /** The lookup for `to` when it is a name.sui; ignored otherwise. */
  lookup: NameLookup | null;
  /** 3, 2, 1 while Undo is open; 0 otherwise. */
  count: number;
  /** The send is with the wallet or the chain. */
  sending: boolean;
  /** The last send's failure (or cancel, `cancelled`, which reads calm), shown until the form changes. */
  failure: WithdrawFailure | null;
}>;

export type WithdrawFormView = Readonly<{
  available: string;
  usd: string;
  amountBad: boolean;
  toBad: boolean;
  /** "name.sui → 0x5c3e…9e1a" under the To field. */
  resolved: string | null;
  line: Readonly<{ text: string; err: boolean }>;
  label: string;
  off: boolean;
  /** Where a press goes when the form is not ready. */
  focus: "amount" | "to" | null;
  ready: Readonly<{ atoms: bigint; recipient: string; amountText: string; toText: string; usdText: string | null }> | null;
  announce: string;
}>;

type Recipient = Readonly<{ isHex: boolean; isName: boolean; recipient: string | null; mine: boolean; toText: string; nameErr: string }>;

/** What the To field holds: a 0x address, or a name.sui and its lookup. */
function recipientOf(input: WithdrawInput): Recipient {
  const to = input.to.trim();
  const isHex = HEX.test(to);
  const isName = NAME.test(to);
  const lookup = isName && input.lookup?.name === to.toLowerCase() ? input.lookup : null;
  const recipient = isHex ? to.toLowerCase() : lookup?.status === "resolved" ? lookup.address : null;
  const toText = isName ? to.toLowerCase() : shortAddress(to);
  const nameErr = lookup?.status === "missing" ? `No wallet uses ${toText}. Check the name.`
    : lookup?.status === "error" ? `Couldn’t look up ${toText}. Try again or use a 0x address.` : "";
  return { isHex, isName, recipient, mine: recipient !== null && recipient === input.own.toLowerCase(), toText, nameErr };
}

/** The first mistake, in the board's order, or "". */
function mistake(input: WithdrawInput, to: Recipient, over: boolean, tooSmall: boolean, maxAmount: number): string {
  if (over) return `Not enough ${input.coin.symbol}. You have ${kfmt(maxAmount)}.`;
  if (input.to.trim() && !to.isHex && !to.isName) return "Use a 0x address (64 characters) or a name.sui.";
  if (to.mine) return "That is your Blast wallet. Use another address.";
  return to.nameErr || (tooSmall ? "Send at least 0.01 USDC." : "");
}

function buttonLabel(input: WithdrawInput, to: Recipient, atoms: bigint, over: boolean, amountText: string): string {
  if (input.count > 0) return `Sending in ${input.count}`;
  if (input.sending) return "Sending";
  if (over) return `Not enough ${input.coin.symbol}`;
  if (atoms === 0n) return "Enter an amount";
  if (to.recipient === null || to.mine) return "Enter an address";
  return `Withdraw ${amountText}`;
}

/** The line under the form: a failed send, else the first mistake, else what Withdraw sends. Empty while busy. A cancel is no error. */
function formLine(failure: WithdrawFailure | null, busy: boolean, err: string, send: string): Readonly<{ text: string; err: boolean }> {
  if (busy) return { text: "", err: false };
  if (failure !== null) return { text: failure.message, err: !failure.cancelled };
  if (err) return { text: err, err: true };
  return { text: send, err: false };
}

/** "name.sui → 0x…" under the To field, "…" until the lookup answers. */
function resolvedLine(to: Recipient): string | null {
  if (!to.isName || to.mine) return null;
  return `${to.toText} → ${to.recipient === null ? "…" : shortAddress(to.recipient)}`;
}

function focusOf(settled: boolean, amountFirst: boolean): WithdrawFormView["focus"] {
  if (settled) return null;
  return amountFirst ? "amount" : "to";
}

/** The Withdraw form, as the board computes it, with real coins and a real name lookup. */
export function withdrawForm(input: WithdrawInput): WithdrawFormView {
  const { coin, fee, failure } = input;
  const max = maxWithdrawAtoms(coin, fee);
  const maxAmount = Number(atomsText(max, coin.decimals));
  const atoms = parseAtoms(input.amount, coin.decimals) ?? 0n;
  const amount = Number(atomsText(atoms, coin.decimals));
  const to = recipientOf(input);
  const over = atoms > max;
  const tooSmall = coin.key === "usdc" && atoms > 0n && atoms < USDC_MIN_WITHDRAW_ATOMS;
  const amountText = `${kfmt(amount)} ${coin.symbol}`;
  const usdText = coin.price === null ? null : usd(amount * coin.price);
  const err = mistake(input, to, over, tooSmall, maxAmount);
  const recipient = to.mine || over || tooSmall || atoms === 0n ? null : to.recipient;
  const busy = input.count > 0 || input.sending;

  const send = recipient === null ? "" : `Send ${amountText}${usdText === null ? "" : ` (${usdText})`} to ${to.toText}. Transfers can’t be reversed.`;
  const amountFirst = atoms === 0n || over || tooSmall;

  return {
    available: `Available ${kfmt(maxAmount)}\u00a0${coin.symbol}`,
    usd: usdText === null ? "" : `≈ ${usdText}`,
    amountBad: over,
    toBad: Boolean(input.to.trim()) && ((!to.isHex && !to.isName) || to.mine || to.nameErr !== ""),
    resolved: resolvedLine(to),
    line: formLine(failure, busy, err, send),
    label: buttonLabel(input, to, atoms, over, amountText),
    off: recipient === null && !busy,
    focus: focusOf(recipient !== null || busy, amountFirst),
    ready: recipient === null ? null : { atoms, recipient, amountText, toText: to.toText, usdText },
    announce: input.count > 0 ? `Sending ${amountText} in ${input.count} seconds. Undo to cancel.` : "",
  };
}

/** The name.sui in the To field that needs a lookup, or null. */
export function nameToLookUp(to: string): string | null {
  const value = to.trim();
  return NAME.test(value) ? value.toLowerCase() : null;
}

/**
 * The Deposit QR's path: one `M x y h1v1h-1z` square per dark module, with the modules under the
 * 40 px coin mark left out (level M keeps it readable). `size` is the module count; the SVG adds a
 * two-module quiet zone around it (`viewBox="-2 -2 size+4 size+4"`), as the board does.
 */
export function qrPath(matrix: readonly (readonly boolean[])[]): Readonly<{ d: string; size: number }> {
  const size = matrix.length;
  // The QR box is 200 px with 12 px padding: 176 px for size + 4 modules; the mark is 40 px across.
  const half = ((40 / 176) * (size + 4)) / 2;
  const lo = size / 2 - half;
  const hi = size / 2 + half;
  let d = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!matrix[y]![x]) continue;
      if (x + 1 > lo && x < hi && y + 1 > lo && y < hi) continue;
      d += `M${x} ${y}h1v1h-1z`;
    }
  }
  return { d, size };
}
