import { BRIDGE_LOGO, nativeCoinLogo } from "#web/components/blast-ui/blocks/home/bridge/bridge-brands.ts";
import { MAYAN_BRIDGE_NETWORKS, mayanBridgeOutput } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { sharedCurrencyId } from "@blast/core/lib/sui/currency-id.ts";
import { coreCoin, fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { hasUnsureComma, compareExact, exactAtoms, exactNumber, groupedExact } from "@blast/core/web/exact-amount.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { U256_MAX, U64_MAX } from "#web/components/launchpad/trade/amount.ts";
import { atomsToField, parseAtoms, sellPresetAtoms } from "../trade/trade-ticket.ts";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";

import { diagnosticMessage } from "#web/lib/errors.ts";

import { BRIDGE_CHAINS, type BridgeChain } from "./bridge-config.ts";

/** A token people can send from a source chain. `mayan` is the address Mayan quotes it by. */
export type SourceToken = Readonly<{
  symbol: string;
  decimals: number;
  mayan: string;
  native: boolean;
  /** Atoms kept back so the wallet can still pay its network fee. */
  reserve: bigint;
  logo: string | null;
  name?: string;
  variant?: "native" | "bridged";
  standard?: "spl" | "spl2022";
}>;

export type ChainInfo = Readonly<{ label: string; logo: string; kind: "evm" | "solana"; chainId: number | null; tokens: readonly [SourceToken, SourceToken] }>;

/** Leave enough of the native coin for ordinary network fees when using Max. */
const NATIVE_RESERVE: Readonly<Record<BridgeChain, bigint>> = {
  base: 20_000_000_000_000n,
  ethereum: 2_000_000_000_000_000n,
  arbitrum: 50_000_000_000_000n,
  optimism: 20_000_000_000_000n,
  polygon: 300_000_000_000_000_000n,
  solana: 10_000_000n,
  avalanche: 20_000_000_000_000_000n,
  linea: 100_000_000_000_000n,
  unichain: 20_000_000_000_000n,
  hyperevm: 20_000_000_000_000_000n,
  monad: 20_000_000_000_000_000n,
};

function chainInfo(chain: BridgeChain): ChainInfo {
  const { chainId, label } = MAYAN_BRIDGE_NETWORKS[chain];
  const native = mayanBridgeOutput(chain, "native");
  return {
    label,
    logo: BRIDGE_LOGO[chain],
    kind: chain === "solana" ? "solana" : "evm",
    chainId: chainId || null,
    tokens: [
      { symbol: native.symbol, decimals: native.decimals, mayan: native.contract, native: true, reserve: NATIVE_RESERVE[chain], logo: nativeCoinLogo(chain) },
      { symbol: "USDC", name: "USD Coin", decimals: 6, mayan: MAYAN_BRIDGE_NETWORKS[chain].usdc, native: false, reserve: 0n, logo: BRIDGE_LOGO.usdc, standard: chain === "solana" ? "spl" : undefined },
    ],
  };
}

export const CHAINS = Object.fromEntries(BRIDGE_CHAINS.map((chain) => [chain, chainInfo(chain)])) as Readonly<Record<BridgeChain, ChainInfo>>;

/** Solana mints use case-sensitive base58; EVM addresses can have mixed-case checksums. */
export function sourceAddressKey(chain: BridgeChain, address: string): string {
  return chain === "solana" ? address : address.toLowerCase();
}

export type DestinationToken = Readonly<{
  symbol: "SUI" | "USDC";
  decimals: number;
  /** Mayan's request names the coin by this spelling, so SUI stays short. */
  coinType: string;
  /** The coin's `CoinMetadata` object, which an MCTP auction order signs as the coin to deliver. Without it that route is refused. */
  metadataId: string | undefined;
  /** The coin's `Currency` object, which a Fast MCTP auction order signs. */
  currencyId: string;
  logo: string;
}>;

function destination(symbol: DestinationToken["symbol"], coinType: string): DestinationToken {
  // Every list has both, each with its decimals as on chain, or the list is refused.
  const { decimals, metadataId } = coreCoin(coinType)!;
  return { symbol, decimals, coinType, metadataId, currencyId: sharedCurrencyId(coinType), logo: symbol === "SUI" ? BRIDGE_LOGO.sui : BRIDGE_LOGO.usdc };
}

/** The two coins the Bridge delivers on Sui, from the coin list. A page without the list throws here, before there is an order. */
export const bridgeDestinations = fromCatalog((): Readonly<Record<DestinationToken["symbol"], DestinationToken>> => ({
  SUI: destination("SUI", "0x2::sui::SUI"),
  USDC: destination("USDC", USDC_COIN_TYPE),
}));

/** The most a source chain can carry: 20 POL is more atoms than a Sui coin can have. */
export const sourceMax = (chain: BridgeChain): bigint => (CHAINS[chain].kind === "evm" ? U256_MAX : U64_MAX);

/** Validate before parsing so signs, exponents and excess precision cannot change a send. `max`: what the chain that sends it can carry. */
export function parseBridgeAmount(text: string, decimals: number, max = U64_MAX): { atoms: bigint | null; error?: string } {
  const value = text.trim();
  if (value === "" || value === ".") return { atoms: null };
  if (value.length > 128 || hasUnsureComma(text) || !/^(?:\d*|\d{1,3}(?:,\d{3})+)(?:\.\d*)?$/.test(value)) {
    return { atoms: null, error: diagnosticMessage("Enter a positive number like 0.01.", { code: "bridge_amount_invalid" }) };
  }
  if ((value.split(".")[1]?.length ?? 0) > decimals) {
    return { atoms: null, error: diagnosticMessage(decimals === 0 ? "Enter a whole number." : `Use up to ${decimals} decimal places.`, { code: "bridge_amount_precision" }) };
  }
  const atoms = parseAtoms(value, decimals, max);
  if (atoms === null && !value.endsWith(".")) return { atoms, error: diagnosticMessage("Enter a smaller amount.", { code: "bridge_amount_too_large" }) };
  return { atoms: atoms === 0n ? null : atoms };
}

/** The full source precision, including token balances smaller than one millionth. */
export function bridgeAmountField(atoms: bigint, decimals: number): string {
  return groupedExact({ n: atoms, scale: decimals }, decimals);
}

/**
 * The balance line, short and never rounded up: millions as 9.3M, thousands to
 * six significant digits, less to six places. A balance too small for six places
 * shows in full. Max fills the field with the exact amount.
 */
export function bridgeBalanceText(atoms: bigint, decimals: number): string {
  const short = atomsToField(atoms, decimals);
  if (atoms !== 0n && !/[1-9]/.test(short)) return bridgeAmountField(atoms, decimals);
  const value = Number(short.replaceAll(",", ""));
  if (value >= 1_000_000) return millionsFormat.format(cutDigits(value, 3));
  return value >= 1_000 ? amountText(value, decimals) : short;
}

const millionsFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

/** Apply the preset to the balance available after the native fee reserve. */
export function presetField(balance: bigint, token: SourceToken, preset: AmountPick): string {
  const spendable = balance - (token.native ? token.reserve : 0n);
  const atoms = sellPresetAtoms(preset, { atoms: spendable > 0n ? spendable : 0n, decimals: token.decimals });
  return bridgeAmountField(atoms, token.decimals);
}

/** True when the amount, plus the fee reserve for a native token, is more than the balance. */
export function exceedsBalance(atoms: bigint, balance: bigint, token: SourceToken): boolean {
  return atoms + (token.native ? token.reserve : 0n) > balance;
}

/** The parts of a Mayan quote the card shows. */
export type QuoteFacts = Readonly<{
  expectedAmountOut: number;
  minReceived: number;
  /** Mayan's fee in dollars; null or absent when the quote does not say. */
  fee?: number | null;
  etaSeconds?: number;
  /** The amount sent, in tokens, and its USD value from the Blink quote, to show the fee in the source token too. */
  amountIn?: number;
  amountInUsd?: number;
}>;

export type QuoteRows = Readonly<{ amount: string; minimum: string; fee: string; eta: string }>;

const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The significant digits an amount shows. */
export const SHOWN_DIGITS = 6;

/**
 * Drops digits instead of rounding, so a minimum never shows more than Mayan guarantees.
 * Cut here too because Firefox before 116 ignores `roundingMode` and rounds up.
 */
export function amountText(value: number, decimals: number, digits = SHOWN_DIGITS): string {
  return new Intl.NumberFormat("en-US", { maximumSignificantDigits: digits, maximumFractionDigits: Math.min(decimals, 8), roundingMode: "trunc" }).format(cutDigits(value, digits));
}

/**
 * `value` cut, never rounded, to `digits` significant digits. It cuts the
 * shortest decimal text of the number, so no multiplication adds float noise.
 */
export function cutDigits(value: number, digits: number): number {
  if (value === 0 || !Number.isFinite(value)) return value;
  const [mantissa = "", exponent = "0"] = value.toExponential().split("e");
  const sign = mantissa.startsWith("-") ? "-" : "";
  const kept = mantissa.replace(/[-.]/g, "").slice(0, digits);
  return Number(`${sign}${kept[0]}.${kept.slice(1) || "0"}e${exponent}`);
}

function feeText(quote: QuoteFacts, from: SourceToken): string {
  const { fee } = quote;
  // A quote without a fee says nothing about it: never show that as $0.00.
  if (fee === null || fee === undefined) return NO_VALUE;
  const usd = fee > 0 && fee < 0.01 ? "< $0.01" : usdFormat.format(fee);
  const { amountIn, amountInUsd } = quote;
  // USDC is already dollars: one unit says it.
  if (!fee || !amountIn || !amountInUsd || from.symbol === "USDC") return usd;
  return `${amountText((fee * amountIn) / amountInUsd, from.decimals, 3)}\u00a0${from.symbol} · ${usd}`;
}

/** An amount from Mayan (a number or decimal text) with its symbol, to six significant digits. */
export function displayAmount(value: number | string, symbol: string): string {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? `${amountText(number, 9)}\u00a0${symbol}` : `${value}\u00a0${symbol}`;
}

function etaText(seconds: number): string {
  return seconds < 60 ? `About ${Math.max(seconds, 1)}\u00a0s` : `About ${Math.round(seconds / 60)}\u00a0min`;
}

/** Rows under the amount: what arrives, the floor (slippage included), Mayan's fee and time. */
export function quoteRows(quote: QuoteFacts, from: SourceToken, to: DestinationToken): QuoteRows {
  const seconds = quote.etaSeconds;
  return {
    amount: amountText(quote.expectedAmountOut, to.decimals),
    minimum: amountText(quote.minReceived, to.decimals),
    fee: feeText(quote, from),
    eta: typeof seconds === "number" ? etaText(seconds) : NO_VALUE,
  };
}

/** A coarse USD band for analytics: the BLINK cap is about $300. */
export function usdBand(usd: number | undefined): string {
  if (usd === undefined) return "unknown";
  if (usd < 10) return "<10";
  if (usd < 100) return "10-100";
  if (usd < 250) return "100-250";
  return "250+";
}

/** Mayan's explorer status, as the card shows it. */
export type TransferState = "pending" | "done" | "refunded" | "failed";

export function transferState(clientStatus: string | null | undefined): TransferState {
  if (clientStatus === "COMPLETED") return "done";
  if (clientStatus === "REFUNDED") return "refunded";
  return "pending";
}

type QuoteFailure = Readonly<{ code?: unknown; message?: unknown; data?: { minAmountIn?: unknown; maxAmountIn?: unknown } | null }>;

/** USDC is the coin most likely to have a price, so offer it unless it is the coin that failed. */
function noRouteText(chain: ChainInfo, token: SourceToken): string {
  const isUsdc = token.mayan.toLowerCase() === chain.tokens[1].mayan.toLowerCase();
  return `No route for ${token.symbol}. ${isUsdc ? "Try another chain" : "Choose USDC as the coin to send"}. Code: bridge_no_route.`;
}

/** Mayan names its current limit only in the message, in the source coin. Cut, so the figure still fits. */
function overLimitText(message: unknown, token: SourceToken): string {
  const stated = typeof message === "string" ? /Max per swap: (\d+(?:\.\d+)?)/.exec(message)?.[1] : undefined;
  const limit = stated === undefined ? null : `Max right now: ${amountText(Number(stated), token.decimals, 4)}\u00a0${token.symbol}.`;
  return `${limit ?? "Try a smaller amount."} Code: bridge_amount_too_large.`;
}

/** Mayan can omit a bound or report a minimum below the amount it just refused. */
function amountLimitText(small: boolean, value: unknown, token: SourceToken, amountIn64?: string): string {
  const limit = typeof value === "number" && value > 0 ? exactNumber(value) : null;
  const amount = exactAtoms(amountIn64, token.decimals);
  const consistent = limit && (!amount || compareExact(limit, amount) === (small ? 1 : -1));
  const hint = consistent
    ? `${small ? "Minimum" : "Maximum"} is ${value}\u00a0${token.symbol}.`
    : `Try a ${small ? "larger" : "smaller"} amount.`;
  return `${hint} Code: bridge_amount_too_${small ? "small" : "large"}.`;
}

/** A short sentence for a failed quote, in Mayan's limits where it gives them. */
export function quoteErrorText(error: unknown, chain: ChainInfo, token: SourceToken, amountIn64?: string): string {
  const { code, data, message } = (error ?? {}) as QuoteFailure;
  if (isPausedError(error)) return PAUSED_TEXT;
  if (code === "TOKEN_NOT_FOUND") return `Mayan doesn’t support ${token.symbol} on ${chain.label}. Choose another coin. Code: bridge_token_not_found.`;
  if (code === "BRIDGE_SLIPPAGE_LIMIT") return "No quote within 5% slippage. Try another amount. Code: bridge_slippage_limit.";
  if (code === "ROUTE_NOT_FOUND") {
    if (typeof message === "string" && /aggregator error: http error|price unavailable/i.test(message)) return QUOTE_FAILED_TEXT;
    if (typeof message === "string" && /liquidity unavailable/i.test(message)) return "No liquidity at this amount. Try another amount or coin. Code: bridge_liquidity.";
    return noRouteText(chain, token);
  }
  if (code === "BRIDGE_LIMIT_EXCEEDED" || code === "ALLOWANCE_TOO_LOW") return overLimitText(message, token);
  if (code === "AMOUNT_TOO_SMALL") return amountLimitText(true, data?.minAmountIn, token, amountIn64);
  if (code === "AMOUNT_TOO_LARGE") return amountLimitText(false, data?.maxAmountIn, token, amountIn64);
  return QUOTE_FAILED_TEXT;
}

export const PAUSED_TEXT = "Paused. You can still deposit on Sui. Code: bridge_paused.";
export const QUOTE_FAILED_TEXT = "Couldn’t get a price. Code: bridge_quote_failed.";
export const BALANCE_FAILED_TEXT = "Couldn’t load your balance. Code: bridge_balance_failed.";
export const TOKENS_FAILED_TEXT = "Couldn’t load tokens. Code: bridge_tokens_failed.";
export const LOAD_FAILED_TEXT = "Bridge to Sui couldn’t load. Code: bridge_load_failed.";
export const SEND_FAILED_TEXT = "Didn’t start. Check your wallet first. Code: bridge_send_failed.";
export const SEND_UNSECURED_TEXT = "Close any other Bridge tabs, then reload. Code: bridge_send_unsecured.";

/** An EVM send with no clear answer; `chain` is where it was asked, when the record says. */
export function unconfirmedSendText(chain: string | null): string {
  return `Maybe sent. Check ${chain ?? "wallet"}, cancel what’s pending. Code: bridge_send_unconfirmed.`;
}

/**
 * This SDK version is too old for Mayan: their SDK throws 9999 and their price API
 * answers `SDK_VERSION_TOO_OLD`. The card pauses and we upgrade.
 */
export function isPausedError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 9999 || code === "9999" || code === "SDK_VERSION_TOO_OLD";
}

/** What the main button says and does, in the order the checks run. */
export type BridgeAction =
  | Readonly<{ kind: "paused" | "enter" | "balance" | "short" | "quoting" | "refused" | "busy" }>
  /** The account is on its way. `connect`: connecting a wallet comes after it, so the button already says so. */
  | Readonly<{ kind: "wait"; connect: boolean }>
  | Readonly<{ kind: "signIn" | "connect" | "switch" | "retry" | "approve" | "requote" | "checkSolana" | "checkedWallet" | "bridge" }>;

export type ActionInput = Readonly<{
  paused: boolean;
  signedIn: boolean;
  blastAddress: string | null;
  sourceConnected: boolean;
  wrongChain: boolean;
  atoms: bigint | null;
  balanceReady: boolean;
  insufficient: boolean;
  quoting: boolean;
  /** The quote failed for a reason a second ask may fix. */
  quoteFailed: boolean;
  /** Mayan refused this amount or pair: only a change of inputs gets a price. */
  quoteRefused?: boolean;
  hasQuote: boolean;
  busy: boolean;
  solanaPending?: boolean;
  /** An EVM send from this wallet got no clear answer: it may have gone out. */
  evmUnconfirmed?: boolean;
  needsApproval: boolean;
  rateChanged: boolean;
}>;

export function bridgeAction(input: ActionInput): BridgeAction {
  return walletStep(input) ?? amountStep(input);
}

/** What stands between the person and a send, whatever is typed. */
function walletStep(input: ActionInput): BridgeAction | null {
  // A send that may have gone out is settled first: that asks nothing of Mayan.
  if (input.paused && !input.evmUnconfirmed && !input.solanaPending) return { kind: "paused" };
  if (!input.signedIn) return { kind: "signIn" };
  if (!input.blastAddress) return { kind: "wait", connect: !input.sourceConnected };
  if (!input.sourceConnected) return { kind: "connect" };
  // Clearing a held EVM send needs no chain, so it comes before a switch.
  if (input.evmUnconfirmed && !input.busy) return { kind: "checkedWallet" };
  if (input.wrongChain) return { kind: "switch" };
  if (input.busy) return { kind: "busy" };
  if (input.solanaPending) return { kind: "checkSolana" };
  return null;
}

/** The typed amount's next step. */
function amountStep(input: ActionInput): BridgeAction {
  if (input.atoms === null) return { kind: "enter" };
  if (!input.balanceReady) return { kind: "balance" };
  if (input.insufficient) return { kind: "short" };
  if (input.quoteFailed && !input.quoting) return { kind: "retry" };
  if (input.quoteRefused && !input.quoting) return { kind: "refused" };
  if (input.quoting || !input.hasQuote) return { kind: "quoting" };
  if (input.needsApproval) return { kind: "approve" };
  if (input.rateChanged) return { kind: "requote" };
  return { kind: "bridge" };
}

/** The card's one message line, above the button. */
export type CardLine = Readonly<{ tone: "error" | "note"; text: string; /** The Solana transaction it speaks of. */ signature?: string }>;

/** The Solana transaction a line links: its own, else the send still pending. */
export function lineSignature(line: CardLine, pending: string | null): string | null {
  return line.signature ?? pending;
}

export const solanaTransactionUrl = (signature: string) => `https://explorer.solana.com/tx/${encodeURIComponent(signature)}`;

/** One line at a time, the most urgent first. */
export function cardLine({ error, busy, held, note }: Readonly<{
  error: string | null;
  /** The button says what the person's wallet is asked to do. */
  busy: boolean;
  /** A send that may have gone out holds the next one. */
  held: string | null;
  note: CardLine | null;
}>): CardLine | null {
  if (error) return { tone: "error", text: error };
  if (busy) return null;
  if (held) return { tone: "error", text: held };
  return note;
}
