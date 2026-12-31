import type { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress, fromBase64, toHex } from "@mysten/sui/utils";

import { STEP_MS } from "#web/components/social/trade/trade-turns.ts";

import type { SentAnswer } from "../open-trade.ts";
import { AFTERMATH_ORIGIN } from "./aftermath-origin.ts";

/**
 * Limit and DCA orders on Blast coins through Aftermath's order service
 * (owner decision 2026-12-17). Aftermath's keeper fills an order with a normal
 * router route (`order::begin_tx` → route → `order::finish_tx`), and its router
 * routes SUI-quoted Blast curves ("BlastFun") and graduated pools, so the same
 * orders work on both. Verified on mainnet by dry run; see the PR.
 *
 * The browser calls the service directly (it answers CORS for any origin).
 * Bigints travel as strings with an `n` suffix, both ways, as the SDK sends them.
 */
const API = `${AFTERMATH_ORIGIN}/api`;

export const SUI_TYPE = normalizeStructTag("0x2::sui::SUI");
/** The one message Aftermath's own app signs to register a wallet and to read or cancel its limit orders. */
export const TERMS_MESSAGE = "Aftermath Terms and Conditions";
/** Each order holds back this much SUI for its keeper's gas: once per limit order, once per DCA trade. */
export const KEEPER_GAS_ATOMS = 50_000_000n;
/** Aftermath refuses a limit order worth less than this (`limit-orders/min-order-size-usd`). */
export const LIMIT_MIN_USD = 5;
// DCA has no such minimum: Aftermath publishes none (no `dca/min-order-size-usd`, none in its SDK's dca
// package, checked 2026-12-18); ours is `DCA_TRADE_MIN_USD` (order-math.ts).
/** The slippage Blast lets Aftermath's router take on a swap into the quote coin (1%). */
export const SWAP_SLIPPAGE_BPS = 100;

export type Credential = Readonly<{ bytes: string; signature: string }>;
export type OrderFee = Readonly<{ feeBps: number; feeRecipient: string }>;
export type OrderSteps = Readonly<{
  /** The last thing before the wallet is asked: throws when the order would no longer be placed. */
  checkPrice: () => Promise<void>;
  /** The last thing before signed bytes go out: throws when nothing may be sent any more. */
  beforeSend: () => Promise<void>;
  /** Sends signed bytes, and keeps them for the coin's forms until the answer is in. */
  sent: <Answer extends SentAnswer>(bytes: Uint8Array, send: () => Promise<Answer>) => Promise<Answer>;
}>;
export type CoinAmount = Readonly<{ coin: string; amount: bigint }>;

export type LimitOrder = Readonly<{
  recipient?: string;
  objectId: string;
  allocatedCoin: CoinAmount;
  /** The least the order accepts in return: allocated × its rate. */
  buyCoin: CoinAmount;
  currentAmountSold: bigint;
  currentAmountBought: bigint;
  created: Readonly<{ timestamp: number; txnDigest: string }>;
  finished?: Readonly<{ timestamp: number; txnDigest: string }> | null;
  expiryTimestamp: number;
  status: "Active" | "Canceled" | "Failed" | "Filled" | "Expired" | "StopLossTriggered";
  outputToInputStopLossExchangeRate?: number | null;
}>;

// The service sends plain decimal strings inside trades, even when totals use the SDK bigint suffix.
type TradeAmount = Readonly<{ coin: string; amount: string | bigint }>;
export type DcaOrder = Readonly<{
  objectId: string;
  trades: readonly Readonly<{ allocatedCoin: TradeAmount; buyCoin: TradeAmount; txnDigest: string; txnTimestamp: number }>[];
  failed: readonly Readonly<{ timestamp: number; reason?: string }>[];
  overview: Readonly<{
    recipient?: string;
    created: Readonly<{ timestamp: number; txnDigest: string }>;
    allocatedCoin: CoinAmount;
    buyCoin: CoinAmount;
    totalSpent: bigint;
    intervalMs: number;
    totalTrades: number;
    tradesRemaining: number;
    nextTrade?: Readonly<{ timestamp: number }> | null;
  }>;
}>;

export class OrderServiceError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(status: number, body: string) {
    super(`Aftermath answered ${status}`);
    this.status = status;
    this.body = body;
  }
}

const encode = (value: unknown) => JSON.stringify(value, (_, item: unknown) => (typeof item === "bigint" ? `${item}n` : item));
const decode = (text: string): unknown => JSON.parse(text, (_, item: unknown) => (typeof item === "string" && /^-?\d+n$/.test(item) ? BigInt(item.slice(0, -1)) : item));

/** One call to Aftermath's API, bigints encoded both ways. */
export async function aftermathPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: encode(body), signal: signal ?? AbortSignal.timeout(STEP_MS) });
  const text = await response.text();
  if (!response.ok) throw new OrderServiceError(response.status, text.slice(0, 300));
  return decode(text) as T;
}

/** Whether Aftermath already holds this wallet's public key (from its own app or an earlier order here). */
export async function isRegistered(walletAddress: string, signal?: AbortSignal): Promise<boolean> {
  const key = await aftermathPost<string | null>("user-data/public-key", { walletAddress }, signal);
  return typeof key === "string" && key.length > 0;
}

export function register(walletAddress: string, credential: Credential): Promise<unknown> {
  return aftermathPost("user-data/save-public-key", { walletAddress, ...credential });
}

export type LimitOrderRequest = Readonly<{
  walletAddress: string;
  allocateCoinType: string;
  allocateCoinAmount: bigint;
  buyCoinType: string;
  expiryDurationMs: number;
  outputToInputExchangeRate: number;
  outputToInputStopLossExchangeRate?: number;
  integratorFee?: OrderFee;
}>;

export type DcaOrderRequest = Readonly<{
  customRecipient?: string;
  walletAddress: string;
  allocateCoinType: string;
  allocateCoinAmount: bigint;
  buyCoinType: string;
  frequencyMs: number;
  tradesAmount: number;
  delayTimeMs: number;
  maxAllowableSlippageBps: number;
  coinPerTradeAmount: bigint;
  strategy?: Readonly<{ minPrice: bigint; maxPrice: bigint }>;
  integratorFee?: OrderFee;
}>;

/** The order's unsigned transaction kind (base64). The wallet pays its own gas. */
export async function limitOrderKind(request: LimitOrderRequest): Promise<string> {
  const { txKind } = await aftermathPost<{ txKind: string }>("limit-orders/v1/transactions/create-order", { ...request, isSponsoredTx: false });
  return txKind;
}

export async function dcaOrderKind(request: DcaOrderRequest): Promise<string> {
  const { txKind } = await aftermathPost<{ txKind: string }>("dca/v1/transactions/create-order", { ...request, isSponsoredTx: false });
  return txKind;
}

export function activeLimitOrders(walletAddress: string, credential: Credential, signal?: AbortSignal): Promise<LimitOrder[]> {
  return aftermathPost("limit-orders/active", { walletAddress, ...credential }, signal);
}

export function pastLimitOrders(walletAddress: string, signal?: AbortSignal): Promise<LimitOrder[]> {
  return aftermathPost("limit-orders/past", { walletAddress }, signal);
}

export function pastDcaOrders(walletAddress: string, signal?: AbortSignal): Promise<DcaOrder[]> {
  return aftermathPost("dca/past", { walletAddress }, signal);
}

export function activeDcaOrders(walletAddress: string, signal?: AbortSignal): Promise<DcaOrder[]> {
  return aftermathPost("dca/active", { walletAddress }, signal);
}

/** Aftermath answers `true` once the order is cancelled; `false` means it is still open. */
export async function cancelOrder(kind: "limit" | "dca", walletAddress: string, credential: Credential, objectId: string): Promise<void> {
  const done = await aftermathPost(kind === "limit" ? "limit-orders/cancel" : "dca/cancel", { walletAddress, ...credential, orderObjectIds: [objectId] });
  if (done !== true) throw new OrderServiceError(200, "not cancelled");
}

type MoveCall = Readonly<{ package: string; module: string; function: string }>;

const REDEEM_FUNDS: MoveCall = { package: "0x2", module: "coin", function: "redeem_funds" };
/** Aftermath's own order contracts: mainnet packages, read 2026-12-17. */
const LIMIT_ORDER_PACKAGE = "0xe57ee3613b7dece546f8a2d8a53145cbab41d32b86037b94f9ebfcbcfa66885a";
const DCA_ORDER_PACKAGE = "0x409e2ace51cc5821be41a667e4cb9afa64cde49a7f940c68109db24b39ca93b8";

/**
 * The only Move calls an order transaction may make: 0x2 withdrawing the allocation from the
 * wallet, then Aftermath's own order contract. Anything else, or any transfer, is refused before
 * the wallet signs. If Aftermath upgrades a package, orders stop with a clear error until this
 * list follows.
 */
export const ORDER_CALLS: Readonly<Record<"limit" | "dca", readonly MoveCall[]>> = {
  limit: [
    REDEEM_FUNDS,
    { package: LIMIT_ORDER_PACKAGE, module: "order", function: "create_order_with_integrator_fee" },
    { package: LIMIT_ORDER_PACKAGE, module: "order", function: "create_order" },
  ],
  dca: [
    REDEEM_FUNDS,
    { package: DCA_ORDER_PACKAGE, module: "order", function: "create_order_with_fee" },
    { package: DCA_ORDER_PACKAGE, module: "order", function: "create_order" },
  ],
};

type OrderCommand = Readonly<{ $kind: string; MoveCall?: MoveCall | null }>;

/** The first command an order transaction should not contain, or null when every one is expected. */
export function unexpectedCommand(kind: "limit" | "dca", commands: readonly OrderCommand[]): string | null {
  const allowed = new Set(ORDER_CALLS[kind].map(callTarget));
  for (const command of commands) {
    if (command.$kind === "SplitCoins" || command.$kind === "MergeCoins") continue;
    const target = command.MoveCall ? callTarget(command.MoveCall) : null;
    if (command.$kind !== "MoveCall" || target === null || !allowed.has(target)) return target ?? command.$kind;
  }
  return null;
}

/** The pinned DCA package takes its output address as argument seven. */
export function matchesDcaRecipient(tx: Transaction, recipient: string) {
  const { commands, inputs } = tx.getData();
  const calls = commands.filter(command => command.MoveCall?.module === "order");
  const arg = calls[0]?.MoveCall?.arguments[6];
  const index = arg?.$kind === "Input" ? arg.Input : undefined;
  const bytes = index === undefined ? undefined : inputs[index]?.Pure?.bytes;
  return calls.length === 1 && !!bytes && "0x" + toHex(fromBase64(bytes)) === normalizeSuiAddress(recipient);
}

function callTarget(call: MoveCall): string {
  return `${normalizeSuiAddress(call.package)}::${call.module}::${call.function}`;
}

const credentialKey = (address: string) => `blast.aftermath-credential.${normalizeSuiAddress(address)}`;

/** The wallet's saved signature of the terms message, if it signed one in this browser. */
export function savedCredential(address: string, storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Credential | null {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(credentialKey(address)) ?? "null");
    if (saved && typeof saved === "object" && "bytes" in saved && "signature" in saved && typeof saved.bytes === "string" && typeof saved.signature === "string") {
      return { bytes: saved.bytes, signature: saved.signature };
    }
  } catch {
    // A corrupt entry is the same as none: the next order asks for the signature again.
  }
  return null;
}

export function saveCredential(address: string, credential: Credential, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(credentialKey(address), JSON.stringify(credential));
  } catch {
    // Private mode: the signature lasts for this page only.
  }
}

export function forgetCredential(address: string, storage: Pick<Storage, "removeItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.removeItem(credentialKey(address));
  } catch {
    // Nothing to forget.
  }
}

export const sameCoin = (a: string, b: string) => normalizeStructTag(a) === normalizeStructTag(b);
