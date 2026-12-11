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
  type PromotionOffer,
  type PromotionRecord,
  type PromotionRefusal,
} from "@blast/core/modules/social/contracts/promotions.ts";

import { runtimeConfig, type PromotionSettings } from "@blast/server/config/runtime-config.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { socialFeedDatabase } from "@blast/server/modules/social/feed/runtime.ts";
import {
  readSocialJsonWithSchema,
  type SocialRequestContext,
} from "@blast/server/modules/social/route-kit/route.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { sponsorAccountKey } from "@blast/server/modules/sponsor/caller.ts";
import { PostgresSponsorExecutions, type SponsorExecutionRow } from "@blast/server/modules/sponsor/executions.ts";
import { KeyedSponsorRefusal } from "@blast/server/modules/sponsor/reservations.ts";
import { presaleSponsorTransactionLookup, sponsorService } from "@blast/server/modules/sponsor/runtime.ts";

import { promotionEligibility } from "./eligibility.ts";
import { promotionPaymentKind } from "./payment.ts";
import {
  claimPromotionSpot,
  extendPromotionHold,
  holdsAvailable,
  readBuyerPromotions,
  readPromotion,
  recordedPayment,
  readPromotionOffer,
  readPromotionOpening,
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

function openSettings(): PromotionSettings {
  const settings = runtimeConfig().promotions;
  if (settings === null || settings.spots === 0) throw new PromotionsClosed();
  return settings;
}

class PromotionsClosed extends Error {}

const refused = (context: SocialRequestContext, reason: PromotionRefusal, freeAtMs?: number | null) =>
  context.json({ status: "refused", reason, ...(freeAtMs == null ? {} : { free_at_ms: freeAtMs }) });

async function buy(context: SocialRequestContext): Promise<Response> {
  const { caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  await context.consumeAccount("social_transfer");

  let settings: PromotionSettings;
  try {
    settings = openSettings();
  } catch (error) {
    if (!(error instanceof PromotionsClosed)) throw error;
    return refused(context, "closed");
  }

  const { coin_key: coinKey } = await readSocialJsonWithSchema(context.request, promotionOrderRequest);
  const wallet = await blastWalletOf(caller);
  if (wallet === null) throw new SocialRouteError("invalid_request");
  const buyer = normalizeSuiAddress(wallet);
  const now = new Date();
  const inTransaction = orders(context);

  // A cheap look first, so an obvious refusal never pays for the coin read.
  const opening = await inTransaction(async (promoted) => {
    await sweepPromotions(promoted, now);
    return readPromotionOpening(promoted, { coinKey, buyer, now });
  }, "social.promotion_opening");

  if (opening.ownHold === null) {
    if (opening.coinTaken) return refused(context, "already_promoted");
    if (opening.taken >= settings.spots || !holdsAvailable(opening)) return refused(context, "no_spot", opening.freeAtMs);
    const ineligible = await promotionEligibility(socialFeedDatabase(), coinKey, now.getTime());
    if (ineligible) return refused(context, ineligible);
  }

  // The order exists before the payment is built, so the id the gas pool
  // reserves is the order's own and a second ask returns the first answer. The
  // spot is claimed under the table's lock, so the cap holds under a race.
  const claim = await inTransaction((promoted) => claimPromotionSpot(promoted, {
    coinKey, buyer, amountMist: settings.priceMist, priceVersion: settings.priceVersion, spots: settings.spots, now,
  }), "social.promotion_claim");
  if (claim.status === "refused") return refused(context, claim.reason, claim.freeAtMs);
  const order = claim.order;

  try {
    const sponsor = sponsorService();
    const retained = await sponsor.recoverPromote({ reservationId: order.promotion_id, accountKey: sponsorAccountKey(caller), sender: buyer });
    const sponsorship = retained ?? await sponsor.sponsorPromote({
      caller,
      intent: "promote",
      presaleId: null,
      sender: buyer,
      kindBytes: await promotionPaymentKind(
        { buyer, treasury: settings.treasury, amountMist: settings.priceMist },
        socialMainnetClient("social.promotions-fullnode"),
      ),
      ip: context.client.rateKey,
      signal: AbortSignal.any([context.request.signal, AbortSignal.timeout(20_000)]),
      reservationId: order.promotion_id,
    });
    // The hold now covers the whole window the payment can execute in.
    await inTransaction((promoted) => extendPromotionHold(
      promoted, order.promotion_id, new Date(sponsorship.expires_at_ms + PROMOTION_SETTLE_GRACE_MS), new Date(),
    ), "social.promotion_extend");
    return context.json({
      status: "ready",
      promotion_id: order.promotion_id,
      price_mist: settings.priceMist.toString(),
      price_version: settings.priceVersion,
      hours: settings.hours,
      sponsorship,
    });
  } catch (error) {
    // Nobody can pay for this order now, so the coin goes back on sale at once.
    await inTransaction((promoted) => releasePromotionHold(promoted, order.promotion_id, new Date()), "social.promotion_release");
    throw refusePayment(error);
  }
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
  if (!order || order.buyer !== buyer) throw new SocialRouteError("not_found");
  if (order.state !== "held") return context.json(record(order));

  const store = new PostgresSponsorExecutions(databaseFor("write"));
  const reservation = await store.find(id, sponsorAccountKey(caller));
  if (!reservation || reservation.intent !== "promote") throw new SocialRouteError("not_found");

  const now = new Date();
  if (await paymentConfirmed(context, store, reservation, now)) {
    const settings = runtimeConfig().promotions;
    const paid = await inTransaction((promoted) => settlePromotion(promoted, {
      id, digest: reservation.digest, hours: settings?.hours ?? PROMOTION_FALLBACK_HOURS, now,
    }), "social.promotion_settle");
    if (paid) return context.json(paid);
  }
  const latest = await inTransaction((promoted) => readPromotion(promoted, id), "social.promotion_reread");
  return context.json(latest ? record(latest) : record(order));
}

/**
 * Whether the chain has this payment, settled and successful. The reservation
 * names the digest the server itself registered, so nothing the browser sends
 * decides this; a fullnode that cannot answer leaves the order held, and the
 * buyer asks again.
 *
 * A reservation the gas pool's own execute route already settled is the normal
 * case, not an edge one, and so is one settled by an earlier call of ours whose
 * day could not be written afterwards. Both carry the outcome, so they are
 * answered from the row without asking a fullnode again. Without that, a buyer
 * whose payment succeeded would hold an order that can never become a day.
 */
async function paymentConfirmed(
  context: SocialRequestContext,
  store: PostgresSponsorExecutions,
  reservation: SponsorExecutionRow,
  now: Date,
): Promise<boolean> {
  const recorded = recordedPayment(reservation);
  if (recorded !== "unknown") return recorded === "paid";
  const signal = AbortSignal.any([context.request.signal, AbortSignal.timeout(4_000)]);
  const effects = await presaleSponsorTransactionLookup().effects(reservation.digest, { signal }).catch(() => null);
  if (effects?.digest !== reservation.digest) return false;
  await store.settle(reservation.id, { status: effects.status, gasUsed: effects.gasUsed }, now);
  return effects.status === "success";
}

/**
 * A day already paid for runs even if promotions were switched off while the
 * buyer was signing: the money arrived, so the day is owed.
 */
const PROMOTION_FALLBACK_HOURS = 24;

/**
 * How long after its payment can no longer execute a hold still waits to be
 * settled, so a payment that landed in the last second of its window is never
 * swept away before the browser reports back.
 */
const PROMOTION_SETTLE_GRACE_MS = 300_000;

const record = (order: PromotionRecord & Readonly<{ buyer?: string }>): PromotionRecord => ({
  promotion_id: order.promotion_id,
  coin_key: order.coin_key,
  state: order.state,
  price_mist: order.price_mist,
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
  const settings = runtimeConfig().promotions;
  const offer = async (): Promise<PromotionOffer | null> => {
    if (settings === null || settings.spots === 0) return null;
    const { taken, freeAtMs } = await readPromotionOffer(reader, new Date());
    return {
      price_mist: settings.priceMist.toString(),
      price_version: settings.priceVersion,
      hours: settings.hours,
      spots: settings.spots,
      taken: Math.min(taken, settings.spots),
      free_at_ms: taken >= settings.spots ? freeAtMs : null,
    };
  };
  const wallet = await blastWalletOf(caller);
  const [promotions, offered] = await Promise.all([
    wallet === null ? [] : readBuyerPromotions(reader, normalizeSuiAddress(wallet)),
    offer(),
  ]);
  return context.json({ promotions, offer: offered });
}

export function promotionRoutes() {
  return processSingleton("social.promotion-routes", () => {
    const kit = sharedSocialRouteKit();
    return {
      buy: kit.route({ name: `POST ${PROMOTIONS_PATH}`, auth: "account", account: "required", bucket: "social_promotion_ip", cache: "private" }, buy),
      settle: kit.route({ name: `POST ${PROMOTION_SETTLE_PATH}`, auth: "account", account: "required", bucket: "social_promotion_ip", cache: "private" }, settle),
      mine: kit.route({ name: `GET ${PROMOTIONS_PATH}`, auth: "account", account: "required", bucket: "social_read", cache: "private" }, mine),
    };
  });
}
