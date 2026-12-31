import type { TradeQuoteSnapshot } from "./trade-quotes.ts";
import { isOffered } from "../trades/trade-quote-view.ts";
import { match } from "ts-pattern";
import { exactText, groupDigits, unitsAt } from "@blast/core/web/exact-amount.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialTradeSide } from "@blast/core/web/contracts/trades.ts";
import { amountBlock, parseTradeAmount, type AmountRefusal } from "#web/components/launchpad/trade/amount.ts";
import { amountPicks, percentPick, type AmountPick, type QuickPercents } from "#web/components/blast-ui/preset-prefs.ts";

export type TradeAmount = Readonly<{ typed: string; mode: "typed" | "all" | "half" | "quarter"; unit?: "usd" | "token"; fixedAtoms?: bigint }>;
export type TradeDraft = TradeAmount & Readonly<{ side: "buy" | "sell" }>;
export const EMPTY_TRADE_AMOUNT: TradeAmount = { typed: "", mode: "typed", unit: "token" };

type SpendCoin = Readonly<{ atoms: bigint; decimals: number }>;

export function typedPlaces(decimals: number): number { return Math.min(decimals, 6); }

export function fmtLive(text: string, places = 6): string {
  const [whole = "", fraction] = String(text).replace(/[^0-9.]/g, "").split(".");
  const digits = whole.replace(/^0+(?=\d)/, "");
  const head = digits !== "" ? groupDigits(digits) : fraction !== undefined ? "0" : "";
  return head + (fraction !== undefined && places > 0 ? `.${fraction.slice(0, places)}` : "");
}

export function parseAtoms(text: string, decimals: number): bigint | null {
  const parsed = /^(\d*)(?:\.(\d*))?$/.exec(String(text).replace(/,/g, "").trim());
  if (!parsed || (parsed[1] === "" && (parsed[2] ?? "") === "")) return null;
  const fraction = (parsed[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  return BigInt(parsed[1] || "0") * 10n ** BigInt(decimals) + BigInt(fraction || "0");
}

/** The field reads at typing precision; dust below it keeps every place, so a positive balance never reads "0". */
export function atomsToField(atoms: bigint, decimals: number): string {
  const places = typedPlaces(decimals);
  const floored = unitsAt({ n: atoms, scale: decimals }, places, "floor");
  if (floored === 0n && atoms > 0n) return fmtLive(exactText({ n: atoms, scale: decimals }), decimals);
  return fmtLive(exactText({ n: floored, scale: places }), places);
}

/** A number on its way: "12", "1.", ".5". */
const TYPING = /^\d*(?:\.\d*)?$/;

/**
 * What is typed or pasted, regrouped while it is a number on its way. Anything else stays as it came, less its grouping,
 * and the button says what is wrong with it (`amountProblem`): cleaned up here, -5 and 1e-3 would trade as 5 and 13.
 */
export function typedAmount(raw: string): TradeAmount {
  const [whole = "", ...rest] = raw.trim().split(".");
  const plain = [whole.replaceAll(",", ""), ...rest].join(".");
  const typed = TYPING.test(plain) ? groupDigits(plain.replace(/^0+(?=\d)/, "").replace(/^\./, "0.")) : plain;
  return { typed, mode: "typed", unit: "token" };
}

/** The typed text by the order form's own parser; "1." is 1 on its way to 1.5. */
const parseTyped = (amount: TradeAmount, decimals: number) => parseTradeAmount(amount.typed.replace(/\.$/, ""), decimals);

/** What needs no word of its own: nothing yet and zero are only missing, and more than Sui can carry is more than any wallet holds. */
const PLAIN: readonly AmountRefusal[] = ["empty", "zero", "overflow"];

/** Why what is typed is no amount of this coin, in the button's words. */
export function amountProblem(amount: TradeAmount, decimals: number): TradeBlock | null {
  if (amount.mode !== "typed") return null;
  const parsed = parseTyped(amount, decimals);
  return parsed.ok || PLAIN.includes(parsed.reason) ? null : amountBlock(parsed.reason);
}

/** Percentages floor only fractional atoms; a preset never loses coin precision in its text field, Max included. */
export function sellPresetAtoms(value: string, coin: SpendCoin): bigint {
  if (value === "max") return coin.atoms;
  const [whole = "0", fraction = ""] = value.split(".");
  const bps = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return coin.atoms * bps / 10_000n;
}

export function sellPresetAmount(value: string, coin: SpendCoin): TradeAmount {
  const atoms = sellPresetAtoms(value, coin);
  return { typed: groupDigits(exactText({ n: atoms, scale: coin.decimals })), mode: value === "max" ? "all" : "typed", unit: "token" };
}

/** Max of an exact balance: the trade sells every atom, and the field shows every one of them ("4,583.904703412"). */
export function exactMaxAmount(coin: SpendCoin): TradeAmount {
  return { ...sellPresetAmount("max", coin), fixedAtoms: coin.atoms };
}

export function balanceModeAtoms(mode: Exclude<TradeAmount["mode"], "typed">, balance: bigint | null): bigint | null {
  if (balance === null) return null;
  return balance / match(mode).with("quarter", () => 4n).with("half", () => 2n).with("all", () => 1n).exhaustive();
}

export function tokenAmountAtoms(amount: TradeAmount, coin: SpendCoin): bigint | null {
  if (amount.mode === "typed") {
    const parsed = parseTyped(amount, coin.decimals);
    if (parsed.ok) return parsed.atomic;
    return PLAIN.includes(parsed.reason) ? parseAtoms(amount.typed, coin.decimals) : null;
  }
  return amount.fixedAtoms ?? balanceModeAtoms(amount.mode, coin.atoms);
}

export function selectedSellPreset(amount: TradeAmount, coin: SpendCoin, percents: QuickPercents): AmountPick | null {
  if (amount.mode === "all") return amount.fixedAtoms === undefined || amount.fixedAtoms === coin.atoms ? "max" : null;
  const atoms = tokenAmountAtoms(amount, coin);
  if (atoms === null || atoms <= 0n) return null;
  return onlyPick(percents.map(percentPick).filter((pick) => atoms === tokenAmountAtoms(sellPresetAmount(pick, coin), coin)));
}

/** Two shares of a few atoms can floor to one amount: then neither is marked. */
const onlyPick = (equal: readonly AmountPick[]): AmountPick | null => (equal.length === 1 ? equal[0]! : null);

/** The pick a typed amount equals, read by the form's own parser. For fields that keep text only. */
export function typedPreset(typed: string, parse: (text: string) => bigint | null, figure: (pick: AmountPick) => string, percents: QuickPercents): AmountPick | null {
  const atoms = parse(typed);
  if (atoms === null || atoms <= 0n) return null;
  return onlyPick(amountPicks(percents).filter((pick) => parse(figure(pick)) === atoms));
}

const isBase = (coinType: string) => coinType === USDC_COIN_TYPE || coinType === SUI_COIN_TYPE;
export function tradeSide(inType: string, outType: string): SocialTradeSide {
  if (isBase(inType) !== isBase(outType)) return isBase(inType) ? "buy" : "sell";
  if (isBase(inType)) return inType === USDC_COIN_TYPE ? "buy" : "sell";
  return "buy";
}

/** Why the main button is off, in the button's own words. `field` is what the trader changes: a press goes there. `short`: the wallet holds less than the amount, so its balance is marked too. */
export type TradeBlock = Readonly<{ reason: string; tone?: "wrong"; field?: "pay" | "get" | "slippage"; short?: true }>;

export type TradeTicketCta = Readonly<{
  /** The verb. While the button is off it stays only when `block` is absent: a price or a wallet is being read. */
  label: string;
  enabled: boolean;
  action: "trade" | "sign-in" | null;
  busy: boolean;
  block?: TradeBlock;
}>;

/** What an off trade button without a reason waits for, read out. */
export const WAITING = { session: "Restoring your session", balance: "Checking your balance", price: "Finding the best price" } as const;

/** The one-press fix for a balance that could not be read. */
export const BALANCE_FAILED = "Balance didn’t load. Try again";

/** The coin takes no trades: no amount and no wallet changes that. */
export const NOT_TRADING: TradeBlock = { reason: "This coin isn’t trading right now", tone: "wrong" };

/** A good amount the coin gives no price for. */
export const NO_PRICE: TradeBlock = { reason: "Try another amount", tone: "wrong", field: "pay" };

/** A failure whose sentence and code stand on the line above the button. */
export const CANT_TRADE: TradeBlock = { reason: "Can’t trade right now", tone: "wrong" };

type CtaCopy = Readonly<{
  label: string;
  quotedLabel: string;
  busyLabel: string;
  insufficient: (gas: boolean) => TradeBlock;
  unavailable: (reason: NonNullable<NonNullable<TradeQuoteSnapshot["quote"]>["unavailable_reason"]>) => TradeBlock;
}>;

/** Every trade surface uses this order before enabling a money action. Copy stays with its presentation. */
export function tradeTicketCta(input: Readonly<{
  signedIn: boolean;
  sessionPending?: boolean;
  balanceKnown?: boolean;
  busy?: boolean;
  failed?: boolean;
  amount: bigint | null;
  /** What is typed is no amount at all (`amountProblem`). */
  problem?: TradeBlock | null;
  overBalance: boolean;
  snapshot: TradeQuoteSnapshot;
  nowMs: number;
  /** The quote is the browser's estimate: a priced one with no `quote_id` trades (the press seals it). */
  estimate?: boolean;
}>, copy: CtaCopy): TradeTicketCta {
  const off = (block?: TradeBlock, label = copy.label): TradeTicketCta => ({ label, enabled: false, action: null, busy: false, ...(block ? { block } : {}) });
  if (input.sessionPending) return off();
  if (!input.signedIn) return SIGN_IN;
  if (input.balanceKnown === false) return off({ reason: "Your wallet could not load", tone: "wrong" });
  if (input.busy) return { ...off(undefined, copy.busyLabel), busy: true };
  if (input.failed) return off(CANT_TRADE);
  if (input.problem) return off(input.problem);
  if (input.amount === null || input.amount <= 0n) return off({ reason: "Enter an amount", field: "pay" });
  if (input.overBalance) return off(copy.insufficient(false));
  return quotedCta(input, copy, off);
}

const SIGN_IN: TradeTicketCta = { label: "Sign in", enabled: true, action: "sign-in", busy: false };

/** The ticket's state from its quote, once the amount and balance allow a trade. */
function quotedCta(
  input: Readonly<{ snapshot: TradeQuoteSnapshot; nowMs: number; estimate?: boolean }>,
  copy: CtaCopy,
  off: (block?: TradeBlock, label?: string) => TradeTicketCta,
): TradeTicketCta {
  const { quote, error, loading } = input.snapshot;
  if (quote === null) return off(error !== null && !loading ? CANT_TRADE : undefined);
  if (quote.unavailable_reason !== null) return off(copy.unavailable(quote.unavailable_reason));
  const refused = match(quote.offer_refused)
    .with("insufficient_balance", () => off(copy.insufficient(quote.balance_failure?.reason === "gas")))
    .with("sign_in", () => SIGN_IN)
    .with("account_required", "blast_wallet_missing", () => off({ reason: "Your Blast wallet isn’t ready yet", tone: "wrong" }))
    .otherwise(() => null);
  if (refused !== null) return refused;
  // The browser's estimate stays live while the same amount is asked again: the press seals a fresh quote anyway.
  if (loading && input.estimate !== true) return off(undefined, copy.quotedLabel);
  // The browser's estimate has no `quote_id`: the press seals it.
  const tradable = (input.estimate === true && quote.quote_id === null) || isOffered(quote, input.nowMs);
  return tradable ? { label: copy.quotedLabel, enabled: true, action: "trade", busy: false } : off(undefined, copy.quotedLabel);
}
