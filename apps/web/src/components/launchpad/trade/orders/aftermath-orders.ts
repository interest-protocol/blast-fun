import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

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

export type Credential = Readonly<{ bytes: string; signature: string }>;
export type OrderFee = Readonly<{ feeBps: number; feeRecipient: string }>;
export type CoinAmount = Readonly<{ coin: string; amount: bigint }>;

export type LimitOrder = Readonly<{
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

export type DcaOrder = Readonly<{
  objectId: string;
  overview: Readonly<{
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

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: encode(body), signal });
  const text = await response.text();
  if (!response.ok) throw new OrderServiceError(response.status, text.slice(0, 300));
  return decode(text) as T;
}

/** Whether Aftermath already holds this wallet's public key (from its own app or an earlier order here). */
export async function isRegistered(walletAddress: string, signal?: AbortSignal): Promise<boolean> {
  const key = await post<string | null>("user-data/public-key", { walletAddress }, signal);
  return typeof key === "string" && key.length > 0;
}

export function register(walletAddress: string, credential: Credential): Promise<unknown> {
  return post("user-data/save-public-key", { walletAddress, ...credential });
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
  const { txKind } = await post<{ txKind: string }>("limit-orders/v1/transactions/create-order", { ...request, isSponsoredTx: false });
  return txKind;
}

export async function dcaOrderKind(request: DcaOrderRequest): Promise<string> {
  const { txKind } = await post<{ txKind: string }>("dca/v1/transactions/create-order", { ...request, isSponsoredTx: false });
  return txKind;
}

export function activeLimitOrders(walletAddress: string, credential: Credential, signal?: AbortSignal): Promise<LimitOrder[]> {
  return post("limit-orders/active", { walletAddress, ...credential }, signal);
}

export function pastLimitOrders(walletAddress: string, signal?: AbortSignal): Promise<LimitOrder[]> {
  return post("limit-orders/past", { walletAddress }, signal);
}

export function activeDcaOrders(walletAddress: string, signal?: AbortSignal): Promise<DcaOrder[]> {
  return post("dca/active", { walletAddress }, signal);
}

export function cancelOrder(kind: "limit" | "dca", walletAddress: string, credential: Credential, objectId: string): Promise<unknown> {
  return post(kind === "limit" ? "limit-orders/cancel" : "dca/cancel", { walletAddress, ...credential, orderObjectIds: [objectId] });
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
