import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { TRADE_BATCH_MAX, type BatchTrade, type TradeBatchReason } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";
import { diagnosticMessage, publicErrorCopy, publicErrorMessage } from "#web/lib/errors.ts";

import { couldRepeat, lookAtTrade } from "../../launchpad/trade/open-trade.ts";
import { SALE_FAILED } from "../app-home/trade-receipt-toast.tsx";
import { askForBatch, batchSigner, BatchStopped, sendBatch, sentBatch, signBatch, type BatchAsk, type BatchDependencies, type BatchSigner, type Landed, type SignedBatch } from "./batch-send.ts";
import { boundsOf, readOpenTrade, sentTradeCheck } from "./sent-trade-check.ts";
import { roomForSentTrade, sentTrades, type SentTrade } from "./sent-trades.ts";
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
  /** The coins that stay so far, and why. */
  kept: ReadonlyMap<string, KeptReason>;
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
const NO_ROOM = "Your browser’s storage is full, so a reload could forget part of this sale. Nothing was sent. Sell the coins one at a time.";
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
  readonly coins: InTheWay;
  constructor(coins: InTheWay) {
    super("An earlier sale of these coins could make this one the second.");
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
  const earlier: EarlierSales = new Map();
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
      const { next, landed, failed, payer } = await inTurn(signer.address, null, () => sellOnce(deps, input, { coins: waiting, kept, earlier, signer, step: { sale, asks, walletPays, sold: sold.length } }));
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
type OneSale = Readonly<{ coins: readonly SaleCoin[]; kept: Map<string, KeptReason>; earlier: EarlierSales; signer: BatchSigner; step: Pick<SellAllStep, "sale" | "asks" | "sold" | "walletPays"> }>;

/**
 * One transaction, from its prices to its end, and the coins that wait for the next one. A coin that stays goes into
 * `kept`. `failed`: Sui sold nothing. When it named the coin, the others go without that one; else none waits.
 */
async function sellOnce(deps: BatchDependencies, input: SellAllInput, { coins, kept, earlier, signer, step }: OneSale): Promise<SoldOnce> {
  const asked = new Map(coins.slice(0, TRADE_BATCH_MAX).map((coin) => [normalizeStructTag(coin.coinType), coin]));
  const rest = coins.slice(TRADE_BATCH_MAX);
  const own = (type: string) => asked.get(type)!;
  input.onStep?.({ phase: "preparing", more: rest.length > 0, ...step, kept: new Map(kept) });
  // Every coin still to sell is looked up now: what was open when the trader pressed counts until the press is over.
  const inTheWay = (bytes?: Uint8Array) => salesInTheWay(deps, signer.address, earlier, coins, bytes);
  const leaveOut = (held: InTheWay) => {
    for (const [coin, why] of held) {
      kept.set(coin.coinType, why);
      asked.delete(normalizeStructTag(coin.coinType));
    }
  };
  leaveOut(await inTheWay());
  if (asked.size === 0) return { next: rest.filter(({ coinType }) => !kept.has(coinType)), landed: null, failed: null, payer: null };
  const build = await askForBatch(deps, [...asked].map(([type, coin]) => askOf(input, type, coin)), signer.address);
  for (const { coin_type, reason } of build.left_out) kept.set(own(coin_type).coinType, reason);
  const next = [...build.later.map(own), ...rest].filter(({ coinType }) => !kept.has(coinType));
  if (next.length >= asked.size + rest.length) throw stoppedBy(publicErrorCopy("service_unavailable"), "service_unavailable");
  const { transaction, trades } = build;
  if (transaction === null) return { next, landed: null, failed: null, payer: null };
  const { payer } = transaction;

  const now = { more: next.length > 0, ...step, walletPays: step.walletPays || payer === "wallet", kept: new Map(kept) };
  const sells = trades.map(({ coin_type }) => own(coin_type));
  const going = new Set(sells);
  const shown = sells.map(({ coinType, symbol, launchId }) => ({ side: "sell", coin: coinType, symbol, amount: "100%", launchId }) as const);
  // One coin has a record for its own forms, which is the first to be written; of several, some would have none.
  const checkRoom = (bytes: Uint8Array) => {
    if (sells.length > 1 && !roomForSentTrade(signer.address, sentBatch(bytes, transaction, shown, { sellAll: true }))) throw stoppedBy(NO_ROOM, "storage_full");
  };
  const twiceIn = async (bytes: Uint8Array): Promise<InTheWay> => new Map([...await inTheWay(bytes)].filter(([coin]) => going.has(coin)));
  const check = async (bytes: Uint8Array) => {
    const twice = await twiceIn(bytes);
    if (twice.size > 0) throw new SellsTwice(twice);
    checkRoom(bytes);
    // Before the trader's own delay counts down: until it ends the sale can be stopped, so what goes is on screen by then.
    input.onStep?.({ phase: "preparing", ...now });
  };
  let batch: SignedBatch;
  try {
    batch = await signBatch(deps, signer, { ...build, transaction }, () => input.onStep?.({ phase: "signing", ...now }), { action: "Sell all", check });
  } catch (error) {
    if (!(error instanceof SellsTwice)) throw error;
    // Nothing was asked of the trader yet: the others go in a transaction of their own.
    leaveOut(error.coins);
    return sellOnce(deps, input, { coins: [...asked.values(), ...rest].filter(({ coinType }) => !kept.has(coinType)), kept, earlier, signer, step });
  }
  // A wallet can take its time to sign.
  const [twice] = await twiceIn(batch.bytes);
  if (twice) throw stoppedBy(`Your last sale of ${twice[0].symbol} ${twice[1] === "open_sale" ? "may still go through" : "went through"}. Nothing was sent. Try again.`, "execution_unconfirmed");
  checkRoom(batch.bytes);
  input.onStep?.({ phase: "selling", ...now });
  const types = sells.map(({ coinType }) => coinType);
  const end = await sendBatch(deps, batch, signer.address, shown, { sellAll: true });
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

/** `key`: its digest, and the coin of a record that is kept for one coin. */
type EarlierSale = Pick<SentTrade, "sentAt" | "objects"> & Readonly<{ key: string; coins: readonly SaleCoin[]; look: () => Promise<TradeLook> }>;
/** The sales that were open when this press first looked, by key. */
type EarlierSales = Map<string, EarlierSale>;
/** Coins this press must not sell now, and why. */
type InTheWay = ReadonlyMap<SaleCoin, KeptReason>;

/**
 * What the browser keeps of the wallet's sales of these coins: the wallet's own record, and the one for each coin's forms,
 * which can be all that a nearly full storage had room for. Those forms tell the trader how it ended, so this look leaves
 * their record alone.
 */
function keptSales(deps: BatchDependencies, wallet: string, coins: readonly SaleCoin[]): readonly EarlierSale[] {
  const byType = new Map(coins.map((coin) => [normalizeStructTag(coin.coinType), coin]));
  const ofWallet = sentTrades(wallet).map((sent): EarlierSale => ({
    key: sent.digest, sentAt: sent.sentAt, objects: sent.objects,
    coins: sent.coins.flatMap(({ side, coin }) => side === "sell" ? byType.get(normalizeStructTag(coin)) ?? [] : []),
    look: () => sentTradeCheck(deps.client(), wallet, sent, deps.moved)(),
  }));
  const known = new Set(ofWallet.map(({ key }) => key));
  const ofForms = coins.flatMap((coin) => couldRepeat({ coin: coin.coinType, address: wallet }, "sell").filter(({ digest }) => !known.has(digest)).map((open): EarlierSale => ({
    key: `${open.digest} ${coin.coinType}`, sentAt: open.atMs, objects: open.objects ?? [], coins: [coin],
    look: () => lookAtTrade(() => readOpenTrade(deps.client(), open), open).catch(() => "pending" as const),
  })));
  return [...ofWallet, ...ofForms].filter((sale) => sale.coins.length > 0);
}

/**
 * The coins an earlier sale may sell too, so that this one could be the second. A sale counts from the first look that
 * finds it open (a reload forgets the page, not the sale) until Sui says that it sold nothing. One that goes through
 * meanwhile still counts: the trader pressed before knowing. Without `bytes` nothing is built yet, and a sale that went
 * out minutes ago is no hindrance.
 */
async function salesInTheWay(deps: BatchDependencies, wallet: string, earlier: EarlierSales, coins: readonly SaleCoin[], bytes?: Uint8Array): Promise<InTheWay> {
  const still = new Set(coins);
  const sales = new Map([...keptSales(deps, wallet, coins).map((sale) => [sale.key, sale] as const), ...earlier]);
  const found = await Promise.all([...sales.values()].map(async (sale): Promise<readonly (readonly [SaleCoin, KeptReason])[]> => {
    const twice = sale.coins.filter((coin) => still.has(coin));
    if (twice.length === 0) return [];
    const now = await sale.look();
    if (now === "pending") earlier.set(sale.key, sale);
    if (now === "confirmed" && earlier.has(sale.key)) return twice.map((coin) => [coin, "insufficient_balance"]);
    const holds = now === "pending" && (bytes ? await canBothLand(deps, sale, bytes) : Date.now() - sale.sentAt < HELD_UP_MS);
    return holds ? twice.map((coin) => [coin, "open_sale"]) : [];
  }));
  return new Map(found.flat());
}

/**
 * Whether Sui could run both a sale it does not show and this one. Only an object they both use up rules that out: one
 * that belongs to an address, at the same version. An immutable object looks the same in the bytes and proves nothing.
 */
async function canBothLand(deps: BatchDependencies, { objects }: Pick<SentTrade, "objects">, bytes: Uint8Array): Promise<boolean> {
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
