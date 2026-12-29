import { z } from "zod";

import {
  appAcceptedSchema, appAssetIdSchema, appChainSchema, appOrderAssetSchema, appSideSchema,
  type AppChain, type AppQuote, type AppQuoteRefusal, type AppQuoteRequest,
} from "@blast/core/modules/social/contracts/app-orders.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { openToken, sealToken } from "@blast/server/lib/sealed-token.ts";

import { shownAmount, usdAtoms, usdText } from "./amounts.ts";
import { DOLLAR_ASSETS, type MovePort, type MovePrice, type Ports, type TradePrice } from "./chains.ts";
import { movesBetween, type AppOrderSettings } from "./config.ts";
import { currentSteps, orderStatus } from "./machine.ts";
import { blastCostSince, heldAtoms, readOrder, type Accepted, type OrderFees, type OrderTerms, type StepAsk } from "./store.ts";
import type { ReadyWallet } from "./wallets.ts";

const PREFIX = "q2.";
export const APP_QUOTE_KEY_PURPOSE = "blast-app-order-quote:v1";
const TOKEN_MAX_LENGTH = 6_000;
export const QUOTE_LIFETIME_MS = 20_000;
const NEXT_READ_MS = 5_000;
const DAY_MS = 86_400_000;

/** What the price needs to know about a coin. `refusal` stops an order, not the price. */
export type AssetFacts = Readonly<{
  asset: OrderTerms["asset"];
  multiplier: string | null;
  defaultSlippageBps: number;
  refusal: AppQuoteRefusal | null;
}>;

export type QuoteDependencies = Readonly<{
  /** The primary, for what this person's open orders hold. */
  database: () => ReadableDatabase;
  settings: () => AppOrderSettings;
  ports: () => Ports;
  /** Null when we don't list it. */
  asset: (assetId: string, signal: AbortSignal) => Promise<AssetFacts | null>;
  key: () => Buffer;
  now: () => number;
}>;

export type QuoteCaller = Readonly<{
  accountId: string;
  wallets: ReadonlyMap<AppChain, ReadyWallet>;
  /** Two letters from the connection, or null when it is not known. */
  country: string | null;
  signal: AbortSignal;
}>;

/** Someone asking for a price, with the number of the contract list in their app. */
type PricingCaller = QuoteCaller & Readonly<{ contractsVersion: number }>;

const askBase = { chain: appChainSchema, walletId: z.string(), sender: z.string(), ownAtoms: z.string(), blastCostUsd: z.string(), contractsVersion: z.number().int() };
const sealedSchema = z.object({
  accountId: z.string(),
  /** Set for a second try: the order and the attempt it is for. */
  retry: z.object({ orderId: z.string(), attempt: z.number().int() }).nullable(),
  side: appSideSchema,
  expiresAtMs: z.number(),
  terms: z.object({ asset: appOrderAssetSchema, multiplier: z.string().nullable(), spendUsd: z.string().nullable(), accepted: appAcceptedSchema }),
  asks: z.array(z.discriminatedUnion("kind", [
    z.object({ ...askBase, kind: z.literal("move"), toChain: appChainSchema, recipient: z.string(), minArriveAtoms: z.string() }),
    z.object({ ...askBase, kind: z.enum(["buy", "sell"]), assetId: appAssetIdSchema, payAssetId: appAssetIdSchema, minReceiveAtoms: z.string(), slippageBps: z.number(), feeBps: z.number() }),
  ])).min(1),
});
export type SealedAppQuote = Readonly<z.infer<typeof sealedSchema>>;

export function openAppQuote(key: Buffer, token: string): SealedAppQuote | null {
  return sealedSchema.safeParse(openToken(key, PREFIX, token, TOKEN_MAX_LENGTH)).data ?? null;
}

const refuse = (code: AppQuoteRefusal["code"], extra: Record<string, unknown> = {}): AppQuoteRefusal => ({ code, ...extra });
const refused = <Price extends object>(answer: Price | Readonly<{ refused: string }>): answer is Readonly<{ refused: string }> => "refused" in answer;

type Funding =
  | Readonly<{ ownAtoms: bigint; moves: readonly MovePort[]; sendAtoms: bigint; from: AppChain | null }>
  | Readonly<{ refusal: AppQuoteRefusal }>;

export function createAppQuotes(dependencies: QuoteDependencies) {
  const { database, settings, ports, asset: assetOf, key, now } = dependencies;

  /** Of a buy. A sale pays Blast nothing. */
  function feeBps({ chain, kind }: OrderTerms["asset"]): number {
    const fees = settings().fees_bps;
    return chain === "sui" && kind === "meme" ? fees.sui_meme : fees[kind];
  }

  /** What is free of one coin: the wallet's, less what open orders hold. Null when the chain doesn't answer. */
  async function free(caller: QuoteCaller, chain: AppChain, assetId: string): Promise<Readonly<{ atoms: bigint; heldBy: string | null }> | null> {
    const wallet = caller.wallets.get(chain);
    if (!wallet) return { atoms: 0n, heldBy: null };
    const [balance, held] = await Promise.all([
      ports().chains[chain]?.balance(wallet.address, assetId, caller.signal).catch(() => null) ?? null,
      heldAtoms(database(), caller.accountId, assetId),
    ]);
    if (balance === null) return null;
    return { atoms: balance > held.atoms ? balance - held.atoms : 0n, heldBy: held.atoms > 0n ? held.orderId : null };
  }

  /** Whose dollars pay: the coin's own chain first, and the rest from one other chain. */
  async function fund(caller: QuoteCaller, to: AppChain, spend: bigint): Promise<Funding> {
    const own = await free(caller, to, DOLLAR_ASSETS[to]);
    if (own === null) return { refusal: refuse("balance_unknown", { chain: to }) };
    if (own.atoms >= spend) return { ownAtoms: spend, moves: [], sendAtoms: 0n, from: null };

    const others = [...caller.wallets.keys()].filter((chain) => chain !== to);
    const sources = await Promise.all(others.map(async (from) => ({ from, dollars: await free(caller, from, DOLLAR_ASSETS[from]), moves: movesBetween(settings(), ports(), from, to) })));
    const least = (moves: readonly MovePort[]) => moves.reduce((most, move) => (move.minUsd > most ? move.minUsd : most), 0n);
    // A move has a smallest size, so it may bring more than what is missing.
    const needed = (moves: readonly MovePort[]) => (spend - own.atoms > least(moves) ? spend - own.atoms : least(moves));
    const enough = sources.filter(({ dollars, moves }) => dollars !== null && dollars.atoms >= needed(moves) && needed(moves) <= spend);
    const best = enough.filter(({ moves }) => moves.length > 0)
      .sort((a, b) => a.moves.length - b.moves.length || (b.dollars!.atoms > a.dollars!.atoms ? 1 : -1))[0];
    if (best) {
      const sendAtoms = needed(best.moves);
      return { ownAtoms: spend - sendAtoms, moves: best.moves, sendAtoms, from: best.from };
    }

    const unknown = sources.find(({ dollars }) => dollars === null);
    if (unknown) return { refusal: refuse("balance_unknown", { chain: unknown.from }) };
    const blocked = enough.find(({ moves }) => moves.length === 0);
    if (blocked) return { refusal: refuse("move_unavailable", { from_chain: blocked.from, to_chain: to }) };
    const total = sources.reduce((sum, { dollars }) => sum + dollars!.atoms, own.atoms);
    const holder = own.heldBy ?? sources.find(({ dollars }) => dollars!.heldBy)?.dollars!.heldBy ?? null;
    if (total < spend) return { refusal: holder ? refuse("order_open", { order_id: holder }) : refuse("not_enough_dollars", { available_usd: usdText(total) }) };
    const reachable = sources.filter(({ moves }) => moves.length > 0).map(({ dollars, moves }) => ({ atoms: dollars!.atoms, least: least(moves) }));
    if (reachable.some(({ atoms, least: smallest }) => atoms >= spend - own.atoms && smallest > spend)) return { refusal: refuse("too_small", { min_usd: usdText(reachable[0]!.least) }) };
    const most = reachable.reduce((top, { atoms }) => (atoms > top ? atoms : top), 0n);
    return { refusal: refuse("dollars_split", { most_usd: usdText(own.atoms + most) }) };
  }

  type PricedMoves = Readonly<{ prices: ReadonlyArray<Readonly<{ port: MovePort; send: bigint; price: MovePrice }>>; arrive: bigint; minArrive: bigint }>;

  /** Prices each move with what the one before it brings. The least amount follows from the least of the one before. */
  async function priceMoves(moves: readonly MovePort[], sendAtoms: bigint, signal: AbortSignal): Promise<PricedMoves | Readonly<{ refused: string }>> {
    const prices: Array<PricedMoves["prices"][number]> = [];
    let arrive = sendAtoms;
    let minArrive = sendAtoms;
    for (const port of moves) {
      const price = await port.price(arrive, signal);
      if (refused(price)) return price;
      const minimum = minArrive - (arrive - price.minArriveAtoms);
      if (minimum <= 0n) return { refused: "too_small" };
      prices.push({ port, send: arrive, price: { ...price, minArriveAtoms: minimum } });
      arrive = price.arriveAtoms;
      minArrive = minimum;
    }
    return { prices, arrive, minArrive };
  }

  function switchedOff(facts: AssetFacts, side: "buy" | "sell", caller: QuoteCaller): AppQuoteRefusal | null {
    const { chain, kind } = facts.asset;
    if (!settings().chains[chain][side] || !ports().trades[chain] || !ports().chains[chain]) return refuse("chain_off");
    // Selling stays possible for everybody.
    if (kind === "stock" && side === "buy") {
      if (!settings().stocks.on) return refuse("asset_off");
      if (caller.country === null || settings().stocks.countries_off.includes(caller.country)) return refuse("stock_region");
    }
    return facts.refusal;
  }

  async function termsMissing(facts: AssetFacts, side: "buy" | "sell", accountId: string): Promise<AppQuoteRefusal | null> {
    if (facts.asset.kind !== "stock" || side === "sell") return null;
    const version = settings().stocks.terms_version;
    const { rows } = await database().read("SELECT 1 FROM social_app_stock_terms WHERE account_id = $1 AND version = $2", [accountId, version]);
    return rows.length > 0 ? null : refuse("stock_terms", { terms_version: version });
  }

  const paidToday = async (accountId: string, cost: bigint): Promise<AppQuoteRefusal | null> =>
    (await blastCostSince(database(), accountId, now() - DAY_MS)) + cost > settings().daily_network_cost_usd ? refuse("network_fee_unavailable") : null;

  function answer(facts: AssetFacts, side: "buy" | "sell", slippageBps: number, spendUsd: string | null): AppQuote {
    return {
      quote_id: null, expires_at_ms: null, side, asset: facts.asset, spend_usd: spendUsd, slippage_bps: slippageBps, sell: null, receive: null, fees: null,
      moves: [], price_impact_bps: null, can_order: false, refusal: null, next_read_ms: NEXT_READ_MS,
    };
  }

  function feesOf(price: TradePrice, moved: Readonly<{ send: bigint; arrive: bigint; minArrive: bigint }>): OrderFees {
    return {
      blast: { bps: price.blastFeeBps, usd: usdText(price.blastFeeUsd) },
      moving: { usd: usdText(moved.send - moved.arrive), max_usd: usdText(moved.send - moved.minArrive) },
      network: { usd: "0.00", payer: "blast" },
      launchpad: price.launchpad && { bps: price.launchpad.feeBps, usd: usdText(price.launchpad.feeUsd) },
      creator: price.launchpad && { bps: price.launchpad.creatorFeeBps, usd: usdText(price.launchpad.creatorFeeUsd) },
    };
  }

  function seal(quote: Omit<SealedAppQuote, "expiresAtMs">): Pick<AppQuote, "quote_id" | "expires_at_ms" | "can_order"> {
    const expiresAtMs = now() + QUOTE_LIFETIME_MS;
    return { quote_id: sealToken(key(), PREFIX, { ...quote, expiresAtMs }), expires_at_ms: expiresAtMs, can_order: true };
  }

  async function facts(assetId: string, signal: AbortSignal): Promise<AssetFacts> {
    const found = await assetOf(assetId, signal);
    if (!found) throw new SocialRouteError("not_found");
    return found;
  }

  /** `retry`: the dollars already arrived, so nothing moves and only they are spent. */
  async function buy(caller: PricingCaller, facts: AssetFacts, spend: bigint, slippageBps: number, retry: SealedAppQuote["retry"]): Promise<AppQuote> {
    const { asset, multiplier } = facts;
    const wallet = caller.wallets.get(asset.chain);
    if (!wallet) throw new SocialRouteError("wallet_missing", { extra: { chain: asset.chain } });
    const base = answer(facts, "buy", slippageBps, usdText(spend));
    const off = switchedOff(facts, "buy", caller) ?? await termsMissing(facts, "buy", caller.accountId);
    const trades = ports().trades[asset.chain];
    if (!trades) return { ...base, refusal: off };

    let funding = await fund(caller, asset.chain, spend);
    if (retry && !("refusal" in funding) && funding.moves.length > 0) throw new SocialRouteError("dollars_used");
    const short = "refusal" in funding ? funding.refusal : null;
    // Without the dollars the price of the coin alone is still worth showing.
    if ("refusal" in funding) funding = { ownAtoms: spend, moves: [], sendAtoms: 0n, from: null };
    const moved = await priceMoves(funding.moves, funding.sendAtoms, caller.signal);
    if (refused(moved)) return { ...base, refusal: off ?? refuse(moved.refused === "too_small" ? "too_small" : "move_unavailable", { from_chain: funding.from, to_chain: asset.chain, min_usd: usdText(funding.moves[0]!.minUsd) }) };

    const rate = feeBps(asset);
    const paid = funding.ownAtoms + moved.arrive;
    const price = await trades.price({ side: "buy", assetId: asset.asset_id, payAtoms: paid, slippageBps, feeBps: rate, contractsVersion: caller.contractsVersion }, caller.signal);
    if (refused(price)) return { ...base, refusal: off ?? refuse(price.refused, price.details) };
    // The least the person can get is for the least that can arrive.
    const minAtoms = price.minReceiveAtoms * (funding.ownAtoms + moved.minArrive) / paid;
    const fees = feesOf(price, { send: funding.sendAtoms, arrive: moved.arrive, minArrive: moved.minArrive });
    const shown: AppQuote = {
      ...base,
      receive: {
        atoms: price.receiveAtoms.toString(), min_atoms: minAtoms.toString(),
        shown_amount: shownAmount(price.receiveAtoms, asset.decimals, multiplier), min_shown_amount: shownAmount(minAtoms, asset.decimals, multiplier),
      },
      fees,
      moves: moved.prices.map(({ port, send, price: move }) => ({
        from_chain: port.from, to_chain: port.to, send_usd: usdText(send), min_arrive_usd: usdText(move.minArriveAtoms), promised: move.promised, seconds: move.seconds,
      })),
      price_impact_bps: price.priceImpactBps,
    };
    const cost = moved.prices.reduce((sum, { price: move }) => sum + move.blastCostUsd, price.blastCostUsd);
    const refusal = off ?? short ?? await paidToday(caller.accountId, cost);
    if (refusal) return { ...shown, refusal };

    const accepted: Accepted = { min_atoms: minAtoms.toString(), min_usd: null, slippage_bps: slippageBps, fees };
    const asks: StepAsk[] = moved.prices.map(({ port, price: move }, index) => ({
      kind: "move", chain: port.from, toChain: port.to, walletId: caller.wallets.get(port.from)!.walletId, sender: caller.wallets.get(port.from)!.address, recipient: caller.wallets.get(port.to)!.address,
      ownAtoms: index === 0 ? funding.sendAtoms.toString() : "0", minArriveAtoms: move.minArriveAtoms.toString(), blastCostUsd: move.blastCostUsd.toString(), contractsVersion: caller.contractsVersion,
    }));
    asks.push({
      kind: "buy", chain: asset.chain, walletId: wallet.walletId, sender: wallet.address, assetId: asset.asset_id, payAssetId: DOLLAR_ASSETS[asset.chain], ownAtoms: funding.ownAtoms.toString(),
      minReceiveAtoms: minAtoms.toString(), slippageBps, feeBps: price.blastFeeBps, blastCostUsd: price.blastCostUsd.toString(), contractsVersion: caller.contractsVersion,
    });
    return { ...shown, ...seal({ accountId: caller.accountId, retry, side: "buy", terms: { asset, multiplier, spendUsd: usdText(spend), accepted }, asks: [...asks] as SealedAppQuote["asks"] }) };
  }

  async function sell(caller: PricingCaller, facts: AssetFacts, amount: bigint | "all", slippageBps: number): Promise<AppQuote> {
    const { asset, multiplier } = facts;
    const wallet = caller.wallets.get(asset.chain);
    if (!wallet) throw new SocialRouteError("wallet_missing", { extra: { chain: asset.chain } });
    const base = answer(facts, "sell", slippageBps, null);
    const off = switchedOff(facts, "sell", caller);
    const trades = ports().trades[asset.chain];
    const held = await free(caller, asset.chain, asset.asset_id);
    if (!trades || held === null) return { ...base, refusal: off ?? refuse("balance_unknown", { chain: asset.chain }) };
    const atoms = amount === "all" ? held.atoms : amount;
    if (atoms === 0n || atoms > held.atoms) {
      if (held.heldBy) return { ...base, refusal: refuse("order_open", { order_id: held.heldBy }) };
      throw new SocialRouteError("invalid_amount");
    }

    const price = await trades.price({ side: "sell", assetId: asset.asset_id, payAtoms: atoms, slippageBps, feeBps: 0, contractsVersion: caller.contractsVersion }, caller.signal);
    const selling = { atoms: atoms.toString(), shown_amount: shownAmount(atoms, asset.decimals, multiplier) };
    if (refused(price)) return { ...base, sell: { ...selling, value_usd: null }, refusal: off ?? refuse(price.refused, price.details) };
    const fees = feesOf(price, { send: 0n, arrive: 0n, minArrive: 0n });
    const minUsd = usdText(price.minReceiveAtoms);
    const shown: AppQuote = {
      ...base, sell: { ...selling, value_usd: usdText(price.receiveAtoms + price.blastFeeUsd) },
      receive: { chain: asset.chain, usd: usdText(price.receiveAtoms), min_usd: minUsd }, fees, price_impact_bps: price.priceImpactBps,
    };
    const refusal = off ?? await paidToday(caller.accountId, price.blastCostUsd);
    if (refusal) return { ...shown, refusal };
    return {
      ...shown,
      ...seal({
        accountId: caller.accountId, retry: null, side: "sell",
        terms: { asset, multiplier, spendUsd: null, accepted: { min_atoms: null, min_usd: minUsd, slippage_bps: slippageBps, fees } },
        asks: [{
          kind: "sell", chain: asset.chain, walletId: wallet.walletId, sender: wallet.address, assetId: asset.asset_id, payAssetId: asset.asset_id, ownAtoms: atoms.toString(),
          minReceiveAtoms: price.minReceiveAtoms.toString(), slippageBps, feeBps: price.blastFeeBps, blastCostUsd: price.blastCostUsd.toString(), contractsVersion: caller.contractsVersion,
        }],
      }),
    };
  }

  /** A buy that got its dollars but not its coin, priced again with exactly those dollars. */
  async function again(caller: PricingCaller, orderId: string, slippageBps: number | undefined): Promise<AppQuote> {
    const order = await readOrder(database(), orderId, caller.accountId);
    if (!order) throw new SocialRouteError("not_found");
    if (order.open) throw new SocialRouteError("order_checking");
    if (!orderStatus(order.side, order.steps).canRetry) throw new SocialRouteError("order_changed");
    const last = currentSteps(order.steps).at(-1)!;
    const found = await facts(order.assetId, caller.signal);
    return buy(caller, found, last.payAtoms, slippageBps ?? found.defaultSlippageBps, { orderId, attempt: last.attempt + 1 });
  }

  return Object.freeze({
    async price(person: QuoteCaller, request: AppQuoteRequest): Promise<AppQuote> {
      const caller = { ...person, contractsVersion: request.contracts_version };
      if ("order_id" in request) return again(caller, request.order_id, request.slippage_bps);
      const found = await facts(request.asset_id, caller.signal);
      const slippageBps = request.slippage_bps ?? found.defaultSlippageBps;
      if (request.side === "sell") return sell(caller, found, "all" in request ? "all" : BigInt(request.atoms), slippageBps);
      const spend = usdAtoms(request.spend_usd);
      if (spend === null || spend > settings().max_order_usd) throw new SocialRouteError("invalid_amount");
      return buy(caller, found, spend, slippageBps, null);
    },

    /** The price behind a `quote_id`, checked again for what may have changed since. */
    async open(caller: QuoteCaller, quoteId: string): Promise<SealedAppQuote> {
      const quote = openAppQuote(key(), quoteId);
      if (!quote || quote.accountId !== caller.accountId) throw new SocialRouteError("invalid_request");
      if (now() >= quote.expiresAtMs) throw new SocialRouteError("quote_expired");
      const side = quote.side === "sell" ? "sell" : "buy";
      const found = await facts(quote.terms.asset.asset_id, caller.signal);
      if (switchedOff(found, side, caller) ?? await termsMissing(found, side, caller.accountId)) throw new SocialRouteError("quote_expired");
      return quote;
    },
  });
}

export type AppQuotes = ReturnType<typeof createAppQuotes>;
