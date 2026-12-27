/**
 * The stub's trade backend: the viewer's wallet read, quotes, built trades, the sponsor's execute and settlement,
 * each answer checked against its contract. Pool swaps (graduated coins) reach no chain: the built bytes are a valid
 * Sui transaction that names the viewer as sender (so the app's sender and digest checks pass) and is never executed;
 * the sponsor's execute "lands" the trade (a buy or a sale): the live socket gets the viewer's own fill, and settle answers it
 * confirmed. Curve trades (bonding coins) are built as the backend builds them (`curve-buy.ts`: the SDK's
 * `LaunchpadTransactions` against this stub's node) and execute on the stub chain (chain.ts), which emits the
 * contract's `Bought`/`Sold` event; the wallet read follows what the chain moved. A batch (the one-tap trades, and Sell
 * all) holds many of both kinds in one transaction, and executes on the stub chain.
 */
import { randomUUID } from "node:crypto";

import { socialTransferRequestSchema, socialTransferSchema, socialWalletBalanceSchema, socialWalletSchema } from "@blast/core/modules/social/contracts/coins.ts";
import {
  SOCIAL_TRADE_BASE_COINS,
  socialTradeQuoteRequestSchema,
  socialTradeQuoteSchema,
  socialTradeRequestSchema,
  socialTradeSchema,
} from "@blast/core/modules/social/contracts/trades.ts";
import { TRADE_BATCH_PATH, tradeBatchBuildSchema, tradeBatchRequestSchema, type BatchTrade, type TradeBatchReason } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { sponsorRequestSchema } from "@blast/core/modules/presale/contracts/sponsor-request.ts";
import { executeResponseSchema, sponsorResponseSchema } from "@blast/core/modules/presale/contracts/transaction-responses.ts";
import { curveSponsorRequestSchema, curveSponsoredBuildSchema } from "@blast/core/modules/launchpad-coin/curve-payment.ts";
import { launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { decodeLaunchObject, LaunchpadTransactions, previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction, TransactionDataBuilder, type TransactionObjectArgument } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, normalizeSuiAddress, toBase58, toBase64 } from "@mysten/sui/utils";

import { VIEWER } from "./board.ts";
import { execute, MANIFEST, objectOf, standsFor, walletDelta, type Swap } from "./chain.ts";
import { ALTERNATE_ADDRESS, ALTERNATE_TOKEN } from "./header-account.ts";
import { checked } from "./reads.ts";
import { json, sessionOf, unauthorized, type Route, type RouteRequest } from "./route.ts";

const SUI = SOCIAL_TRADE_BASE_COINS.sui;
const USDC = SOCIAL_TRADE_BASE_COINS.usdc;
/** The stub's SUI price (the same as the prices read). */
const SUI_USD = 3.2;
const SPONSOR = `0x${"5".repeat(64)}`;
const QUOTE_TTL_MS = 20_000;

type Side = "buy" | "sell";
type Built = { trade: ReturnType<typeof tradeOf>; symbol: string; side: Side; sui: number; executed: boolean };
const quotes = new Map<string, { side: Side; in_coin: string; out_coin: string; amount_in: string; min_out: string; amount_out: string }>();
const trades = new Map<string, Built>();
const byKey = new Map<string, string>();
const byReservation = new Map<string, string>();
/** What the trade routes saw, for specs: each create and execute, oldest first. */
export const tradeLog: { kind: "quote" | "create" | "batch" | "execute" | "settle" | "transfer" | "sponsor"; symbol: string | null; at: number }[] = [];
/** Sponsored withdrawals by reservation id: the full bytes' digest, once the sponsor wrapped the wallet's kind. */
const sponsored = new Map<string, { digest: string }>();
/** Transactions that run on the stub chain (curve trades and batches) by reservation id: the full bytes the viewer signs. */
const chainReservations = new Map<string, { bytes: Uint8Array; executed: boolean }>();
/** Withdrawals by request id: the first body, and the record answered for it. */
const transfers = new Map<string, { body: string; record: Record<string, unknown> }>();

export function resetTrades() {
  quotes.clear();
  trades.clear();
  byKey.clear();
  byReservation.clear();
  transfers.clear();
  sponsored.clear();
  chainReservations.clear();
  tradeLog.length = 0;
}

const same = (a: string, b: string) => normalizeStructTag(a) === normalizeStructTag(b);

/**
 * The viewer's wallet coins: SUI and USDC, plus the held board coins (the portfolio's) and any coin the stub chain
 * moved in since; each balance includes what the chain moved (chain.ts `walletDelta`). The fullnode stub's balances.
 */
export function walletCoins(board: RouteRequest["live"]["board"]) {
  const atoms = (coinType: string, start: bigint) => {
    const total = start + (walletDelta.get(normalizeStructTag(coinType)) ?? 0n);
    return total > 0n ? total : 0n;
  };
  const sui = atoms(SUI, 140_100_000_000n);
  const usdc = atoms(USDC, 25_000_000n);
  const start = new Map<string, bigint>([["MOON", 2_000_000n], ["SNOW", 500_000n], ["AUG", 300_000n]].map(([symbol, whole]) => [symbol as string, (whole as bigint) * 1_000_000_000n]));
  const moved = [...board.coins.values()].filter((c) => !start.has(c.symbol) && (walletDelta.get(normalizeStructTag(c.coinType)) ?? 0n) > 0n).map((c) => c.symbol);
  return [
    { coin_type: SUI, symbol: "SUI", name: "Sui", decimals: 9, atoms: sui.toString(), usd_price: SUI_USD.toFixed(2), value_usd: ((Number(sui) / 1e9) * SUI_USD).toFixed(2), icon_url: null, presale: null },
    { coin_type: USDC, symbol: "USDC", name: "USD Coin", decimals: 6, atoms: usdc.toString(), usd_price: "1", value_usd: (Number(usdc) / 1e6).toFixed(2), icon_url: null, presale: null },
    ...[...start.keys(), ...moved].map((symbol) => {
      const coin = board.bySymbol(symbol);
      const held = atoms(coin.coinType, start.get(symbol) ?? 0n);
      const price = Number(board.row(coin.n, "1h").price_usd ?? 0);
      return { coin_type: coin.coinType, symbol, name: coin.name, decimals: 9, atoms: held.toString(), usd_price: String(price), value_usd: ((Number(held) / 1e9) * price).toFixed(2), icon_url: null, presale: null };
    }),
  ];
}

/** The atoms of `coinType` that `owner` holds: the viewer's wallet coins; any other owner holds nothing. */
export function heldAtoms(board: RouteRequest["live"]["board"], owner: string, coinType: string): bigint {
  if (normalizeSuiAddress(owner) !== VIEWER.address) return 0n;
  const coin = walletCoins(board).find((c) => same(c.coin_type, coinType));
  return coin ? BigInt(coin.atoms) : 0n;
}

/** The stub's own node, as the backend's chain client reads it (loopback). */
let node: SuiGrpcClient | null = null;
const stubNode = () => (node ??= new SuiGrpcClient({ network: "mainnet", baseUrl: `http://127.0.0.1:${process.env.STUB_PORT ?? 4518}` }));

/** A coin's price in SUI per whole coin, from the board. */
function priceInSui(r: RouteRequest, coinType: string): { symbol: string; perCoin: number } | null {
  const coin = [...r.live.board.coins.values()].find((c) => same(c.coinType, coinType));
  if (!coin) return null;
  const usd = Number(r.live.board.row(coin.n, "1h").price_usd ?? 0);
  return usd > 0 ? { symbol: coin.symbol, perCoin: usd / SUI_USD } : null;
}

const GAS_BUDGET = 10_000_000;

let gasVersion = 7;
/** The sponsor's gas around a transaction: its gas coin (never on chain), price and budget. The coin's next version each time, so no two trades are one transaction. */
function onSponsorGas(tx: Transaction) {
  tx.setGasOwner(SPONSOR);
  tx.setGasPayment([{ objectId: `0x${"6".repeat(64)}`, version: String(gasVersion++), digest: toBase58(new Uint8Array(32).fill(9)) }]);
  tx.setGasPrice(1_000);
  tx.setGasBudget(GAS_BUDGET);
}

/** Valid, never-executed transaction bytes from the viewer: `0x2::coin::zero<out>` sent to themselves, on the sponsor's gas. */
async function builtBytes(outCoin: string) {
  const tx = new Transaction();
  tx.setSender(VIEWER.address);
  onSponsorGas(tx);
  tx.transferObjects([tx.moveCall({ target: "0x2::coin::zero", typeArguments: [outCoin] })], VIEWER.address);
  const bytes = await tx.build();
  return { bytes: toBase64(bytes), digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
}

type Leg = Readonly<{
  coin_type: string; in_coin: string; amount_in: bigint; out_coin: string; expected_out: bigint; min_out: bigint;
  /** Adds the trade to the transaction, paid with what it gives. */
  add(tx: Transaction, given: TransactionObjectArgument): void;
  /** What a trade through pools stands for on the stub chain, which has none. */
  swap?: Swap;
}>;

/** One trade of a batch at the price it has now, or why it cannot be in it. */
function legOf(r: RouteRequest, trade: BatchTrade): Leg | TradeBatchReason {
  if (trade.kind === "curve_buy") return curveLeg(r, trade, trade.launch_id);
  if (trade.kind === "sale") return trade.launch_id === undefined ? poolSale(r, trade) : curveLeg(r, trade, trade.launch_id);
  const quote = quotes.get(trade.quote_id);
  if (!quote) return "try_again";
  return poolLeg(r, trade.coin_type, quote.side, quote.in_coin, quote.out_coin, [BigInt(quote.amount_in), BigInt(quote.amount_out), BigInt(quote.min_out)]);
}

function poolLeg(r: RouteRequest, coinType: string, side: Side, inCoin: string, outCoin: string, [amountIn, amountOut, minOut]: readonly [bigint, bigint, bigint]): Leg {
  return {
    coin_type: coinType, in_coin: inCoin, amount_in: amountIn, out_coin: outCoin, expected_out: amountOut, min_out: minOut,
    add: (tx, given) => tx.transferObjects([given, tx.moveCall({ target: "0x2::coin::zero", typeArguments: [outCoin] })], VIEWER.address),
    swap: { symbol: symbolOf(r, coinType) ?? "?", side, sui: Number(side === "buy" ? amountIn : amountOut) / 1e9, from: inCoin, target: outCoin, amountIn, amountOut },
  };
}

function poolSale(r: RouteRequest, trade: Extract<BatchTrade, { kind: "sale" }>): Leg | TradeBatchReason {
  const coin = priceInSui(r, trade.coin_type);
  if (!coin) return "no_market";
  const [amount, minOut] = [BigInt(trade.amount), BigInt(trade.min_out)];
  const out = BigInt(Math.floor((Number(amount) / 1e9) * coin.perCoin * (trade.payout === "sui" ? 1e9 : SUI_USD * 1e6)));
  return out < minOut ? "price_moved" : poolLeg(r, trade.coin_type, "sell", trade.coin_type, SOCIAL_TRADE_BASE_COINS[trade.payout], [amount, out, minOut]);
}

/** A trade on the coin's curve. One paid with, or paying out, a coin swapped on the way is not stubbed. */
function curveLeg(r: RouteRequest, trade: Exclude<BatchTrade, { kind: "quote" }>, launchId: string): Leg | TradeBatchReason {
  const launch = launchOn(r, launchId);
  if (launch?.lifecycle !== "Live" || trade.amount === undefined) return "no_market";
  if (trade.kind === "sale" && !same(launch.quoteType, SOCIAL_TRADE_BASE_COINS[trade.payout])) return "no_market";
  const [amount, minOut] = [BigInt(trade.amount), BigInt(trade.min_out)];
  const { call } = new LaunchpadTransactions(launchpadDeployment(MANIFEST));
  const args = { launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion }, memeType: launch.memeType, quoteType: launch.quoteType };
  const leg: Leg = trade.kind === "sale" ? {
    coin_type: trade.coin_type, in_coin: launch.memeType, amount_in: amount, out_coin: launch.quoteType, min_out: minOut,
    expected_out: previewSell(launch, amount, launch.sellBurnBps).quoteOutNet,
    add: (tx, memeCoin) => tx.transferObjects([tx.add(call.sell({ ...args, memeCoin, minQuoteOut: minOut }))], VIEWER.address),
  } : {
    coin_type: trade.coin_type, in_coin: launch.quoteType, amount_in: amount, out_coin: launch.memeType, min_out: minOut,
    expected_out: previewBuy(launch, amount).memeOutNet,
    add(tx, quoteCoin) {
      const bought = tx.add(call.buy({ ...args, quoteCoin, minMemeOut: minOut }));
      tx.transferObjects([bought[0]!, bought[1]!], VIEWER.address);
    },
  };
  return leg.expected_out < minOut ? "price_moved" : leg;
}

/** The trades that can go together, and the others with their reason. Many buys share the wallet's SUI: first come, first served. */
function sortLegs(r: RouteRequest, trades: readonly BatchTrade[]) {
  const spent = new Map<string, bigint>();
  const legs: Leg[] = [];
  const leftOut: { coin_type: string; reason: TradeBatchReason }[] = [];
  for (const trade of trades) {
    const leg = legOf(r, trade);
    if (typeof leg === "string") {
      leftOut.push({ coin_type: trade.coin_type, reason: leg });
      continue;
    }
    const needs = (spent.get(leg.in_coin) ?? 0n) + leg.amount_in;
    if (heldAtoms(r.live.board, VIEWER.address, leg.in_coin) < needs) leftOut.push({ coin_type: trade.coin_type, reason: "insufficient_balance" });
    else {
      spent.set(leg.in_coin, needs);
      legs.push(leg);
    }
  }
  return { legs, leftOut };
}

/** The trades as one transaction on the sponsor's gas, and how many of its commands follow each trade's own. */
async function batchBytes(legs: readonly Leg[]) {
  const tx = new Transaction();
  tx.setSender(VIEWER.address);
  const given = legs.map((leg) => tx.coin({ type: leg.in_coin, balance: leg.amount_in, useGasCoin: false }));
  const ends = legs.map((leg, at) => {
    leg.add(tx, given[at]!);
    return tx.getData().commands.length;
  });
  const full = Transaction.fromKind(await tx.build({ client: stubNode(), onlyTransactionKind: true }));
  full.setSender(VIEWER.address);
  onSponsorGas(full);
  return { bytes: await full.build(), after: ends.map((end) => ends.at(-1)! - end) };
}

/** A coin's launch as the stub node holds it, or null. */
function launchOn(r: RouteRequest, launchId: string) {
  const object = objectOf(r.live.board, launchId);
  if (!object) return null;
  return decodeLaunchObject({ objectId: object.objectId, initialSharedVersion: String(object.owner.version), mutable: true, type: object.objectType, content: object.contents }, MANIFEST.packages.launchpad.originalPackageId);
}

const symbolOf = (r: RouteRequest, coinType: string) => [...r.live.board.coins.values()].find((c) => same(c.coinType, coinType))?.symbol ?? null;

/** The sponsor co-signs and submits: the stub chain checks the viewer's signature and lands the trades. */
async function landOnChain(r: RouteRequest, sent: { bytes: Uint8Array; executed: boolean }, signature: string) {
  const ran = await execute(r.live.board, sent.bytes, signature, (owner, coinType) => heldAtoms(r.live.board, owner, coinType));
  for (const symbol of ran.trades.length > 0 ? ran.trades.map((trade) => trade.symbol) : [null]) tradeLog.push({ kind: "execute", symbol, at: Date.now() });
  if (!sent.executed) for (const { symbol, side, sui } of ran.trades) r.live.trade({ symbol, side, sui, actor: VIEWER.address });
  sent.executed = true;
  return json(checked(executeResponseSchema, { digest: ran.digest, effects: { status: ran.error ? "failure" : "success", gas_used: "1000" } }));
}

function tradeOf(fields: { trade_id: string; status: "built" | "confirmed" | "failed"; side: Side; in_coin: string; out_coin: string; amount_in: string; amount_out: string; min_out: string; reservation_id: string; transaction_bytes: string | null; digest: string | null; filled: string | null; failure_code?: "quote_expired" | null }) {
  const now = Date.now();
  return {
    trade_id: fields.trade_id, status: fields.status, side: fields.side, in_coin: fields.in_coin, out_coin: fields.out_coin,
    amount_in: fields.amount_in, amount_out: fields.amount_out, min_out: fields.min_out, amount_out_filled: fields.filled,
    route_label: "Cetus", network_fee: { payer: "blast" as const, label: "Paid by Blast" as const }, reservation_id: fields.reservation_id,
    transaction_bytes: fields.transaction_bytes, digest: fields.digest, expires_at_ms: fields.status === "built" ? now + 60_000 : null,
    failure_code: fields.failure_code ?? null, created_at_ms: now, settled_at_ms: fields.status === "built" ? null : now,
  };
}

export function tradeRoutes(): Route[] {
  return [
    {
      method: "GET", path: "/api/social/me/wallet", handle(r) {
        const session = sessionOf(r);
        if (!session) return unauthorized();
        const own = session === ALTERNATE_TOKEN ? { address: ALTERNATE_ADDRESS, signer: "privy" } : { address: VIEWER.address, signer: "wallet" };
        const coins = walletCoins(r.live.board);
        const balanceCoin = r.url.searchParams.get("balance_coin");
        if (balanceCoin) {
          const coin = coins.find((c) => same(c.coin_type, balanceCoin));
          return json(checked(socialWalletBalanceSchema, { address: own.address, coin_type: normalizeStructTag(balanceCoin), atoms: coin?.atoms ?? "0", as_of_ms: Date.now() }));
        }
        return json(checked(socialWalletSchema, { ...own, fee: "sponsored", coins: r.url.searchParams.has("identity") ? null : coins, as_of_ms: Date.now() }));
      },
    },
    {
      method: "POST", path: "/api/social/trades/quote", async handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const body = socialTradeQuoteRequestSchema.parse(await r.request.json());
        const now = Date.now();
        const buying = same(body.in_coin, SUI) || same(body.in_coin, USDC);
        const coin = priceInSui(r, buying ? body.out_coin : body.in_coin);
        const inAtoms = BigInt(body.amount_in ?? "1000000000");
        const quoteSui = same(body.in_coin, USDC) ? 1 / SUI_USD : 1;
        const decimalsIn = same(body.in_coin, USDC) ? 6 : 9;
        const inWhole = Number(inAtoms) / 10 ** decimalsIn;
        const outUsdc = same(body.out_coin, USDC);
        const perCoin = coin?.perCoin ?? 1;
        const outInRoute = buying ? (inWhole * quoteSui) / perCoin : inWhole * perCoin;
        const atomsPerOut = outUsdc ? SUI_USD * 1e6 : 1e9;
        const outAtoms = BigInt(Math.floor(outInRoute * atomsPerOut));
        const slippage = body.slippage_bps ?? 50;
        const minOut = (outAtoms * BigInt(10_000 - slippage)) / 10_000n;
        const quoteId = `q1.e2e${randomUUID().replaceAll("-", "")}`;
        tradeLog.push({ kind: "quote", symbol: coin?.symbol ?? null, at: now });
        if (coin) quotes.set(quoteId, { side: buying ? "buy" : "sell", in_coin: body.in_coin, out_coin: body.out_coin, amount_in: inAtoms.toString(), amount_out: outAtoms.toString(), min_out: minOut.toString() });
        const usdIn = ((buying ? inWhole * quoteSui : outInRoute) * SUI_USD).toFixed(2);
        return json(checked(socialTradeQuoteSchema, coin ? {
          balance_failure: null, quote_id: quoteId, expires_at_ms: now + QUOTE_TTL_MS, quoted_at_ms: now, side: body.side,
          in_coin: body.in_coin, out_coin: body.out_coin, amount_in: inAtoms.toString(), amount_out: outAtoms.toString(), min_out: minOut.toString(),
          slippage_bps: slippage, price_impact_bps: 12, price_impact_unavailable: null, fee_bps: 25, fee_amount: ((outAtoms * 25n) / 10_000n).toString(),
          blast_fee_bps: 0, blast_fee_amount: "0", route: [], route_label: "Cetus", price_per_out: coin.perCoin.toPrecision(6),
          amount_in_usd: usdIn, amount_out_usd: usdIn, network_fee: { payer: "blast", label: "Paid by Blast", estimate_mist: "2000000" },
          dry_run: "passed", offer_refused: null, unavailable_reason: null,
        } : {
          balance_failure: null, quote_id: null, expires_at_ms: null, quoted_at_ms: now, side: body.side, in_coin: body.in_coin, out_coin: body.out_coin,
          amount_in: null, amount_out: null, min_out: null, slippage_bps: slippage, price_impact_bps: null, price_impact_unavailable: null, fee_bps: null,
          fee_amount: null, blast_fee_bps: null, blast_fee_amount: null, route: [], route_label: null, price_per_out: null, amount_in_usd: null,
          amount_out_usd: null, network_fee: null, dry_run: "not_run", offer_refused: null, unavailable_reason: "no_pool",
        }));
      },
    },
    {
      method: "POST", path: "/api/social/trades", async handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const body = socialTradeRequestSchema.parse(await r.request.json());
        const replay = byKey.get(body.idempotency_key);
        if (replay) return json(checked(socialTradeSchema, trades.get(replay)!.trade));
        const quote = quotes.get(body.quote_id);
        // The board coin is what a buy gets and what a sale gives.
        const coin = quote ? priceInSui(r, quote.side === "buy" ? quote.out_coin : quote.in_coin) : null;
        const tradeId = randomUUID();
        const reservation = randomUUID();
        tradeLog.push({ kind: "create", symbol: coin?.symbol ?? null, at: Date.now() });
        if (!quote || !coin || quote.amount_in !== body.amount_in || quote.min_out !== body.min_out) {
          const trade = tradeOf({ trade_id: tradeId, status: "failed", side: quote?.side ?? "buy", in_coin: SUI, out_coin: SUI, amount_in: body.amount_in, amount_out: "0", min_out: body.min_out, reservation_id: reservation, transaction_bytes: null, digest: null, filled: null, failure_code: "quote_expired" });
          return json(checked(socialTradeSchema, trade), 201);
        }
        const built = await builtBytes(quote.out_coin);
        const trade = tradeOf({ trade_id: tradeId, status: "built", ...quote, reservation_id: reservation, transaction_bytes: built.bytes, digest: built.digest, filled: null });
        const sui = Number(quote.side === "buy" ? quote.amount_in : quote.amount_out) / 1e9;
        trades.set(tradeId, { trade, symbol: coin.symbol, side: quote.side, sui, executed: false });
        byKey.set(body.idempotency_key, tradeId);
        byReservation.set(reservation, tradeId);
        return json(checked(socialTradeSchema, trade), 201);
      },
    },
    // Many trades in one transaction, as packages/server's `buildTradeBatch` answers it: the coin each one gives is taken
    // first, then trade after trade. One whose price passed its limit, or that the wallet cannot pay, is left out alone.
    {
      method: "POST", path: TRADE_BATCH_PATH, async handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const parsed = tradeBatchRequestSchema.safeParse(await r.request.json().catch(() => null));
        if (!parsed.success) return json({ error: { code: "invalid_request", message: "Nothing was sent." } }, 400);
        const { legs, leftOut } = sortLegs(r, parsed.data.trades);
        const answer = { sender: VIEWER.address, later: [], left_out: leftOut };
        if (legs.length === 0) return json(checked(tradeBatchBuildSchema, { ...answer, trades: [], transaction: null }));
        const { bytes, after } = await batchBytes(legs);
        standsFor(TransactionDataBuilder.getDigestFromBytes(bytes), legs.flatMap((leg) => leg.swap ?? []));
        const reservation = randomUUID();
        chainReservations.set(reservation, { bytes, executed: false });
        for (const leg of legs) tradeLog.push({ kind: "batch", symbol: symbolOf(r, leg.coin_type), at: Date.now() });
        return json(checked(tradeBatchBuildSchema, {
          ...answer,
          trades: legs.map((leg, at) => ({
            coin_type: leg.coin_type, in_coin: leg.in_coin, amount_in: leg.amount_in.toString(), out_coin: leg.out_coin,
            expected_out: leg.expected_out.toString(), min_out: leg.min_out.toString(), commands_after: after[at]!,
          })),
          transaction: { payer: "blast", reservation_id: reservation, transaction_bytes: toBase64(bytes), expires_at_ms: Date.now() + 60_000 },
        }));
      },
    },
    // The sponsored curve trade, as packages/server's `buildSponsoredCurveTrade` builds it: the Live launch read from
    // the node, a balance check, the SDK's `buy`/`sell` kind against the node, then the sponsor's gas around it. The
    // app signs only when these kind bytes equal its own build. A routed (quote_id) buy is not stubbed: 400.
    {
      method: "POST", path: "/api/social/trades/curve-buy", async handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const parsed = curveSponsorRequestSchema.safeParse(await r.request.json().catch(() => null));
        if (!parsed.success || parsed.data.quote_id) return json({ error: { code: "invalid_request", message: "Nothing was sent." } }, 400);
        const input = parsed.data;
        const launch = launchOn(r, input.launch_id);
        if (launch?.lifecycle !== "Live") return json({ error: { code: "invalid_request", message: "Nothing was sent." } }, 400);
        const amount = BigInt(input.amount);
        if (heldAtoms(r.live.board, VIEWER.address, input.direction === "buy" ? launch.quoteType : launch.memeType) < amount) {
          return json({ error: { code: "insufficient_balance", message: "Nothing was sent." } }, 400);
        }
        const sdk = new LaunchpadTransactions(launchpadDeployment(MANIFEST));
        const args = { launch: { objectId: launch.objectId, initialSharedVersion: launch.initialSharedVersion, mutable: true as const }, memeType: launch.memeType, quoteType: launch.quoteType, recipient: VIEWER.address };
        const tx = input.direction === "buy"
          ? sdk.buy({ ...args, quoteAmount: amount, minMemeOut: BigInt(input.min_out), useGasCoin: false })
          : sdk.sell({ ...args, memeAmount: amount, minQuoteOut: BigInt(input.min_out) });
        tx.setSender(VIEWER.address);
        const kind = await tx.build({ client: stubNode(), onlyTransactionKind: true });
        const full = Transaction.fromKind(kind);
        full.setSender(VIEWER.address);
        onSponsorGas(full);
        const bytes = await full.build();
        const reservation = randomUUID();
        chainReservations.set(reservation, { bytes, executed: false });
        tradeLog.push({ kind: "sponsor", symbol: symbolOf(r, launch.memeType), at: Date.now() });
        return json(checked(curveSponsoredBuildSchema, { reservation_id: reservation, transaction_bytes: toBase64(bytes), expires_at_ms: Date.now() + 60_000, transaction_kind_bytes: toBase64(kind) }));
      },
    },
    // The sponsor wraps the wallet's transaction kind in its own gas, as the backend does: the app signs these bytes
    // only when their kind and sender are exactly its own. Only a withdrawal is sponsored here (trades come built).
    {
      method: "POST", path: "/api/presale/sponsor", async handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const parsed = sponsorRequestSchema.safeParse(await r.request.json().catch(() => null));
        if (!parsed.success) return json({ error: { code: "invalid_request", message: "Nothing was sent." } }, 400);
        if (parsed.data.intent !== "withdraw") return json({ error: { code: "intent_not_allowed", message: "Nothing was sent." } }, 403);
        const tx = Transaction.fromKind(fromBase64(parsed.data.transaction_kind_bytes));
        tx.setSender(parsed.data.sender);
        onSponsorGas(tx);
        const bytes = await tx.build();
        const reservation = randomUUID();
        sponsored.set(reservation, { digest: TransactionDataBuilder.getDigestFromBytes(bytes) });
        tradeLog.push({ kind: "sponsor", symbol: null, at: Date.now() });
        return json(checked(sponsorResponseSchema, { reservation_id: reservation, transaction_bytes: toBase64(bytes), sponsor_signature: "", expires_at_ms: Date.now() + 60_000, gas_budget: String(GAS_BUDGET) }));
      },
    },
    {
      method: "POST", path: "/api/presale/sponsor/:reservation_id/execute", async handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const { user_signature: signature } = await r.request.json() as { user_signature?: string };
        const onChain = chainReservations.get(r.params.reservation_id!);
        if (onChain && signature) return landOnChain(r, onChain, signature);
        const withdrawal = sponsored.get(r.params.reservation_id!);
        if (withdrawal && signature) {
          tradeLog.push({ kind: "execute", symbol: null, at: Date.now() });
          return json(checked(executeResponseSchema, { digest: withdrawal.digest, effects: { status: "success", gas_used: "0" } }));
        }
        const built = trades.get(byReservation.get(r.params.reservation_id!) ?? "");
        if (!built || !signature) return json({ error: { code: "reservation_not_found", message: "Nothing was sent." } }, 404);
        tradeLog.push({ kind: "execute", symbol: built.symbol, at: Date.now() });
        if (!built.executed) {
          built.executed = true;
          built.trade = { ...built.trade, status: "confirmed", amount_out_filled: built.trade.amount_out, transaction_bytes: null, expires_at_ms: null, settled_at_ms: Date.now() };
          // The viewer's own fill reaches every open socket, as the indexer's activity would.
          r.live.trade({ symbol: built.symbol, side: built.side, sui: built.sui, actor: VIEWER.address });
        }
        return json({ digest: built.trade.digest, effects: { status: "success" } });
      },
    },
    // A withdrawal, as the backend records it: 201 pending (submitted with a digest); the same body with a digest
    // settles it confirmed (200); another body for the same id is 409 transfer_conflict.
    {
      method: "PUT", path: "/api/social/me/transfers/:request_id", async handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const parsed = socialTransferRequestSchema.safeParse(await r.request.json().catch(() => null));
        if (!parsed.success) return json({ error: { code: "invalid_request", message: "body" } }, 400);
        const { coin_type, amount, recipient, digest } = parsed.data;
        const transfer = { coin_type, amount, recipient };
        const id = r.params.request_id!;
        const body = JSON.stringify(transfer);
        tradeLog.push({ kind: "transfer", symbol: null, at: Date.now() });
        const seen = transfers.get(id);
        if (seen && seen.body !== body) return json({ error: { code: "transfer_conflict" }, transfer: seen.record }, 409);
        const record = digest
          ? { ...(seen?.record ?? {}), status: "confirmed", digest, settled_at_ms: Date.now() }
          : seen?.record ?? { status: "pending", digest: null, settled_at_ms: null };
        const full = checked(socialTransferSchema, { request_id: id, ...transfer, fee: "sponsored", failure: null, created_at_ms: Date.now(), ...seen?.record, ...record });
        transfers.set(id, { body, record: full });
        return json(full, seen ? 200 : 201);
      },
    },
    {
      method: "POST", path: "/api/social/trades/:trade_id/settle", handle(r) {
        if (!sessionOf(r)) return unauthorized();
        const built = trades.get(r.params.trade_id!);
        if (!built) return json({ error: { code: "not_found" } }, 404);
        tradeLog.push({ kind: "settle", symbol: built.symbol, at: Date.now() });
        return json(checked(socialTradeSchema, built.trade));
      },
    },
  ];
}
