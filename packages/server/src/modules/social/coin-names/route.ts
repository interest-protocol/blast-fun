import { normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import {
  coinNameIssue,
  coinNameOrderRequest,
  COIN_NAMES_PATH,
  COIN_NAME_SETTLE_PATH,
  type CoinNameRecord,
  type CoinNameRefusal,
  type CoinNameSettleResponse,
} from "@blast/core/modules/social/contracts/coin-names.ts";

import { runtimeConfig, type CoinNameSettings } from "@blast/server/config/runtime-config.ts";
import { coinNamesAt, readSalePrice } from "@blast/server/modules/social/sale-prices/prices.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { lapsedPaymentPending, type ChainPayment } from "@blast/server/modules/social/promotions/orders.ts";
import { buyerCannotPay, promotionPaymentKind } from "@blast/server/modules/social/promotions/payment.ts";
import { readSocialJsonWithSchema, type SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { sponsorAccountKey } from "@blast/server/modules/sponsor/caller.ts";
import { PostgresSponsorExecutions, type SponsorExecutionRow } from "@blast/server/modules/sponsor/executions.ts";
import { KeyedSponsorRefusal } from "@blast/server/modules/sponsor/reservations.ts";
import { presaleSponsorTransactionLookup, sponsorService } from "@blast/server/modules/sponsor/runtime.ts";

import { coinNameCoin } from "./coin.ts";
import {
  claimCoinName,
  coinNameVerdict,
  extendCoinNameHold,
  type CoinNameVerdict,
  readBuyerCoinNames,
  readCoinNameOrder,
  readOwnLapsedCoinNames,
  releaseCoinNameHold,
  settleCoinName,
  type CoinNameOrders,
} from "./orders.ts";

/**
 * Buying a coin's name (`contracts/coin-names.ts`). Three routes: buy one,
 * settle the payment, and read your own. The money path is a promoted coin's
 * (`promotions/route.ts`) with USDC instead of SUI: the server writes the
 * order, builds the payment from it, and only a payment the chain confirms
 * turns the hold into a name. The browser never reports that it paid.
 */

function orders(context: SocialRequestContext): <Result>(run: (orders: CoinNameOrders) => Promise<Result>, label: string) => Promise<Result> {
  return (run, label) => context.transaction((_social, transaction) => run(transaction.forModule("launchpad-coin-names")), { label });
}

/** The price list we are selling at, or null while names are closed. Nothing is sold before the coin page can show a name. */
async function sellingNow(): Promise<CoinNameSettings | null> {
  const { coinNames, coinNamesRead } = runtimeConfig();
  if (!coinNamesRead || coinNames === null) return null;
  const reader = autocommitReader(databaseFor("write"), "launchpad-sale-prices", { label: "social.coin_name_price" });
  return coinNamesAt(coinNames, await readSalePrice(reader, "coin_name"));
}

const refused = (context: SocialRequestContext, reason: CoinNameRefusal) => context.json({ status: "refused", reason });

/** How long past its payment's own window a hold waits to be settled (`promotions/route.ts`). */
const SETTLE_GRACE_MS = 15_000;

async function buy(context: SocialRequestContext): Promise<Response> {
  const { caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  await context.consumeAccount("social_transfer");

  const settings = await sellingNow();
  if (settings === null) return refused(context, "closed");

  const { coin_key: requestedKey, name } = await readSocialJsonWithSchema(context.request, coinNameOrderRequest);
  const wallet = await blastWalletOf(caller);
  if (wallet === null) throw new SocialRouteError("invalid_request");
  const buyer = normalizeSuiAddress(wallet);
  const now = new Date();

  const coin = await coinNameCoin(requestedKey, now.getTime());
  if (coin === null) return refused(context, "unknown_coin");
  const { key: coinKey, symbol: ticker } = coin;
  const issue = coinNameIssue(name, ticker);
  if (issue) return refused(context, issue);

  const owed = await owedName(context, { caller, buyer, now });
  if (owed) return owed;

  const inTransaction = orders(context);
  const claim = await inTransaction((named) => claimCoinName(named, {
    name, coinKey, buyer, amountUnits: settings.priceUnits, priceVersion: settings.priceVersion, days: settings.days, now,
  }), "social.coin_name_claim");
  if (claim.status === "refused") return refused(context, claim.reason);
  if (claim.status === "paid") return context.json(record(claim.order));
  const order = claim.order;

  try {
    const sponsorship = await orderPayment(context, { caller, buyer, order, treasury: settings.treasury });
    // A first answer whose time ran out cannot be paid any more; its hold lapses seconds later.
    if (sponsorship.expires_at_ms <= Date.now()) return refused(context, "payment_pending");
    const held = await inTransaction((named) => extendCoinNameHold(
      named, order.order_id, new Date(sponsorship.expires_at_ms + SETTLE_GRACE_MS), new Date(),
    ), "social.coin_name_extend");
    if (!held) return refused(context, "name_taken");
    return context.json({
      status: "ready",
      order_id: order.order_id,
      name: order.name,
      price_units: order.price_units,
      price_version: order.price_version,
      days: order.days,
      sponsorship,
    });
  } catch (error) {
    if (claim.created) await inTransaction((named) => releaseCoinNameHold(named, order.order_id, new Date()), "social.coin_name_release");
    if (buyerCannotPay(error)) return refused(context, "cannot_pay");
    throw refusePayment(error);
  }
}

/** The order's sponsored USDC payment: the bytes its first ask got, or new ones. */
async function orderPayment(
  context: SocialRequestContext,
  { caller, buyer, order, treasury }: Readonly<{ caller: NonNullable<SocialRequestContext["caller"]>; buyer: string; order: CoinNameRecord; treasury: string }>,
) {
  const sponsor = sponsorService();
  const reservationId = order.order_id;
  const retained = await sponsor.recoverCoinName({ reservationId, accountKey: sponsorAccountKey(caller), sender: buyer });
  return retained ?? sponsor.sponsorCoinName({
    caller,
    intent: "coin_name",
    presaleId: null,
    sender: buyer,
    kindBytes: await promotionPaymentKind(
      { buyer, treasury, amountMist: BigInt(order.price_units), coinType: USDC_COIN_TYPE },
      socialMainnetClient("social.coin-names-fullnode"),
    ),
    ip: context.client.rateKey,
    signal: AbortSignal.any([context.request.signal, AbortSignal.timeout(20_000)]),
    reservationId,
  });
}

/** The gas pool's refusals, in the words the buying route answers with. */
function refusePayment(error: unknown): unknown {
  if (error instanceof PresaleRouteError) {
    if (error.code === "rate_limited" || error.code === "budget_exceeded") {
      return new SocialRouteError("rate_limited", { retryAfterSeconds: error.retryAfterSeconds ?? undefined });
    }
    return new SocialRouteError("service_unavailable");
  }
  if (error instanceof KeyedSponsorRefusal) return new SocialRouteError("service_unavailable");
  return error;
}

/**
 * Before charging again: this buyer's lapsed orders, any name and any coin. A
 * payment that landed after its hold ran out becomes the name it paid for when
 * that name is still free; a payment still confirming stops a second
 * charge until it settles. A paid order whose name was taken since does not
 * block a new purchase, but the buyer was told so when it settled, and the
 * order is on the operator list for a refund. Null when the sale may go ahead.
 */
async function owedName(
  context: SocialRequestContext,
  request: Readonly<{ caller: NonNullable<SocialRequestContext["caller"]>; buyer: string; now: Date }>,
): Promise<Response | null> {
  const { caller, buyer, now } = request;
  const reader = autocommitReader(databaseFor("write"), "launchpad-coin-names", { label: "social.coin_name_own_lapsed" });
  const lapsed = await readOwnLapsedCoinNames(reader, { buyer, now });
  if (lapsed.length === 0) return null;
  const store = new PostgresSponsorExecutions(databaseFor("write"));
  for (const order of lapsed) {
    const reservation = await store.find(order.order_id, sponsorAccountKey(caller));
    const verdict = coinNameVerdict(order, buyer, reservation);
    if (reservation === null || (verdict !== "pay_out" && verdict !== "ask_chain")) continue;
    const payment = verdict === "pay_out" ? "paid" : await chainPayment(context, store, reservation);
    if (lapsedPaymentPending(payment, now.getTime() - order.createdAtMs)) return refused(context, "payment_pending");
    if (payment !== "paid") continue;
    const settled = await orders(context)((named) => settleCoinName(named, { id: order.order_id, digest: reservation.digest, now }), "social.coin_name_settle_owed");
    if (settled.status === "paid") return context.json(record(settled.order));
  }
  return null;
}

async function settle(context: SocialRequestContext): Promise<Response> {
  const { caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  const id = routeSegments(COIN_NAME_SETTLE_PATH, new URL(context.request.url).pathname)?.order_id;
  if (id === undefined || !z.uuidv4().safeParse(id).success) throw new SocialRouteError("invalid_request");
  const wallet = await blastWalletOf(caller);
  if (wallet === null) throw new SocialRouteError("invalid_request");
  const buyer = normalizeSuiAddress(wallet);
  const inTransaction = orders(context);

  const order = await inTransaction((named) => readCoinNameOrder(named, id), "social.coin_name_read");
  const store = new PostgresSponsorExecutions(databaseFor("write"));
  const reservation = order && (order.state === "held" || order.state === "expired")
    ? await store.find(id, sponsorAccountKey(caller))
    : null;
  const verdict = coinNameVerdict(order, buyer, reservation);
  if (verdict === "not_mine" || order === null) throw new SocialRouteError("not_found");
  if (verdict === "done") return context.json(record(order));

  const answer = await settlePayment(context, { id, order, verdict, reservation, store });
  if (answer) return context.json(answer);
  const latest = await inTransaction((named) => readCoinNameOrder(named, id), "social.coin_name_reread");
  return context.json(record(latest ?? order));
}

/**
 * The settle answer when the payment decides it: the name it bought, a refund
 * owed because the money came after someone else took the name, or still
 * confirming. Null when the order as it stands is the answer.
 */
async function settlePayment(context: SocialRequestContext, request: Readonly<{
  id: string;
  order: CoinNameRecord;
  verdict: CoinNameVerdict;
  reservation: SponsorExecutionRow | null;
  store: PostgresSponsorExecutions;
}>): Promise<CoinNameSettleResponse | null> {
  const { id, order, verdict, reservation, store } = request;
  const paid = reservation !== null &&
    (verdict === "pay_out" || (verdict === "ask_chain" && await chainPayment(context, store, reservation) === "paid"));
  if (!paid) return verdict === "ask_chain" && order.state === "expired" ? { status: "refused", reason: "payment_pending" } : null;
  const settled = await orders(context)((named) => settleCoinName(named, { id, digest: reservation.digest, now: new Date() }), "social.coin_name_settle");
  if (settled.status === "paid") return record(settled.order);
  return settled.status === "taken" ? { status: "refused", reason: "paid_name_taken" } : null;
}

/** Whether the chain has this payment, settled and successful, by the digest the server itself registered. */
async function chainPayment(context: SocialRequestContext, store: PostgresSponsorExecutions, reservation: SponsorExecutionRow): Promise<ChainPayment> {
  const signal = AbortSignal.any([context.request.signal, AbortSignal.timeout(4_000)]);
  const effects = await presaleSponsorTransactionLookup().effects(reservation.digest, { signal }).catch(() => "unknown" as const);
  if (effects === "unknown") return "unknown";
  if (effects?.digest !== reservation.digest) return "unpaid";
  await store.settle(reservation.id, { status: effects.status, gasUsed: effects.gasUsed }, new Date());
  return effects.status === "success" ? "paid" : "unpaid";
}

const record = (order: CoinNameRecord): CoinNameRecord => ({
  order_id: order.order_id,
  coin_key: order.coin_key,
  name: order.name,
  state: order.state,
  price_units: order.price_units,
  price_version: order.price_version,
  days: order.days,
  digest: order.digest,
  started_at_ms: order.started_at_ms,
  ends_at_ms: order.ends_at_ms,
  revoked_reason: order.revoked_reason,
});

/** The caller's own names and what a name costs today; the offer is null while names are closed. */
async function mine(context: SocialRequestContext): Promise<Response> {
  const { caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  const settings = await sellingNow();
  const offer = settings === null ? null : {
    price_units: settings.priceUnits.toString(),
    price_version: settings.priceVersion,
    days: settings.days,
  };
  if (!runtimeConfig().coinNamesRead) return context.json({ names: [], offer });
  const wallet = await blastWalletOf(caller);
  const reader = autocommitReader(databaseFor("write"), "launchpad-coin-names", { label: "social.coin_name_mine" });
  const names = wallet === null ? [] : await readBuyerCoinNames(reader, normalizeSuiAddress(wallet));
  return context.json({ names, offer });
}

export function coinNameRoutes() {
  return processSingleton("social.coin-name-routes", () => {
    const kit = sharedSocialRouteKit();
    return {
      buy: kit.route({ name: `POST ${COIN_NAMES_PATH}`, auth: "account", account: "required", bucket: "social_coin_name_ip", cache: "private" }, buy),
      settle: kit.route({ name: `POST ${COIN_NAME_SETTLE_PATH}`, auth: "account", account: "required", bucket: "social_coin_name_settle_ip", cache: "private" }, settle),
      mine: kit.route({ name: `GET ${COIN_NAMES_PATH}`, auth: "account", account: "required", bucket: "social_read", cache: "private" }, mine),
    };
  });
}
