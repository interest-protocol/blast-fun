import { bcs } from "@mysten/sui/bcs";
import { coinWithBalance, Transaction, type TransactionObjectArgument } from "@mysten/sui/transactions";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";
import { launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { LaunchpadTransactions, previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import type { ClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import { configuredSigningChain } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import {
  TRADE_BATCH_BODY_BYTES,
  TRADE_BATCH_PATH,
  tradeBatchRequestSchema,
  type BatchTrade,
  type TradeBatchBuild,
  type TradeBatchReason,
  type TradeBatchRequest,
} from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { createSemaphore, SemaphoreTimeoutError, type Semaphore } from "@blast/server/lib/concurrency.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { readSocialJsonWithSchema, type SocialCaller, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { sharedSocialRouteKit } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { sponsorService } from "@blast/server/modules/sponsor/runtime.ts";
import { SPONSOR_BATCH_GAS_CAP, SPONSOR_KIND_MAX_BYTES, type PresaleSponsorService } from "@blast/server/modules/sponsor/service.ts";
import { isStaleDaoRoute } from "./aftermath.ts";
import type { TradeRoute, TradeRouter } from "./aggregator.ts";
import { dryRunVerdict, simulationBytes, type TradeChain } from "./chain.ts";
import { readTradeCoins, type TradeCoin } from "./coins.ts";
import { appendCurveBuy, readLiveLaunch, signingDeployment } from "./curve-buy.ts";
import { openTradeQuote, type SealedTradeQuote } from "./quote-token.ts";
import { socialTradeChain, socialTradeDatabase, socialTradeQuoteKey, socialTradeRouter } from "./runtime.ts";

/**
 * Trades priced for one transaction; the rest wait unpriced for the next. The gas cap holds about eleven sales
 * (0.0232 SUI is the median of 197 on mainnet, 2026-12-24), so this bounds what one press asks of Cetus and Sui.
 */
const MAX_PRICED = 16;
/** Sui's limits, less what the gas payment may add. */
const MAX_COMMANDS = 1_024;
const MAX_INPUTS = 2_000;
/** Above what any batch may cost, so a dry run measures its gas instead of running out. */
const DRY_RUN_BUDGET_MIST = 10_000_000_000n;
/** The share of the gas cap a batch may measure: prices and pools move before it lands. */
const GAS_CAP_PERCENT = 85n;
/**
 * A press may wait for the wallet with its price in hand. Its minimum is checked on chain whenever it lands, so the
 * offer's own 20 seconds do not end it; ours, so that pools read long ago are not swapped through.
 */
const QUOTE_MAX_AGE_MS = 90_000;
/** How long a trade may wait for a pricing slot. */
const SLOT_WAIT_MS = 20_000;
/** The slots one request may hold of those every request shares. Ours: eight quick buys are priced in two goes. */
const REQUEST_SLOTS = 6;
/** Dry runs of the batch before it gives up. From `ALONE_FROM_ROUND` on, a failure tries every trade alone, so one round finds all that fail. */
const MAX_ROUNDS = 8;
const ALONE_FROM_ROUND = 2;
/** The wallet's own time to sign when it pays its gas; the minimums hold the price meanwhile. */
const WALLET_SIGNING_MS = 60_000;

/** Whose trades they are. */
type Owner = Readonly<{ accountId: string; sender: string }>;
type Deployment = Awaited<ReturnType<typeof signingDeployment>>;
type Launch = Awaited<ReturnType<typeof readLiveLaunch>>;

/** What a trade's commands leave behind: the coin it is for, and any change in the coin its curve takes. */
type Appended = Readonly<{ out: TransactionObjectArgument; change?: Readonly<{ coin: string; coins: readonly TransactionObjectArgument[] }> }>;

/** One trade, priced and ready to be appended. */
type Leg = Readonly<{
  coin: string;
  inCoin: string;
  amount: bigint;
  outCoin: string;
  expected: bigint;
  /** The least it may bring. */
  minimum: bigint;
  /** What its own commands already guarantee. */
  guaranteed: bigint;
  onCurve: boolean;
  aggregatorPackage: string | null;
  append(tx: Transaction, held: TransactionObjectArgument): Promise<Appended>;
}>;

export type BatchDependencies = Readonly<{
  chain: TradeChain;
  router: TradeRouter;
  quoteKey: Buffer;
  manifest: Parameters<typeof signingDeployment>[0]["manifest"];
  mode: Parameters<typeof signingDeployment>[0]["mode"];
  tradeCoins(coinTypes: readonly string[]): Promise<ReadonlyMap<string, Pick<TradeCoin, "aftermathPool">>>;
  slots: Semaphore;
  gasCapMist: bigint;
  now: () => number;
  /** A curve gets all that the swap before it gives, and the trade stops when the curve gives some back. Else the wallet gets what is over the swap's minimum. */
  spendsWholeSwap?: true;
}>;

export type TradeBatch = Pick<TradeBatchBuild, "trades" | "later" | "left_out"> & Readonly<{
  /** Its bytes for Blast's gas, dry-run, and for a wallet that pays its own; null when nothing trades. */
  kind: Readonly<{ sponsored: Uint8Array; walletPays(): Promise<Uint8Array> }> | null;
}>;

type Attempt =
  | Readonly<{ status: "ready"; kind: Uint8Array; after: readonly number[] }>
  /** Too much for one transaction: about this many trades fit. */
  | Readonly<{ status: "full"; fits: number }>
  /** `leg`: whose command failed, when Sui says so. */
  | Readonly<{ status: "failed"; reason: TradeBatchReason; leg: Leg | null }>;

/** Sui answered and refused the transaction itself (a coin whose issuer blocked the wallet), as opposed to no answer. */
const refusedBySui = (error: unknown) => error instanceof Error && "code" in error && error.code === "INVALID_ARGUMENT";

const larger = (a: bigint, b: bigint) => (a > b ? a : b);
const smaller = (a: bigint, b: bigint) => (a < b ? a : b);

/** Prices one trade against the market now, or says why it cannot go. */
function tradePricer({ dependencies, owner, deployment, tradable, signal }: Readonly<{
  dependencies: BatchDependencies;
  owner: Owner;
  deployment: Deployment | null;
  tradable: ReadonlyMap<string, Pick<TradeCoin, "aftermathPool">>;
  signal?: AbortSignal;
}>) {
  const { chain, router } = dependencies;
  const { accountId, sender } = owner;

  /** The coin's launch while its curve trades; null once it does not, or for another coin. */
  async function liveLaunch(launchId: string, coin: string): Promise<Launch | null> {
    if (!deployment) throw new SocialRouteError("service_unavailable");
    const launch = await readLiveLaunch(chain, deployment, launchId).catch((error: unknown) => {
      if (error instanceof SocialRouteError && error.code === "invalid_request") return null;
      throw error;
    });
    return launch?.memeType === coin ? launch : null;
  }

  /** The offer as it was sealed for this account and wallet; null when it is too old, or priced at another Blast fee or over an earlier DAO-fee package. */
  function openQuote(quoteId: string): SealedTradeQuote | null {
    const quote = openTradeQuote(dependencies.quoteKey, quoteId);
    if (!quote || quote.accountId !== accountId || normalizeSuiAddress(quote.sender) !== sender) throw new SocialRouteError("invalid_request");
    const age = dependencies.now() - quote.issuedAtMs;
    return age <= QUOTE_MAX_AGE_MS && quote.minOut > 0n && quote.blastFeeBps === (router.fee?.bps ?? 0) && !isStaleDaoRoute(quote.route) ? quote : null;
  }

  function priceQuote(trade: Extract<BatchTrade, { kind: "quote" }>): Leg | TradeBatchReason {
    const quote = openQuote(trade.quote_id);
    if (!quote) return "try_again";
    if (trade.coin_type !== (quote.side === "buy" ? quote.outCoin : quote.inCoin)) throw new SocialRouteError("invalid_request");
    return {
      coin: trade.coin_type, inCoin: quote.inCoin, amount: quote.amountIn, outCoin: quote.outCoin,
      expected: quote.amountOut, minimum: quote.minOut, guaranteed: minOut(quote.route.amountOut, quote.slippageBps),
      onCurve: false, aggregatorPackage: quote.route.aggregatorPackage,
      append: async (tx, held) => ({ out: await router.appendSwap(tx, quote.route, held, quote.slippageBps) }),
    };
  }

  async function priceCurveBuy(trade: Extract<BatchTrade, { kind: "curve_buy" }>): Promise<Leg | TradeBatchReason> {
    const quote = trade.quote_id === undefined ? null : openQuote(trade.quote_id);
    if (trade.quote_id !== undefined && !quote) return "try_again";
    const launch = await liveLaunch(trade.launch_id, trade.coin_type);
    if (!launch) return "no_market";
    if (quote && (quote.outCoin !== launch.quoteType || quote.inCoin === quote.outCoin)) throw new SocialRouteError("invalid_request");
    const amount = quote?.amountIn ?? BigInt(trade.amount!);
    const minimum = BigInt(trade.min_out);
    const { spendsWholeSwap: whole = false } = dependencies;
    const expected = previewBuy(launch, (whole ? quote?.route.amountOut : quote?.minOut) ?? amount).memeOutNet;
    if (expected < minimum) return "price_moved";
    return {
      coin: trade.coin_type, inCoin: quote?.inCoin ?? launch.quoteType, amount, outCoin: launch.memeType,
      expected, minimum, guaranteed: minimum,
      onCurve: true, aggregatorPackage: quote?.route.aggregatorPackage ?? null,
      async append(tx, payment) {
        const { bought, change } = await appendCurveBuy(tx, { deployment: deployment!, launch, router, payment, quote, minMemeOut: minimum, whole });
        return { out: bought, change: { coin: launch.quoteType, coins: change } };
      },
    };
  }

  /** The way from what a sale leaves in hand to the coin the trader is paid in. */
  async function payoutRoute(from: string, amount: bigint, payout: string, pool?: string | null): Promise<TradeRoute | TradeBatchReason> {
    const answer = await router.findRoute({ from, target: payout, amount, byAmountIn: true, aftermath: pool ? { coinType: from, poolId: pool } : null, signal });
    if (answer.status !== "route") return answer.status === "no_route" ? "no_market" : "try_again";
    return answer.route.amountIn === amount ? answer.route : "try_again";
  }

  async function priceSale(trade: Extract<BatchTrade, { kind: "sale" }>): Promise<Leg | TradeBatchReason> {
    const amount = BigInt(trade.amount);
    const payout = SOCIAL_TRADE_BASE_COINS[trade.payout];
    const launch = trade.launch_id === undefined ? null : await liveLaunch(trade.launch_id, trade.coin_type);
    // A coin that left its curve while the page was open trades in its pools.
    const pools = tradable.get(trade.coin_type);
    if (!launch && !pools) return "no_market";
    const from = launch?.quoteType ?? trade.coin_type;
    const swapIn = launch ? previewSell(launch, amount, launch.sellBurnBps).quoteOutNet : amount;
    if (swapIn <= 0n) return "no_market";

    const route = from === payout ? null : await payoutRoute(from, swapIn, payout, launch ? null : pools?.aftermathPool);
    if (typeof route === "string") return route;
    const expected = route?.amountOut ?? swapIn;
    const seen = BigInt(trade.min_out);
    if (expected < seen) return "price_moved";
    const least = minOut(expected, trade.slippage_bps);
    return {
      coin: trade.coin_type, inCoin: trade.coin_type, amount, outCoin: payout,
      expected, minimum: larger(seen, least),
      // A swap's own minimum shrinks with what it gets, so behind a curve that paid less it promises nothing.
      guaranteed: launch && route ? 0n : least,
      onCurve: launch !== null, aggregatorPackage: route?.aggregatorPackage ?? null,
      async append(tx, held) {
        let coin = held;
        if (launch) {
          coin = tx.add(new LaunchpadTransactions(launchpadDeployment(deployment!)).call.sell({
            launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion },
            memeType: launch.memeType,
            quoteType: launch.quoteType,
            memeCoin: coin,
            minQuoteOut: minOut(swapIn, trade.slippage_bps),
          }));
        }
        return { out: route ? await router.appendSwap(tx, route, coin, trade.slippage_bps) : coin };
      },
    };
  }

  return async function priceTrade(trade: BatchTrade): Promise<Leg | TradeBatchReason> {
    switch (trade.kind) {
      case "quote": return priceQuote(trade);
      case "curve_buy": return priceCurveBuy(trade);
      case "sale": return priceSale(trade);
    }
  };
}

/** Puts priced trades in one transaction and dry-runs it. */
function batchTransactions({ dependencies, sender, price, signal }: Readonly<{ dependencies: BatchDependencies; sender: string; price: bigint; signal?: AbortSignal }>) {
  const { chain } = dependencies;

  /**
   * What every trade gives is taken from the wallet first, then each trades and is held to its own minimum, and the
   * wallet gets one coin object of each kind. `own` and `after` count commands from the end: resolving the wallet's
   * coins only grows the front.
   */
  async function compose(legs: readonly Leg[], useGasCoin: boolean) {
    const tx = new Transaction();
    tx.setSender(sender);
    const count = () => tx.getData().commands.length;
    const given = legs.map((leg) => tx.add(coinWithBalance({ type: leg.inCoin, balance: leg.amount, useGasCoin })));
    const front = count();
    const bag = new Map<string, TransactionObjectArgument>();
    const keep = (type: string, coin: TransactionObjectArgument) => {
      const first = bag.get(type);
      if (first) tx.mergeCoins(first, [coin]);
      else bag.set(type, coin);
    };
    const ends: number[] = [];
    for (const [at, leg] of legs.entries()) {
      const { out, change } = await leg.append(tx, given[at]!);
      if (leg.minimum > leg.guaranteed) {
        const [least] = tx.splitCoins(out, [tx.pure.u64(leg.minimum)]);
        tx.mergeCoins(out, [least!]);
      }
      keep(leg.outCoin, out);
      for (const coin of change?.coins ?? []) keep(change!.coin, coin);
      ends.push(count());
    }
    tx.transferObjects([...bag.values()], sender);
    const total = count();
    return { tx, own: total - front, after: ends.map((end) => total - end) };
  }

  async function attempt(legs: readonly Leg[]): Promise<Attempt> {
    const { tx, own, after } = await compose(legs, false);
    const kind = await tx.build({ client: chain.client, onlyTransactionKind: true });
    const { commands, inputs } = bcs.TransactionKind.parse(kind).ProgrammableTransaction!;
    const fill = Math.max(kind.length / SPONSOR_KIND_MAX_BYTES, commands.length / MAX_COMMANDS, inputs.length / MAX_INPUTS);
    if (fill > 1) return { status: "full", fits: Math.floor(legs.length * 0.95 / fill) };

    const bytes = simulationBytes({ kind, sender, gasOwner: sender, price, budget: DRY_RUN_BUDGET_MIST });
    const result = await chain.simulate(bytes, signal);
    const effects = (result.Transaction ?? result.FailedTransaction)?.effects;
    const gas = effects ? BigInt(effects.gasUsed.computationCost) + BigInt(effects.gasUsed.storageCost) : 0n;
    const allowed = dependencies.gasCapMist * GAS_CAP_PERCENT / 100n;
    const error = effects?.status.error;
    if (gas > allowed) return { status: "full", fits: Number(BigInt(legs.length) * allowed / gas) };
    if (error && /insufficient\s*gas/i.test(error.message)) return { status: "full", fits: Math.floor(legs.length / 2) };

    const followers = error?.command === undefined ? own : commands.length - error.command - 1;
    const leg = followers < own ? legs[after.findIndex((count) => count <= followers)] ?? null : null;
    const verdict = dryRunVerdict(result, { aggregatorPackage: leg?.aggregatorPackage ?? "0x0", sender, outCoin: leg?.outCoin ?? "" }, bytes);
    if (verdict.status === "passed") return { status: "ready", kind, after };
    // A curve was read a moment ago, so what it refuses is the price.
    const priceMoved = verdict.failure === "slippage" || (verdict.failure === "abort" && leg?.onCurve);
    return { status: "failed", reason: priceMoved ? "price_moved" : "cannot_trade", leg };
  }

  /** `attempt`, with a build or dry run that never answered as a failure that names no trade. */
  const tryLegs = (legs: readonly Leg[]) => attempt(legs).catch((error: unknown): Attempt => {
    if (signal?.aborted) throw error;
    return { status: "failed", reason: refusedBySui(error) ? "cannot_trade" : "try_again", leg: null };
  });

  return { compose, tryLegs };
}

/** What a wallet can give for its trades. */
function walletFunds(chain: TradeChain, sender: string, signal?: AbortSignal) {
  const balances = new Map<string, Promise<bigint | null>>();
  /** What the wallet holds of a coin, read once; null when Sui does not say. */
  function held(coinType: string): Promise<bigint | null> {
    let balance = balances.get(coinType);
    if (!balance) balances.set(coinType, balance = chain.balance(sender, coinType, signal).catch(() => null));
    return balance;
  }

  /** Why the wallet cannot give what a trade takes. Many buys share its SUI, so those asked first are served first. */
  async function unpaid(legs: readonly Leg[]): Promise<ReadonlyMap<Leg, TradeBatchReason>> {
    const reasons = new Map<Leg, TradeBatchReason>();
    const spent = new Map<string, bigint>();
    for (const leg of legs) {
      const balance = await held(leg.inCoin);
      const needs = (spent.get(leg.inCoin) ?? 0n) + leg.amount;
      if (balance === null) reasons.set(leg, "try_again");
      else if (balance < needs) reasons.set(leg, "insufficient_balance");
      else spent.set(leg.inCoin, needs);
    }
    return reasons;
  }

  return { held, unpaid };
}

async function holding<Result>(slots: Semaphore, work: () => Promise<Result>): Promise<Result> {
  const release = await slots.acquire(SLOT_WAIT_MS);
  try {
    return await work();
  } finally {
    release();
  }
}

/** Many trades in one transaction, built and dry-run: those it holds, those for the next one, and those left out with their reason. */
export async function buildTradeBatch(
  dependencies: BatchDependencies,
  input: TradeBatchRequest,
  owner: Owner,
  signal?: AbortSignal,
): Promise<TradeBatch> {
  const { chain, slots } = dependencies;
  const { sender } = owner;
  const asked = input.trades.slice(0, MAX_PRICED);
  const sold = asked.filter((trade) => trade.kind === "sale").map((trade) => trade.coin_type);
  const [deployment, tradable, price] = await Promise.all([
    asked.some((trade) => trade.kind !== "quote" && trade.launch_id !== undefined) ? signingDeployment(dependencies).catch(() => null) : null,
    sold.length > 0 ? dependencies.tradeCoins(sold) : new Map<string, Pick<TradeCoin, "aftermathPool">>(),
    chain.referenceGasPrice(signal),
  ]);
  const priceTrade = tradePricer({ dependencies, owner, deployment, tradable, signal });
  const { compose, tryLegs } = batchTransactions({ dependencies, sender, price, signal });
  const { held, unpaid } = walletFunds(chain, sender, signal);

  const ownSlots = createSemaphore(REQUEST_SLOTS);
  const inSlot = <Result>(work: () => Promise<Result>) => holding(ownSlots, () => holding(slots, () => {
    signal?.throwIfAborted();
    return work();
  }));

  /** Those of the trades that fail with no other in the transaction. */
  async function failingAlone(legs: readonly Leg[]): Promise<ReadonlyMap<Leg, TradeBatchReason>> {
    const tried = await Promise.all(legs.map((leg) => inSlot(() => tryLegs([leg])).catch((error: unknown): Attempt => {
      if (!(error instanceof SemaphoreTimeoutError)) throw error;
      return { status: "failed", reason: "try_again", leg };
    })));
    return new Map(tried.flatMap((alone, at) => {
      if (alone.status === "ready") return [];
      return [[legs[at]!, alone.status === "failed" ? alone.reason : "cannot_trade"] as const];
    }));
  }

  /** Which trades wait for the next transaction and which are left out, after one that did not pass. Never none of them. */
  async function narrow(going: readonly Leg[], tried: Exclude<Attempt, { status: "ready" }>, round: number): Promise<Readonly<{ waiting: readonly Leg[]; failing: ReadonlyMap<Leg, TradeBatchReason> }>> {
    if (going.length === 1) return { waiting: [], failing: new Map([[going[0]!, tried.status === "failed" ? tried.reason : "cannot_trade"]]) };
    if (tried.status === "full") return { waiting: going.slice(Math.min(Math.max(tried.fits, 1), going.length - 1)), failing: new Map() };
    // Only what fails alone is left out. What fails beside the others (one pool, one after the other) goes once they have landed.
    const failing = await failingAlone(tried.leg && round < ALONE_FROM_ROUND ? [tried.leg] : going);
    if (failing.size > 0) return { waiting: [], failing };
    return { waiting: tried.leg ? [tried.leg] : going.slice(Math.ceil(going.length / 2)), failing };
  }

  /** The trade's price, with its coin's balance read beside the others'. */
  const priceInSlot = (trade: BatchTrade) => inSlot(async () => {
    const leg = await priceTrade(trade);
    if (typeof leg !== "string") await held(leg.inCoin);
    return leg;
  }).catch((error: unknown): TradeBatchReason => {
    if (error instanceof SocialRouteError && error.code === "invalid_request") throw error;
    return "try_again";
  });

  const priced = await Promise.all(asked.map(priceInSlot));
  signal?.throwIfAborted();
  const short = await unpaid(priced.filter((leg) => typeof leg !== "string"));
  const leftOut: { coin_type: string; reason: TradeBatchReason }[] = [];
  let going = priced.flatMap((leg, at) => {
    const reason = typeof leg === "string" ? leg : short.get(leg);
    if (typeof leg !== "string" && !reason) return [leg];
    leftOut.push({ coin_type: asked[at]!.coin_type, reason: reason! });
    return [];
  });
  let later = input.trades.slice(MAX_PRICED).map((trade) => trade.coin_type);

  for (let round = 0; going.length > 0; round += 1) {
    if (round >= MAX_ROUNDS) throw new SocialRouteError("service_unavailable");
    const tried = await tryLegs(going);
    if (tried.status === "ready") {
      const batch = going;
      return {
        trades: batch.map((leg, at) => ({
          coin_type: leg.coin, in_coin: leg.inCoin, amount_in: leg.amount.toString(), out_coin: leg.outCoin,
          expected_out: leg.expected.toString(), min_out: leg.minimum.toString(), commands_after: tried.after[at]!,
        })),
        later,
        left_out: leftOut,
        kind: {
          sponsored: tried.kind,
          walletPays: async () => (await compose(batch, true)).tx.build({ client: chain.client, onlyTransactionKind: true }),
        },
      };
    }
    const { waiting, failing } = await narrow(going, tried, round);
    leftOut.push(...[...failing].map(([leg, reason]) => ({ coin_type: leg.coin, reason })));
    later = [...waiting.map((leg) => leg.coin), ...later];
    going = going.filter((leg) => !waiting.includes(leg) && !failing.has(leg));
  }
  return { trades: [], later, left_out: leftOut, kind: null };
}

/** The batch with its gas: Blast's when it can, else an outside wallet's own. */
export async function sponsorTradeBatch(
  sponsor: PresaleSponsorService["sponsorBatch"],
  batch: TradeBatch,
  request: Readonly<{ sender: string; caller: SocialCaller; ip: string; now: () => number; signal?: AbortSignal }>,
): Promise<TradeBatchBuild> {
  const { sender, caller, ip, signal } = request;
  const { kind, ...trades } = batch;
  if (!kind) return { ...trades, sender, transaction: null };
  try {
    const { reservation_id, transaction_bytes, expires_at_ms } = await sponsor({ caller, presaleId: null, sender, kindBytes: kind.sponsored, intent: "trade", ip, signal });
    return { ...trades, sender, transaction: { payer: "blast", reservation_id, transaction_bytes, expires_at_ms } };
  } catch (error) {
    if (!(error instanceof PresaleRouteError)) throw error;
    if (error.code === "dry_run_failed") {
      // It passed a moment ago, so a price moved in between, and nobody says whose.
      const again = trades.trades.map(({ coin_type }) => ({ coin_type, reason: "try_again" as const }));
      return { trades: [], later: trades.later, left_out: [...trades.left_out, ...again], sender, transaction: null };
    }
    if (error.code !== "budget_exceeded" && error.code !== "rate_limited") throw error;
    if (caller.kind !== "wallet") throw new SocialRouteError("sponsorship_unavailable");
    return { ...trades, sender, transaction: { payer: "wallet", transaction_kind_bytes: toBase64(await kind.walletPays()), expires_at_ms: request.now() + WALLET_SIGNING_MS } };
  }
}

export function createTradeBatchRoute(dependencies: Readonly<{
  kit: SocialRouteKit;
  blastWallet(caller: SocialCaller): Promise<string | null>;
  build(input: TradeBatchRequest, owner: Owner, signal: AbortSignal): Promise<TradeBatch>;
  sponsor: PresaleSponsorService["sponsorBatch"];
}>) {
  return dependencies.kit.route(
    { name: `POST ${TRADE_BATCH_PATH}`, auth: "account", account: "required", bucket: "social_commit", cache: "private" },
    async (context) => {
      const input = await readSocialJsonWithSchema(context.request, tradeBatchRequestSchema, TRADE_BATCH_BODY_BYTES);
      const caller = context.caller!;
      const wallet = await dependencies.blastWallet(caller);
      if (!wallet) throw new SocialRouteError("blast_wallet_missing");
      const sender = normalizeSuiAddress(wallet);
      const { signal } = context.request;
      const batch = await dependencies.build(input, { accountId: context.account!.account_id, sender }, signal);
      return context.json(await sponsorTradeBatch(dependencies.sponsor, batch, { sender, caller, ip: context.client.rateKey, now: Date.now, signal }));
    },
  );
}

/** Today's router, node and limits, for this route and the iPhone app's orders. */
export function tradeBatchDependencies(): BatchDependencies {
  const config = configuredSigningChain();
  if (!config) throw new SocialRouteError("service_unavailable");
  return {
    chain: socialTradeChain(),
    router: socialTradeRouter(),
    quoteKey: socialTradeQuoteKey(),
    manifest: config.manifest,
    mode: config.mode,
    tradeCoins: (coinTypes) => readTradeCoins(socialTradeDatabase(), coinTypes, Date.now()),
    slots: processSingleton("social.trade-batch-slots", () => createSemaphore(runtimeConfig().tradeBatchConcurrency)),
    gasCapMist: smaller(runtimeConfig().sponsor?.maxGasMist ?? SPONSOR_BATCH_GAS_CAP, SPONSOR_BATCH_GAS_CAP),
    now: Date.now,
  };
}

export const tradeBatch = (request: Request, client: ClientAddress) =>
  createTradeBatchRoute({
    kit: sharedSocialRouteKit(),
    blastWallet: blastWalletOf,
    build: (input, owner, signal) => buildTradeBatch(tradeBatchDependencies(), input, owner, signal),
    sponsor: (request) => sponsorService().sponsorBatch(request),
  })(request, client);
