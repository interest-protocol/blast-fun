/**
 * The V2 Home wallet's words and rules, as the boards draw them (Main.dc.html `wsView`): number formats,
 * the Withdraw form's checks, labels and lines, and the Deposit QR. Pure, so the tests pin the copy.
 */
import { HIDDEN_AMOUNT, shortAddress as cutAddress } from "@blast/core/lib/format.ts";
import { exactText, groupDigits } from "@blast/core/web/exact-amount.ts";
import { payeeProblem } from "@blast/core/lib/sui/ids.ts";
import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { SocialTransferFee } from "@blast/core/web/contracts/coins.ts";
import type { HeldCoinMark, HeldCoinRow } from "#web/components/blast-ui/blocks/home/wallet/HeldCoinList.tsx";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { dotSuiName, SUI_ADDRESS_WANTED } from "#web/lib/sui-address-input.ts";
import { verifiedText } from "#web/components/blast-ui/verified-text.ts";

import { USDC_MIN_WITHDRAW_ATOMS } from "@blast/core/lib/sui/coin-types.ts";
import { amountsUnknown, detailsFailed, detailsReading, exactCoinAmt, maxWithdrawAtoms, UNTYPED_AMOUNT, withdrawAtoms, type CoinDetails, type WalletCoinView } from "../../coins/coin-model.ts";
import { typedProblem, type TradeBlock } from "../../trade/trade-ticket.ts";
import { TRANSACTION_DELAY_SECONDS } from "../../transaction-delay.ts";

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

/** What a list of held coins shows of one. */
export type HeldCoin = Pick<WalletCoinView, "key" | "coinType" | "symbol" | "name" | "atoms" | "amount" | "value" | "iconUrl" | "verifiedTeam" | "metadataAvailable">;

/* Cash leads, then the biggest holding: the same order as the portfolio drawer's list. */
const CASH_FIRST: Readonly<Record<string, number>> = { sui: 0, usdc: 1 };
const cashRank = (coin: HeldCoin) => CASH_FIRST[coin.key] ?? 2;

/** Every coin you hold that matches the search by ticker or name, cash first, then by value. */
export function heldCoins<Coin extends HeldCoin>(coins: readonly Coin[], query: string): Coin[] {
  const q = query.trim().toLowerCase();
  return coins
    .filter((coin) => coin.atoms > 0n)
    .filter((coin) => !q || coin.symbol.toLowerCase().includes(q) || coin.name.toLowerCase().includes(q))
    .sort((a, b) => cashRank(a) - cashRank(b) || (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol));
}

export function heldCoinMark(coin: HeldCoin): HeldCoinMark {
  const pay = coin.key === "sui" ? "SUI" : coin.key === "usdc" ? "USDC" : null;
  return { symbol: coin.symbol, pay, src: coin.iconUrl, toneKey: coin.coinType };
}

/** A held coin's row, read out with its check and what a press on it does: "SUI, Verified, 140.1, worth $448.32. Withdraw". */
export function heldCoinRow(coin: HeldCoin, hidden: boolean, action: string): HeldCoinRow {
  const check = verifiedText(coinMarks(coin.coinType, coin.verifiedTeam));
  const said = check === null ? coin.symbol : `${coin.symbol}, ${check}`;
  const face = { key: coin.key, mark: heldCoinMark(coin), name: coin.name, verified: check !== null };
  if (hidden) return { ...face, usd: HIDDEN_AMOUNT, amount: "", aria: `${said}. ${action}` };
  const worth = coin.value === null ? "" : shortUsd(coin.value);
  const amount = amountsUnknown(coin) ? "" : kfmt(coin.amount);
  return { ...face, usd: worth, amount: amount && `${amount} ${coin.symbol}`, aria: `${[said, amount, worth && `worth ${worth}`].filter(Boolean).join(", ")}. ${action}` };
}

/** The list's line when no row shows: a search with no match, or nothing in it yet. */
export function heldCoinNote(rows: readonly unknown[] | null, held: boolean, none: string): string | null {
  if (rows === null || rows.length > 0) return null;
  return held ? "No coin matches. Try the ticker." : none;
}

const HEX = /^0x[0-9a-fA-F]{64}$/;

/** A name.sui lookup for the To field. */
export type NameLookup = Readonly<{ name: string; status: "pending" | "resolved" | "missing" | "error"; address: string | null }>;

export type WithdrawFailure = Readonly<{ message: string; cancelled: boolean }>;

/** What stands above the button: what Withdraw sends, or why the last send failed. */
export type WithdrawLine = Readonly<{
  text: string;
  /** Where it goes, whole: the trader checks it here before the money leaves. */
  address: string | null;
  err: boolean;
}>;

export type WithdrawInput = Readonly<{
  coin: WalletCoinView;
  /** For a coin whose decimals are missing (`useCoinDetails`). */
  details?: CoinDetails;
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
  /** Stands in place of the amount field while the coin has no decimals. */
  untyped: Readonly<{ amount: string; note: string }> | null;
  available: string;
  usd: string;
  /** The one field the button speaks about is marked, never both. */
  amountBad: boolean;
  toBad: boolean;
  line: WithdrawLine;
  /** "Withdraw 2 SUI". */
  verb: string;
  /** Why the form cannot be sent yet, in the button's words. */
  block: ActionBlock | null;
  /** What the button waits for: the name.sui's address. */
  waiting: string | false;
  /** The countdown, then the send. */
  working: string | null;
  ready: Readonly<{ atoms: bigint; recipient: string; amountText: string; toText: string; usdText: string | null }> | null;
  announce: string;
}>;

/** Where a press on a reason leads. */
export type WithdrawPaths = Readonly<{ focus: (field: "amount" | "to") => void; retryName: () => void; retryDetails: () => void }>;

type Recipient = Readonly<{
  /** Something is typed. */
  typed: boolean;
  recipient: string | null;
  mine: boolean;
  /** An address nobody has: what is sent there is gone. */
  nobody: boolean;
  toText: string;
  isHex: boolean;
  /** How far a name.sui's lookup is; null when it is not a name. */
  lookup: NameLookup["status"] | null;
}>;

/** What the To field holds: a 0x address, or a name.sui and its lookup. */
function recipientOf(input: WithdrawInput): Recipient {
  const to = input.to.trim();
  const isHex = HEX.test(to);
  const name = dotSuiName(to);
  const lookup = name !== null && input.lookup?.name === name ? input.lookup : null;
  const recipient = isHex ? to.toLowerCase() : lookup?.status === "resolved" ? lookup.address : null;
  return {
    typed: to !== "",
    recipient,
    mine: recipient !== null && recipient === input.own.toLowerCase(),
    nobody: recipient !== null && payeeProblem(recipient) !== null,
    toText: name ?? shortAddress(to),
    isHex,
    lookup: name === null ? null : (lookup?.status ?? "pending"),
  };
}

/** Why the address typed cannot be sent to; null while it is empty, looked up or good. */
function recipientBlock({ typed, mine, nobody, isHex, lookup }: Recipient, { focus, retryName }: WithdrawPaths): ActionBlock | null {
  const wrong = (reason: string): ActionBlock => ({ reason, tone: "wrong", goTo: () => focus("to") });
  if (typed && !isHex && lookup === null) return wrong(SUI_ADDRESS_WANTED);
  if (nobody) return wrong("That is not a wallet");
  if (mine) return wrong("That is your own address");
  if (lookup === "missing") return wrong("No wallet uses that name");
  if (lookup === "error") return { reason: "That name didn’t load. Try again", fix: retryName };
  return null;
}

type AmountRead = Readonly<{ symbol: string; problem: TradeBlock | null; atoms: bigint; over: boolean; tooSmall: boolean; typed: boolean }>;

/** Why Withdraw cannot send yet. What is wrong comes before what is missing, so a bad address never waits behind "Enter an amount". */
function withdrawBlock({ symbol, problem, atoms, over, tooSmall, typed }: AmountRead, toBlock: ActionBlock | null, focus: WithdrawPaths["focus"]): ActionBlock | null {
  // Before all else: what is typed is no amount, so nothing can be said about how much it is.
  if (problem) return { reason: problem.reason, tone: problem.tone, goTo: () => focus("amount") };
  if (over) return { reason: `Not enough ${symbol}`, tone: "wrong", goTo: () => focus("amount") };
  if (toBlock) return toBlock;
  if (tooSmall) return { reason: "Send at least 0.01 USDC", tone: "wrong", goTo: () => focus("amount") };
  if (atoms === 0n) return { reason: "Enter an amount", goTo: () => focus("amount") };
  return typed ? null : { reason: "Enter an address", goTo: () => focus("to") };
}

/** Why a coin without decimals cannot be sent as a whole. */
function detailsBlock(coin: WalletCoinView, details: CoinDetails, atoms: bigint, { retryDetails }: WithdrawPaths): ActionBlock | null {
  if (details === "failed") return { reason: detailsFailed(coin), fix: retryDetails };
  return details === "none" && atoms === 0n ? { reason: `No ${coin.symbol} to send` } : null;
}

const NO_LINE: WithdrawLine = { text: "", address: null, err: false };

/** The line above the button: a failed send, else what Withdraw sends, there until it is sent. A cancel is no error. */
function formLine(failure: WithdrawFailure | null, send: WithdrawLine): WithdrawLine {
  return failure === null ? send : { text: failure.message, address: null, err: !failure.cancelled };
}

function workingWords({ count, sending }: WithdrawInput): string | null {
  if (count > 0) return `Sending in ${count}`;
  return sending ? "Sending…" : null;
}

/** What is sent, and what stands where it is typed. */
function withdrawAmount({ coin, fee, amount, details: asked = "reading" }: WithdrawInput) {
  const max = maxWithdrawAtoms(coin, fee);
  if (amountsUnknown(coin)) {
    const details = asked === "known" ? "reading" : asked;
    return { details, problem: null, atoms: withdrawAtoms(coin, fee, details, "") ?? 0n, over: false, untyped: UNTYPED_AMOUNT[details], available: "", amountText: exactCoinAmt(coin, 0n), usdText: null };
  }
  const atoms = withdrawAtoms(coin, fee, "known", amount) ?? 0n;
  return {
    details: "known" as const,
    problem: typedProblem(amount, coin.decimals),
    atoms,
    over: atoms > max,
    untyped: null,
    available: `Available ${kfmt(Number(atomsText(max, coin.decimals)))}\u00a0${coin.symbol}`,
    // What is said to be sent is what is sent: every digit of it.
    amountText: `${groupDigits(exactText({ n: atoms, scale: coin.decimals }))} ${coin.symbol}`,
    usdText: coin.price === null ? null : usd(Number(atomsText(atoms, coin.decimals)) * coin.price),
  };
}

/** The Withdraw form, as the board computes it, with real coins and a real name lookup. */
export function withdrawForm(input: WithdrawInput, paths: WithdrawPaths): WithdrawFormView {
  const { coin, failure } = input;
  const { details, problem, atoms, over, untyped, available, amountText, usdText } = withdrawAmount(input);
  const to = recipientOf(input);
  const tooSmall = coin.key === "usdc" && atoms > 0n && atoms < USDC_MIN_WITHDRAW_ATOMS;
  const toBlock = recipientBlock(to, paths);
  const reading = details === "reading";
  const block = reading ? null : detailsBlock(coin, details, atoms, paths) ?? withdrawBlock({ symbol: coin.symbol, problem, atoms, over, tooSmall, typed: to.typed }, toBlock, paths.focus);
  const recipient = block === null && !reading ? to.recipient : null;
  const working = workingWords(input);
  const name = to.lookup === null ? "" : ` ${to.toText}`;
  const send = recipient === null ? NO_LINE : { text: `Send ${amountText}${usdText === null ? "" : ` (${usdText})`} to${name}`, address: recipient, err: false };

  return {
    untyped,
    available,
    usd: usdText === null ? "" : `≈ ${usdText}`,
    amountBad: problem !== null || over || (tooSmall && toBlock === null),
    toBad: toBlock !== null && !over && problem === null,
    line: formLine(failure, send),
    verb: `Withdraw ${amountText}`,
    block,
    waiting: reading ? detailsReading(coin) : block === null && recipient === null && `Looking up ${to.toText}`,
    working,
    ready: recipient === null ? null : { atoms, recipient, amountText, toText: to.toText, usdText },
    // The button reads each second out; this says once what is sent and what stops it.
    announce: input.count > 0 ? `Sending ${amountText} in ${TRANSACTION_DELAY_SECONDS} seconds. Undo to cancel.` : "",
  };
}

/** A withdrawal that was sent and is not confirmed yet: whatever the balance is by now, the form only asks after it. */
export function checkForm(form: WithdrawFormView, message: string, checking: boolean): WithdrawFormView {
  return {
    ...form,
    amountBad: false,
    toBad: false,
    line: { text: message, address: null, err: false },
    verb: "Check withdrawal",
    block: null,
    waiting: false,
    working: checking ? "Asking Sui…" : null,
    ready: null,
    announce: "",
  };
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
