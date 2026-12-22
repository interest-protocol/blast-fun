"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useState, type ComponentProps } from "react";

import { PROMOTION_RENEW_MS, promotionRenewable, type PromotionOffer, type PromotionRead, type PromotionRecord, type promotionsList } from "@blast/core/modules/social/contracts/promotions.ts";
import type { BoostForm } from "#web/components/blast-ui/blocks/coin/BoostForm.tsx";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useOpenSignIn, useSocialViewer } from "../SignInGate.tsx";
import { useServerPayer } from "../use-server-payer.ts";
import { buyPromotion, confirmPromotion, promotionPlaces, promotionPrice, promotionTime, readMyPromotions, readPromotion, settlePromotion, type PromotionOutcome } from "./promotion-flow.ts";

const HOUR_MS = 3_600_000;
const PROMOTION_STALE_MS = 60_000;
/** This answer is about the trader, not the coin, so every coin page shares one read. */
const MINE_STALE_MS = 5 * 60_000;

type MyPromotions = ReturnType<typeof promotionsList.parse>;

/** The trader's own orders, and the offer a test buyer gets before the sale is open to everyone. Nothing, cached or not, unless `wanted`. */
function useMyPromotions(wanted: boolean) {
  const { callsign, getAccessToken, sessionIdentity, sessionPending, signedIn, signingOut } = useSocialViewer();
  const enabled = signedIn && !sessionPending && !signingOut && !!callsign && !!getAccessToken;
  const queryKey = queryKeys.me.promotions(callsign, sessionIdentity);
  const read = useQuery({
    queryKey,
    queryFn: enabled && wanted ? async ({ signal }) => unwrapApiResult(await readMyPromotions({ getAccessToken, signal })) : skipToken,
    staleTime: MINE_STALE_MS,
    retry: false,
  }, useAppQueryClient());
  return { queryKey, data: enabled && wanted ? read.data : undefined, updatedAt: read.dataUpdatedAt, loading: enabled && wanted && read.isLoading };
}

/** A paid day among the trader's own orders, before their next read has it. */
const withPaid = (paid: PromotionRecord) => (shown: MyPromotions | undefined) => shown && {
  ...shown, promotions: [paid, ...shown.promotions.filter((item) => item.promotion_id !== paid.promotion_id)],
};

/**
 * A tab closed between paying and confirming left an order open, and asking the
 * server is all that starts its day. The card asks once, so it works while
 * every spot is taken or sales are closed.
 */
export function usePromotionRecovery(coinKey: string | null) {
  const queries = useAppQueryClient();
  const { getAccessToken } = useSocialViewer();
  const { queryKey, data } = useMyPromotions(coinKey !== null);
  const latest = data?.promotions.find(({ coin_key }) => coin_key === coinKey);
  const open = latest?.state === "held" || latest?.state === "expired" ? latest.promotion_id : null;
  useQuery({
    queryKey: [...queryKey, "settle", open],
    queryFn: open !== null && getAccessToken ? async ({ signal }) => {
      const settled = unwrapApiResult(await settlePromotion({ getAccessToken, signal }, open));
      if (settled.state === "paid") queries.setQueryData<MyPromotions>(queryKey, withPaid(settled));
      return settled.state;
    } : skipToken,
    staleTime: Infinity,
    retry: false,
  }, queries);
}

/**
 * A coin's boost: whether it runs and until when, and whether a day can be
 * bought now. One public, edge-shared read per coin page; null reads nothing.
 */
export function usePromotion(coinKey: string | null) {
  const read = useQuery({
    queryKey: ["coin-promotion", coinKey],
    queryFn: coinKey === null ? skipToken : async ({ signal }) => unwrapApiResult(await readPromotion(coinKey, signal)),
    staleTime: PROMOTION_STALE_MS,
  }, useAppQueryClient());
  const mine = useMyPromotions(coinKey !== null);
  const offer = read.data?.offer ?? mine.data?.offer ?? null;
  // The public read is shared for up to a minute, so a day this trader just paid for comes from their own orders.
  const paid = (mine.data?.promotions ?? []).filter(({ coin_key, state }) => coin_key === coinKey && state === "paid");
  const endsAt = Math.max(read.data?.ends_at_ms ?? 0, ...paid.map(({ ends_at_ms }) => ends_at_ms ?? 0));
  const turns = [offer?.free_at_ms ?? 0, endsAt - PROMOTION_RENEW_MS, endsAt].sort((a, b) => a - b);
  const now = useBoundaryClock((clock) => turns.find((at) => at > clock), Math.max(read.dataUpdatedAt, mine.updatedAt));

  const pending = coinKey !== null && (read.isPending || (!read.data?.offer && mine.loading));
  return { pending, offer, now, ...saleNow(offer, endsAt, now) };
}

/** Until when the coin is boosted, and whether a day is on sale at `now` or when the next one is. */
function saleNow(offer: PromotionOffer | null, endsAt: number, now: number) {
  const until = endsAt > now ? endsAt : null;
  if (offer === null || offer.spots === 0) return { until, onSale: false, opensAt: null };
  if (until !== null) {
    const onSale = promotionRenewable(until, now);
    return { until, onSale, opensAt: onSale ? null : until - PROMOTION_RENEW_MS };
  }
  const opensAt = offer.free_at_ms && offer.free_at_ms > now ? offer.free_at_ms : null;
  return { until, onSale: opensAt === null, opensAt };
}

/** `until`: the coin's end the buyer saw when they pressed Pay, kept on screen while that payment has no answer. */
type Phase = Readonly<{ until: number | null } & ({ busy: true; step: string } | { busy: false; outcome: PromotionOutcome | null })>;

/** The boost form's own state. The money path is `buyPromotion`; an order whose payment is not confirmed yet is only ever checked. */
export function usePromotionPurchase({ coin, offer, onDone }: Readonly<{ coin: ComponentProps<typeof BoostForm>["coin"]; offer: PromotionOffer; onDone: () => void }>): Readonly<{
  bridge: ReturnType<typeof useServerPayer>["bridge"];
  form: ComponentProps<typeof BoostForm>;
}> {
  const queries = useAppQueryClient();
  const openSignIn = useOpenSignIn();
  const { signedIn, sessionPending } = useSocialViewer();
  const { bridge, payer } = useServerPayer();
  const sale = usePromotion(coin.key);
  const { queryKey, data } = useMyPromotions(true);
  const [phase, setPhase] = useState<Phase>({ until: null, busy: false, outcome: null });
  const account = signedIn && !sessionPending;

  const outcome = phase.busy ? null : phase.outcome;
  const open = outcome && "error" in outcome ? outcome.unconfirmed ?? null : null;
  const until = phase.busy || open !== null ? phase.until : sale.until;
  // The card's recovery may learn of the payment first.
  const bought = outcome && "paid" in outcome ? outcome.paid : data?.promotions.find((item) => item.promotion_id === open && item.state === "paid") ?? null;

  const closed = phase.busy || open !== null ? "" : closedText(sale);

  async function pay() {
    if (!account) return openSignIn();
    if (phase.busy) return;
    setPhase({ until, busy: true, step: open === null ? "Preparing" : "Confirming" });
    const paying = await payer();
    if (!paying) return setPhase({ until, busy: false, outcome: { error: diagnosticMessage("Your Blast wallet is getting ready. Try again.", { code: "promotion_wallet_missing" }), ...(open !== null && { unconfirmed: open }) } });
    const next = open === null
      ? await buyPromotion({ ...paying, coinKey: coin.key, offer, shownEndMs: until, onStep: (step) => setPhase({ until, busy: true, step }) })
      : await confirmPromotion(paying.api, open);
    setPhase({ until, busy: false, outcome: next });
    if ("paid" in next) queries.setQueryData<MyPromotions>(queryKey, withPaid(next.paid));
    void queries.invalidateQueries({ queryKey, exact: true });
    const endsAtMs = "paid" in next ? next.paid.ends_at_ms : next.endsAtMs;
    // The shared answer can be a minute behind this one, so it is not asked again for an end the server just gave.
    if (endsAtMs) queries.setQueryData<PromotionRead>(["coin-promotion", coin.key], (shown) => shown && { ...shown, ends_at_ms: endsAtMs });
    else void queries.invalidateQueries({ queryKey: ["coin-promotion", coin.key] });
  }

  return {
    bridge,
    form: {
      coin,
      price: promotionPrice(offer),
      hours: offer.hours,
      places: promotionPlaces(offer),
      // The end once this is paid; while nothing can be bought, the end the coin has.
      until: until === null ? null : promotionTime(closed ? until : until + offer.hours * HOUR_MS, sale.now),
      bought: bought?.ends_at_ms ? promotionTime(bought.ends_at_ms, sale.now) : null,
      signedIn: account,
      step: phase.busy ? phase.step : "",
      unconfirmed: open !== null,
      closed,
      error: outcome && "error" in outcome ? outcome.error : "",
      onPay: () => void pay(),
      onDone,
    },
  };
}

/** Why nothing can be bought while the form is open, and when it can be again; empty while it can. */
function closedText({ onSale, until, opensAt, now }: Pick<ReturnType<typeof usePromotion>, "onSale" | "until" | "opensAt" | "now">): string {
  if (onSale) return "";
  if (opensAt === null) return "Boosts aren’t on sale right now.";
  const opens = promotionTime(opensAt, now);
  return until === null ? `All spots are taken. Next one opens ${opens}.` : `You can add more from ${opens}.`;
}
