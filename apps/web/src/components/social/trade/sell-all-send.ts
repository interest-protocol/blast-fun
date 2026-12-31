import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { TRADE_BATCH_MAX, type BatchTrade, type TradeBatchReason } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";
import { diagnosticMessage, publicErrorCopy, publicErrorMessage } from "#web/lib/errors.ts";

import { SALE_FAILED } from "../app-home/trade-receipt-toast.tsx";
import { askForBatch, batchSigner, BatchStopped, sendBatch, signBatch, type BatchAsk, type BatchDependencies, type BatchSigner, type Landed, type SignedBatch } from "./batch-send.ts";
import { boundsOf, sentTradeCheck } from "./sent-trade-check.ts";
import { sentTrades, type SentTrade } from "./sent-trades.ts";
import type { TradeKit, TradeLook } from "./trade-kit.ts";
import { inTime, inTurn, NotSent, STEP_MS } from "./trade-turns.ts";

/**
 * Sells many coins with one wallet pop-up (Jose, 2026-12-24): the server puts every coin it can in one transaction,
 * the wallet signs exactly that, and only coins that did not fit wait for a second one, once the first has landed.
 */

type Sale = Extract<BatchTrade, { kind: "sale" }>;

/** Why a coin stays: what the server says, or an earlier sale of it that may still go through. */
export type KeptReason = TradeBatchReason | "open_sale";

/** A coin to sell, and the least the trader saw it bring. */
type SaleCoin = Readonly<{ coinType: string; symbol: string; atoms: string; minOut: bigint; launchId?: string }>;

export type SellAllStep = Readonly<{
  phase: "preparing" | "signing" | "selling";
  /** Which transaction this is, from 1. */
  sale: number;
  /** Coins wait for one more after it. */
  more: boolean;
  /** How many coins the transactions before it sold. */
  sold: number;
  /** The trader's own wallet asks before it signs; a Blast wallet does not. */
  asks: boolean;
  /** Blast did not pay the network fee of this transaction or of one before it. */
  walletPays: boolean;
}>;

export type SellAllInput = Readonly<{
  payout: Sale["payout"];
  slippageBps: number;
  coins: readonly SaleCoin[];
  /** The wallet the list on screen belongs to. */
  walletAddress: string;
  onStep?: (step: SellAllStep) => void;
}>;

export type SellAllEnd = Readonly<{
  /** The coins of the transactions that landed. */
  sold: readonly string[];
  /** What came in, in the payout's atoms, less the fee in it that the wallet paid itself. */
  received: bigint;
  /** The last transaction that landed. */
  digest: string | null;
  /** Why each coin that was left out stayed. */
  kept: ReadonlyMap<string, KeptReason>;
  stopped: SaleStop | null;
}>;

/** Why a sale ended with coins left to sell. `unsettled`: `coins` were sent, and Sui has not said how it ended. */
export type SaleStop =
  | Readonly<{ kind: "cancelled" | "failed"; message: string; digest?: string }>
  | Readonly<{ kind: "unsettled"; coins: readonly string[]; digest: string; check: () => Promise<TradeLook> }>;

/**
 * How long a sale Sui does not show keeps its coins out of the next one. After that one may go that uses up the same
 * coin object, because Sui runs only one of the two (`canBothLand`).
 */
const HELD_UP_MS = 3 * 60_000;
/** After this many transactions that failed on Sui the trader decides. Each names its coin, which then stays. */
const FAILURES_MAX = 3;
const NOT_STARTED = "The sale could not start. Check your connection and try again.";

class SaleStopped extends Error {
  readonly why: SaleStop;
  constructor(why: SaleStop) {
    super("The sale stopped.");
    this.why = why;
  }
}

/** Coins of this transaction that an earlier sale may sell too: it goes without them. */
class SellsTwice extends Error {
  readonly coins: readonly SaleCoin[];
  constructor(coins: readonly SaleCoin[]) {
    super("An earlier sale of these coins may still go through.");
    this.coins = coins;
  }
}

function stopOf(error: unknown): SaleStop {
  if (error instanceof SaleStopped) return error.why;
  if (error instanceof BatchStopped) return { kind: error.why === "cancelled" ? "cancelled" : "failed", message: error.message };
  if (error instanceof NotSent) return { kind: "failed", message: diagnosticMessage(error.message, { code: "not_sent" }) };
  return { kind: "failed", message: publicErrorMessage(error, "The sale stopped. Check your activity before trying again.") };
}

/** Sells the coins; it never throws, and says what sold, what stayed and why it stopped. */
export async function sellAllCoins(kit: Pick<TradeKit, "batch">, input: SellAllInput): Promise<SellAllEnd> {
  const sold: string[] = [];
  const kept = new Map<string, KeptReason>();
  let received = 0n;
  let digest: string | null = null;
  let stopped: SaleStop | null = null;
  try {
    // Its code may never come: without an end, every ticked coin would stay locked.
    const deps = await inTime(() => kit.batch(), STEP_MS, () => new Error(NOT_STARTED)).catch(() => ({ refused: NOT_STARTED }));
    if ("refused" in deps) throw new BatchStopped(deps.refused);
    const { signer, asks } = await batchSigner(deps, input.walletAddress);
    let waiting = input.coins;
    let failures = 0;
    let walletPays = false;
    for (let sale = 1; waiting.length > 0; sale += 1) {
      // A sale shares the wallet's line with every other trade: its coins, and the gas a wallet may have to pay itself.
      const { next, landed, failed, payer } = await inTurn(signer.address, null, () => sellOnce(deps, input, { coins: waiting, kept, signer, step: { sale, asks, walletPays, sold: sold.length } }));
      walletPays ||= payer === "wallet";
      // One that failed sold nothing, and still cost a wallet that pays its own fee.
      if (failed?.transaction) received += paidIn(failed.transaction, signer.address, input.payout);
      if (failed) {
        failures += 1;
        if (failures >= FAILURES_MAX || next.length === 0) throw failed.stop;
      }
      if (landed) {
        received += paidIn(landed.transaction, signer.address, input.payout);
        digest = landed.transaction.digest;
        sold.push(...landed.coins);
      }
      waiting = next;
    }
  } catch (error) {
    stopped = stopOf(error);
  }
  return { sold, received, digest, kept, stopped };
}

/** `next`: the coins that wait. */
type SoldOnce = Readonly<{
  next: readonly SaleCoin[];
  landed: Readonly<{ transaction: Landed; coins: readonly string[] }> | null;
  failed: Readonly<{ stop: SaleStopped; transaction: Landed | null }> | null;
  payer: "blast" | "wallet" | null;
}>;
type OneSale = Readonly<{ coins: readonly SaleCoin[]; kept: Map<string, KeptReason>; signer: BatchSigner; step: Pick<SellAllStep, "sale" | "asks" | "sold" | "walletPays"> }>;

/**
 * One transaction, from its prices to its end, and the coins that wait for the next one. A coin that stays goes into
 * `kept`. `failed`: Sui sold nothing. When it named the coin, the others go without that one; else none waits.
 */
async function sellOnce(deps: BatchDependencies, input: SellAllInput, { coins, kept, signer, step }: OneSale): Promise<SoldOnce> {
  const asked = new Map(coins.slice(0, TRADE_BATCH_MAX).map((coin) => [normalizeStructTag(coin.coinType), coin]));
  const rest = coins.slice(TRADE_BATCH_MAX);
  const own = (type: string) => asked.get(type)!;
  input.onStep?.({ phase: "preparing", more: rest.length > 0, ...step });
  const open = await openSales(deps, signer.address, asked);
  const leaveOut = (held: readonly SaleCoin[]) => {
    for (const coin of held) {
      kept.set(coin.coinType, "open_sale");
      asked.delete(normalizeStructTag(coin.coinType));
    }
  };
  leaveOut(open.filter(({ sentAt }) => Date.now() - sentAt < HELD_UP_MS).flatMap((sent) => soldBy(sent, asked)));
  if (asked.size === 0) return { next: rest, landed: null, failed: null, payer: null };
  const build = await askForBatch(deps, [...asked].map(([type, coin]) => askOf(input, type, coin)), signer.address);
  for (const { coin_type, reason } of build.left_out) kept.set(own(coin_type).coinType, reason);
  const next = [...build.later.map(own), ...rest];
  if (next.length >= asked.size + rest.length) throw stoppedBy(publicErrorCopy("service_unavailable"), "service_unavailable");
  const { transaction, trades } = build;
  if (transaction === null) return { next, landed: null, failed: null, payer: null };
  const { payer } = transaction;

  const now = { more: next.length > 0, ...step, walletPays: step.walletPays || payer === "wallet" };
  const selling = new Map(trades.map(({ coin_type }) => [normalizeStructTag(coin_type), own(coin_type)]));
  const check = async (bytes: Uint8Array) => {
    const twice = await soldTwice(deps, signer.address, open, selling, bytes);
    if (twice.length > 0) throw new SellsTwice(twice);
  };
  let batch: SignedBatch;
  try {
    batch = await signBatch(deps, signer, { ...build, transaction }, () => input.onStep?.({ phase: "signing", ...now }), { action: "Sell all", check });
  } catch (error) {
    if (!(error instanceof SellsTwice)) throw error;
    // Nothing was asked of the trader yet: the others go in a transaction of their own.
    leaveOut(error.coins);
    return sellOnce(deps, input, { coins: [...asked.values(), ...rest].filter(({ coinType }) => !kept.has(coinType)), kept, signer, step });
  }
  // A wallet can take its time to sign.
  const [twice] = await soldTwice(deps, signer.address, open, selling, batch.bytes);
  if (twice) throw stoppedBy(`Your last sale of ${twice.symbol} may still go through. Nothing was sent. Try again.`, "execution_unconfirmed");
  input.onStep?.({ phase: "selling", ...now });
  const sells = trades.map((trade) => own(trade.coin_type));
  const types = sells.map(({ coinType }) => coinType);
  const end = await sendBatch(deps, batch, signer.address, sells.map(({ coinType, symbol, launchId }) => ({ side: "sell", coin: coinType, symbol, amount: "100%", launchId })), { sellAll: true });
  if (end.status === "sent") throw new SaleStopped({ kind: "unsettled", coins: types, digest: end.digest, check: end.check });
  if (end.status === "failed") {
    const failed = { stop: stoppedBy(SALE_FAILED, "execution_failed", end.digest), transaction: end.transaction };
    if (!end.coin) return { next: [], landed: null, failed, payer };
    // The coin it failed on stays, unless the trader ticks it again.
    const at = own(end.coin);
    kept.set(at.coinType, "try_again");
    return { next: [...sells.filter((coin) => coin !== at), ...next], landed: null, failed, payer };
  }
  return { next, landed: { transaction: end.transaction, coins: types }, failed: null, payer };
}

const stoppedBy = (message: string, code: string, digest?: string) => new SaleStopped({ kind: "failed", message: diagnosticMessage(message, { code }), ...(digest ? { digest } : {}) });

function askOf({ payout, slippageBps }: SellAllInput, type: string, { atoms, minOut, launchId }: SaleCoin): BatchAsk {
  return {
    trade: { kind: "sale", coin_type: type, amount: atoms, min_out: minOut.toString(), payout, slippage_bps: slippageBps, ...(launchId ? { launch_id: launchId } : {}) },
    inCoin: type, amountIn: BigInt(atoms), outCoin: SOCIAL_TRADE_BASE_COINS[payout], minOut,
  };
}

/** The sales of these coins that may still land: a reload forgets the page, not the sale. */
async function openSales(deps: BatchDependencies, wallet: string, asked: ReadonlyMap<string, SaleCoin>): Promise<readonly SentTrade[]> {
  const before = sentTrades(wallet).filter(({ coins }) => coins.some(({ side, coin }) => side === "sell" && asked.has(normalizeStructTag(coin))));
  const ends = await Promise.all(before.map(async (sent) => ({ sent, now: await sentTradeCheck(deps.client(), wallet, sent, deps.moved)() })));
  return ends.flatMap(({ sent, now }) => now === "pending" ? [sent] : []);
}

/** The coins of `selling` that a trade sold. */
const soldBy = ({ coins }: SentTrade, selling: ReadonlyMap<string, SaleCoin>): readonly SaleCoin[] =>
  coins.flatMap(({ side, coin }) => side === "sell" ? selling.get(normalizeStructTag(coin)) ?? [] : []);

/**
 * The coins of `selling` that an earlier sale may sell too. What was open is looked up again: one that went through
 * meanwhile counts, because this sale would be the second.
 */
async function soldTwice(deps: BatchDependencies, wallet: string, open: readonly SentTrade[], selling: ReadonlyMap<string, SaleCoin>, bytes: Uint8Array): Promise<readonly SaleCoin[]> {
  const found = await Promise.all(open.map(async (sent) => {
    const coins = soldBy(sent, selling);
    if (coins.length === 0) return [];
    const now = await sentTradeCheck(deps.client(), wallet, sent, deps.moved)();
    return (now === "pending" || now === "confirmed") && await canBothLand(deps, sent, bytes) ? coins : [];
  }));
  return found.flat();
}

/**
 * Whether Sui could run both a sale it does not show and this one. Only an object they both use up rules that out: one
 * that belongs to an address, at the same version. An immutable object looks the same in the bytes and proves nothing.
 */
async function canBothLand(deps: BatchDependencies, { objects }: SentTrade, bytes: Uint8Array): Promise<boolean> {
  const uses = new Set(boundsOf(bytes).objects.map(({ id, version }) => `${id}:${version}`));
  const common = objects.filter(({ id, version }) => uses.has(`${id}:${version}`));
  const usedUp = await Promise.all(common.map(({ id }) => inTime(() => deps.client().core.getObject({ objectId: id }), STEP_MS, () => new Error("no answer"))
    .then(({ object }) => object.owner.$kind === "AddressOwner", () => false)));
  return !usedUp.includes(true);
}

/** What the wallet got of the payout coin, as Sui says. */
function paidIn({ balanceChanges }: Landed, wallet: string, payout: Sale["payout"]): bigint {
  const type = normalizeStructTag(SOCIAL_TRADE_BASE_COINS[payout]);
  return balanceChanges
    .filter((change) => normalizeSuiAddress(change.address) === normalizeSuiAddress(wallet) && normalizeStructTag(change.coinType) === type)
    .reduce((sum, change) => sum + BigInt(change.amount), 0n);
}
