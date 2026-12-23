import { normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import {
  promotionOrderRequest,
  PROMOTIONS_PATH,
  PROMOTION_SETTLE_PATH,
  PROMOTION_SPOTS,
  type PromotionRecord,
  type PromotionRefusal,
} from "@blast/core/modules/social/contracts/promotions.ts";

import { promotionsFor, runtimeConfig, type PromotionSettings } from "@blast/server/config/runtime-config.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { socialFeedDatabase } from "@blast/server/modules/social/feed/runtime.ts";
import {
  readSocialJsonWithSchema,
  type SocialRequestContext,
} from "@blast/server/modules/social/route-kit/route.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { promotionsAt, readSalePrice } from "@blast/server/modules/social/sale-prices/prices.ts";
import { sponsorAccountKey } from "@blast/server/modules/sponsor/caller.ts";
import { PostgresSponsorExecutions, type SponsorExecutionRow } from "@blast/server/modules/sponsor/executions.ts";
import { KeyedSponsorRefusal } from "@blast/server/modules/sponsor/reservations.ts";
import { presaleSponsorTransactionLookup, sponsorService } from "@blast/server/modules/sponsor/runtime.ts";

import { promotionEligibility } from "./eligibility.ts";
import { buyerCannotPay, promotionPaymentKind } from "./payment.ts";
import {
  claimPromotionSpot,
  extendPromotionHold,
  lapsedPaymentPending,
  type ChainPayment,
  readBuyerPromotions,
  openingRefusal,
  owedAction,
  readOwnLapsedOrder,
  readPromotion,
  settleVerdict,
  promotionOfferOf,
  readPromotionOffer,
  readPromotionOpening,
  type PromotionOpening,
  releasePromotionHold,
  settlePromotion,
  sweepPromotions,
  type PromotedOrders,
} from "./orders.ts";

/**
 * Buying a promoted coin's day (`contracts/promotions.ts`). Three routes:
 * buy one, settle the payment, and read your own.
 *
 * Nothing here signs or executes, and the browser never reports that it paid.
 * Buying writes the order, builds the payment from it and hands back the bytes
 * the gas pool reserved against that order's id. Settling reads the
 * reservation the server registered and asks the chain; only a checkpointed
 * success turns a hold into a paid day.
 */

function orders(context: SocialRequestContext): <Result>(
  run: (orders: PromotedOrders) => Promise<Result>,
  label: string,
) => Promise<Result> {
  return (run, label) => context.transaction((_social, transaction) => run(transaction.forModule("launchpad-promoted")), { label });
}

/** `opening` adds the time a refused buyer needs: the next free spot, or the end of the coin's paid time. */
function refused(context: SocialRequestContext, reason: PromotionRefusal, opening?: Pick<PromotionOpening, "freeAtMs" | "coinEndsAtMs">): Response {
  const freeAtMs = reason === "no_spot" ? opening?.freeAtMs : null;
  const endsAtMs = reason === "changed" ? opening?.coinEndsAtMs : null;
  return context.json({ status: "refused", reason, ...(freeAtMs && { free_at_ms: freeAtMs }), ...(endsAtMs && { ends_at_ms: endsAtMs }) });
}

/** What `buyer` can buy a day at right now, or null while promotions are closed to them. */
async function sellingTo(buyer: string | null): Promise<PromotionSettings | null> {
  const settings = promotionsFor(buyer);
  if (settings === null) return null;
  const reader = autocommitReader(databaseFor("write"), "launchpad-sale-prices", { label: "social.promotion_price" });
  return promotionsAt(settings, await readSalePrice(reader, "boost"));
}

async function buy(context: SocialRequestContext): Promise<Response> {
  const { caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  await context.consumeAccount("social_transfer");

  const { coin_key: coinKey, ends_at_ms: shownEndMs } = await readSocialJsonWithSchema(context.request, promotionOrderRequest);
  const wallet = await blastWalletOf(caller);
  if (wallet === null) throw new SocialRouteError("invalid_request");
  const buyer = normalizeSuiAddress(wallet);
  const settings = await sellingTo(buyer);
  if (settings === null) return refused(context, "closed");
  const now = new Date();
  const inTransaction = orders(context);

  // A cheap look first, so an obvious refusal never pays for the coin read.
  const opening = await inTransaction(async (promoted) => {
    await sweepPromotions(promoted, now);
    return readPromotionOpening(promoted, { coinKey, buyer, now });
  }, "social.promotion_opening");

  // Everything that answers without selling: a refusal, or a day this buyer has
  // already paid for.
  const answered = await beforeSelling(context, { caller, buyer, coinKey, shownEndMs, settings, opening, now });
  if (answered) return answered;

  // The order exists before the payment is built, so the id the gas pool
  // reserves is the order's own and a second ask returns the first answer. The
  // spot is claimed under the table's lock, so the cap holds under a race.
  const claim = await inTransaction((promoted) => claimPromotionSpot(promoted, {
    coinKey, buyer, amountMist: settings.priceMist, priceVersion: settings.priceVersion,
    hours: settings.hours, spots: settings.spots, shownEndMs, now,
  }), "social.promotion_claim");
  if (claim.status === "refused") return refused(context, claim.reason, claim.opening);
  if (claim.status === "owed") {
    return await owedDay(context, { caller, buyer, coinKey, spots: settings.spots, now }) ?? refused(context, "already_promoted");
  }
  const order = claim.order;
  // Whether this request opened the hold, as the lock itself reports it — not
  // as a look taken before the lock would guess. Two asks from one buyer can
  // both see no hold, and only one makes it; the other must not give up a hold
  // whose bytes the first ask has already handed over.
  const ourHold = claim.created;

  try {
    const sponsor = sponsorService();
    const retained = await sponsor.recoverPromote({ reservationId: order.promotion_id, accountKey: sponsorAccountKey(caller), sender: buyer });
    const sponsorship = retained ?? await sponsor.sponsorPromote({
      caller,
      intent: "promote",
      presaleId: null,
      sender: buyer,
      kindBytes: await promotionPaymentKind(
        // The order's price, not today's: a hold made before a price change still charges what it says.
        { buyer, treasury: settings.treasury, amountMist: BigInt(order.price_mist) },
        socialMainnetClient("social.promotions-fullnode"),
      ),
      ip: context.client.rateKey,
      signal: AbortSignal.any([context.request.signal, AbortSignal.timeout(20_000)]),
      reservationId: order.promotion_id,
    });
    // A first answer whose time ran out cannot be paid any more; its hold lapses seconds later.
    if (sponsorship.expires_at_ms <= Date.now()) return refused(context, "already_promoted");
    // The hold now covers the whole window the payment can execute in. If it is
    // no longer there to extend, another ask of this buyer's released it while
    // these bytes were being built, and handing them over would ask them to pay
    // for a spot their order does not hold. They are told the spots are gone,
    // which is true of this order, and nothing they signed can be charged.
    const held = await inTransaction((promoted) => extendPromotionHold(
      promoted, order.promotion_id, new Date(sponsorship.expires_at_ms + PROMOTION_SETTLE_GRACE_MS), new Date(),
    ), "social.promotion_extend");
    if (!held) return refused(context, "no_spot");
    // The order's own terms, never the current price list: a recovered hold
    // hands back the bytes built at the first ask, and those charge the amount
    // stored on the order. Reporting today's price would show a buyer a number
    // their own signature does not match.
    return context.json({
      status: "ready",
      promotion_id: order.promotion_id,
      price_mist: order.price_mist,
      price_version: order.price_version,
      hours: order.hours,
      sponsorship,
    });
  } catch (error) {
    // Only a hold this request opened, whose payment nobody has built, goes back
    // on sale. A hold the buyer already holds keeps its own window, so a
    // transient failure here cannot strand their payment.
    if (ourHold) await inTransaction((promoted) => releasePromotionHold(promoted, order.promotion_id, new Date()), "social.promotion_release");
    // Too little SUI is the ordinary way this fails, and it is the buyer's to
    // fix: tell them so instead of answering as if Blast were broken.
    if (buyerCannotPay(error)) return refused(context, "cannot_pay");
    throw refusePayment(error);
  }
}

/**
 * Why this buyer cannot have a spot, before the coin is read or anything is
 * written: the cap, the coin, the buyer's own holds. Null means go on. The
 * claim under the lock checks the same things again, because between this
 * look and that write another buyer may have taken the last spot.
 */
async function wouldRefuse(
  opening: PromotionOpening,
  settings: PromotionSettings,
  coinKey: string,
  shownEndMs: number | null,
  now: Date,
): Promise<PromotionRefusal | null> {
  return openingRefusal(opening, settings.spots, shownEndMs, now) ?? promotionEligibility(socialFeedDatabase(), coinKey, now.getTime());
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

async function settle(context: SocialRequestContext): Promise<Response> {
  const { caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  const id = routeSegments(PROMOTION_SETTLE_PATH, new URL(context.request.url).pathname)?.promotion_id;
  if (id === undefined || !z.uuidv4().safeParse(id).success) throw new SocialRouteError("invalid_request");
  const wallet = await blastWalletOf(caller);
  if (wallet === null) throw new SocialRouteError("invalid_request");
  const buyer = normalizeSuiAddress(wallet);
  const inTransaction = orders(context);

  const order = await inTransaction((promoted) => readPromotion(promoted, id), "social.promotion_read");
  const store = new PostgresSponsorExecutions(databaseFor("write"));
  const reservation = order && (order.state === "held" || order.state === "expired")
    ? await store.find(id, sponsorAccountKey(caller))
    : null;

  const verdict = settleVerdict(order, buyer, reservation);
  // `not_mine` covers both an order that is not this buyer's and one with no
  // promote reservation of ours, so neither tells a caller the other exists.
  if (verdict === "not_mine" || order === null) throw new SocialRouteError("not_found");
  if (verdict === "done") return context.json(record(order));

  const now = new Date();
  const owed = reservation !== null &&
    (verdict === "pay_out" || (verdict === "ask_chain" && await chainPayment(context, store, reservation, now) === "paid"));
  if (owed) {
    // The day's length comes from the order, so only the number of spots is
    // read from configuration here. A deployment with promotions switched off
    // still owes the days it sold, so the product's own count stands in.
    const spots = runtimeConfig().promotions?.spots ?? PROMOTION_SPOTS.length;
    const settled = await inTransaction((promoted) => settlePromotion(promoted, {
      id, digest: reservation.digest, spots, now,
    }), "social.promotion_settle");
    if (settled.status === "paid") return context.json(settled.order);
  }
  const latest = await inTransaction((promoted) => readPromotion(promoted, id), "social.promotion_reread");
  return context.json(latest ? record(latest) : record(order));
}

/**
 * The answer when this request should not sell anything: the refusals a coin or
 * a full board earns, and the day this buyer has already paid for. Null when
 * the sale may go ahead.
 *
 * A buyer holding this coin already skips both: their hold is the answer, and
 * `claimPromotionSpot` hands it straight back.
 */
async function beforeSelling(
  context: SocialRequestContext,
  request: Readonly<{
    caller: NonNullable<SocialRequestContext["caller"]>;
    buyer: string;
    coinKey: string;
    shownEndMs: number | null;
    settings: PromotionSettings;
    opening: PromotionOpening;
    now: Date;
  }>,
): Promise<Response | null> {
  const { caller, buyer, coinKey, shownEndMs, settings, opening, now } = request;
  if (opening.ownHold !== null) return null;
  const early = await wouldRefuse(opening, settings, coinKey, shownEndMs, now);
  if (early) return refused(context, early, opening);
  return owedDay(context, { caller, buyer, coinKey, spots: settings.spots, now });
}

/**
 * The answer for a buyer who already paid for this coin and never got the day,
 * or null when there is no such order and the sale may go ahead.
 *
 * Their hold lapsed, so nothing on screen says the spot is theirs, and tapping
 * Promote again would open a second order and ask for the price a second time.
 * What happens instead is what the settle route would do: the payment is
 * confirmed from the reservation, or from the chain while it is still in
 * flight, and the day is revived on the order that paid for it.
 *
 * A payment still in flight returns the order untouched rather than selling a
 * new one. The buyer sees the order they have, and settling it is what they do
 * next -- signing again while the first payment may yet land is the one thing
 * that must not happen here.
 */
async function owedDay(
  context: SocialRequestContext,
  request: Readonly<{ caller: NonNullable<SocialRequestContext["caller"]>; buyer: string; coinKey: string; spots: number; now: Date }>,
): Promise<Response | null> {
  const { caller, buyer, coinKey, spots, now } = request;
  const inTransaction = orders(context);
  const lapsed = await inTransaction(
    (promoted) => readOwnLapsedOrder(promoted, { coinKey, buyer }),
    "social.promotion_own_lapsed",
  );
  if (lapsed === null) return null;
  const store = new PostgresSponsorExecutions(databaseFor("write"));
  const reservation = await store.find(lapsed.promotion_id, sponsorAccountKey(caller));
  const verdict = settleVerdict(lapsed, buyer, reservation);
  const action = owedAction(verdict);
  // No payment will ever land on it: the sale goes ahead as a fresh order.
  if (action === "sell") return null;
  if (action === "show") return context.json(record(lapsed));
  if (reservation === null) return null;
  const payment = verdict === "pay_out" ? "paid" : await chainPayment(context, store, reservation, now);
  if (lapsedPaymentPending(payment, now.getTime() - lapsed.createdAtMs)) return context.json(record(lapsed));
  // It never reached Sui, or failed there: nothing was paid.
  if (payment !== "paid") return null;
  const settled = await inTransaction(
    (promoted) => settlePromotion(promoted, { id: lapsed.promotion_id, digest: reservation.digest, spots, now }),
    "social.promotion_settle_owed",
  );
  if (settled.status === "paid") return context.json(settled.order);
  // Paid, and the board filled while they were away. Their money is on the
  // operator list as owed, and they are told the spots are gone rather than
  // sold a second day for the same coin.
  return refused(context, "no_spot");
}

/**
 * Whether the chain has this payment, settled and successful. The reservation
 * names the digest the server itself registered, so nothing the browser sends
 * decides this; a fullnode that cannot answer leaves the order held, and the
 * buyer asks again.
 *
 * Only for a payment still in flight: a reservation the gas pool has already
 * settled is answered from its own row by `settleVerdict`, with no fullnode
 * call at all.
 */
async function chainPayment(
  context: SocialRequestContext,
  store: PostgresSponsorExecutions,
  reservation: SponsorExecutionRow,
  now: Date,
): Promise<ChainPayment> {
  const signal = AbortSignal.any([context.request.signal, AbortSignal.timeout(4_000)]);
  const effects = await presaleSponsorTransactionLookup().effects(reservation.digest, { signal }).catch(() => "unknown" as const);
  if (effects === "unknown") return "unknown";
  if (effects?.digest !== reservation.digest) return "unpaid";
  await store.settle(reservation.id, { status: effects.status, gasUsed: effects.gasUsed }, now);
  return effects.status === "success" ? "paid" : "unpaid";
}

/**
 * A day already paid for runs even if promotions were switched off while the
 * buyer was signing: the money arrived, so the day is owed.
 */
/**
 * How long past its payment's own window a hold waits to be settled. Short on
 * purpose: a payment that lands in the last second is still safe, because an
 * expired order settles too once the chain confirms it, and a coin nobody paid
 * for goes back on sale instead of sitting dead while bytes nobody will sign
 * run out.
 */
const PROMOTION_SETTLE_GRACE_MS = 15_000;

const record = (order: PromotionRecord & Readonly<{ buyer?: string }>): PromotionRecord => ({
  promotion_id: order.promotion_id,
  coin_key: order.coin_key,
  state: order.state,
  price_mist: order.price_mist,
  price_version: order.price_version,
  hours: order.hours,
  digest: order.digest,
  started_at_ms: order.started_at_ms,
  ends_at_ms: order.ends_at_ms,
  pulled_reason: order.pulled_reason,
});

/**
 * The caller's own promotions, and what a spot costs today. The offer is null
 * while promotions are closed, which is how the Promote control knows not to
 * offer one.
 */
async function mine(context: SocialRequestContext): Promise<Response> {
  const { caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  const reader = autocommitReader(databaseFor("write"), "launchpad-promoted", { label: "social.promotion_mine" });
  const wallet = await blastWalletOf(caller);
  const buyer = wallet === null ? null : normalizeSuiAddress(wallet);
  const settings = await sellingTo(buyer);
  const [promotions, offer] = await Promise.all([
    buyer === null ? [] : readBuyerPromotions(reader, buyer),
    settings && readPromotionOffer(reader, new Date()).then((spots) => promotionOfferOf(settings, spots)),
  ]);
  return context.json({ promotions, offer });
}

export function promotionRoutes() {
  return processSingleton("social.promotion-routes", () => {
    const kit = sharedSocialRouteKit();
    return {
      buy: kit.route({ name: `POST ${PROMOTIONS_PATH}`, auth: "account", account: "required", bucket: "social_promotion_ip", cache: "private" }, buy),
      settle: kit.route({ name: `POST ${PROMOTION_SETTLE_PATH}`, auth: "account", account: "required", bucket: "social_promotion_settle_ip", cache: "private" }, settle),
      mine: kit.route({ name: `GET ${PROMOTIONS_PATH}`, auth: "account", account: "required", bucket: "social_read", cache: "private" }, mine),
    };
  });
}
