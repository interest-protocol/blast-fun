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
import { buyPromotion, promotionPrice, promotionTime, readMyPromotions, readPromotion, settlePromotion } from "./promotion-flow.ts";

const HOUR_MS = 3_600_000;
const PROMOTION_STALE_MS = 60_000;
/** This answer is about the trader, not the coin, so every coin page shares one read. */
const MINE_STALE_MS = 5 * 60_000;

/** The trader's own orders, and the offer a test buyer gets before the sale is open to everyone. */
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
  return { queryKey, data: enabled ? read.data : undefined, updatedAt: read.dataUpdatedAt, loading: enabled && wanted && read.isLoading };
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
  const mine = useMyPromotions(coinKey !== null && read.isSuccess && read.data.offer === null);
  const offer = read.data?.offer ?? mine.data?.offer ?? null;
  // The public read is shared for up to a minute, so a day this trader just paid for comes from their own orders.
  const paid = (mine.data?.promotions ?? []).filter(({ coin_key, state }) => coin_key === coinKey && state === "paid");
  const endsAt = Math.max(read.data?.ends_at_ms ?? 0, ...paid.map(({ ends_at_ms }) => ends_at_ms ?? 0));
  const turns = [offer?.free_at_ms ?? 0, endsAt - PROMOTION_RENEW_MS, endsAt].sort((a, b) => a - b);
  const now = useBoundaryClock((clock) => turns.find((at) => at > clock), Math.max(read.dataUpdatedAt, mine.updatedAt));

  return { pending: coinKey !== null && (read.isPending || mine.loading), offer, now, ...saleNow(offer, endsAt, now) };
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

type Phase = Readonly<{ busy: true; step: string } | { busy: false; error: string } | { busy: false; bought: PromotionRecord }>;

/** The boost form's own state: the payment, and an order an earlier visit left unsettled. The money path is `buyPromotion`. */
export function usePromotionPurchase({ coin, offer, onDone }: Readonly<{ coin: ComponentProps<typeof BoostForm>["coin"]; offer: PromotionOffer; onDone: () => void }>): Readonly<{
  bridge: ReturnType<typeof useServerPayer>["bridge"];
  form: ComponentProps<typeof BoostForm>;
}> {
  const queries = useAppQueryClient();
  const openSignIn = useOpenSignIn();
  const { getAccessToken, signedIn, sessionPending } = useSocialViewer();
  const { bridge, payer } = useServerPayer();
  const { until, now } = usePromotion(coin.key);
  const { queryKey, data } = useMyPromotions(true);
  const [phase, setPhase] = useState<Phase>({ busy: false, error: "" });
  const account = signedIn && !sessionPending;

  const record = (paid: PromotionRecord) => {
    queries.setQueryData<ReturnType<typeof promotionsList.parse>>(queryKey, (shown) => shown && {
      ...shown, promotions: [paid, ...shown.promotions.filter((item) => item.promotion_id !== paid.promotion_id)],
    });
    setPhase({ busy: false, bought: paid });
  };
  // Newest first. A tab closed between paying and confirming left the order unsettled: asking the server is all that starts the day.
  const latest = data?.promotions.find((item) => item.coin_key === coin.key);
  const unsettled = latest?.state === "held" || latest?.state === "expired" ? latest.promotion_id : null;
  const recovery = useQuery({
    queryKey: [...queryKey, "settle", unsettled],
    queryFn: unsettled !== null && getAccessToken && !phase.busy ? async ({ signal }) => {
      const settled = unwrapApiResult(await settlePromotion({ getAccessToken, signal }, unsettled));
      if (settled.state === "paid") record(settled);
      return settled.state;
    } : skipToken,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  }, queries);

  async function pay() {
    if (!account) return openSignIn();
    if (phase.busy) return;
    setPhase({ busy: true, step: "Preparing" });
    const paying = await payer();
    if (!paying) return setPhase({ busy: false, error: diagnosticMessage("Your Blast wallet is getting ready. Try again.", { code: "promotion_wallet_missing" }) });
    const outcome = await buyPromotion({ ...paying, coinKey: coin.key, offer, shownEndMs: until, onStep: (step) => setPhase({ busy: true, step }) });
    if ("paid" in outcome) record(outcome.paid);
    else setPhase({ busy: false, error: outcome.error });
    void queries.invalidateQueries({ queryKey, exact: true });
    const { endsAtMs } = "paid" in outcome ? { endsAtMs: outcome.paid.ends_at_ms } : outcome;
    // The shared answer can be a minute behind this one, so it is not asked again for an end the server just gave.
    if (endsAtMs) queries.setQueryData<PromotionRead>(["coin-promotion", coin.key], (shown) => shown && { ...shown, ends_at_ms: endsAtMs });
    else void queries.invalidateQueries({ queryKey: ["coin-promotion", coin.key] });
  }

  return {
    bridge,
    form: {
      coin,
      ...offerText(offer, until, now),
      ...phaseText(phase, recovery.isFetching, now),
      signedIn: account,
      onPay: () => void pay(),
      onDone,
    },
  };
}

function offerText(offer: PromotionOffer, until: number | null, now: number) {
  return {
    price: promotionPrice(offer),
    hours: offer.hours,
    // Paid coins fill the spots from 2 down, earliest payer first.
    place: Math.min(offer.taken, offer.spots - 1) + 2,
    until: until === null ? null : promotionTime(until + offer.hours * HOUR_MS, now),
  };
}

function phaseText(phase: Phase, checking: boolean, now: number) {
  if (phase.busy) return { step: phase.step, error: "", bought: null };
  if ("error" in phase) return { step: checking ? "Checking your last payment" : "", error: phase.error, bought: null };
  return { step: "", error: "", bought: phase.bought.ends_at_ms ? promotionTime(phase.bought.ends_at_ms, now) : null };
}
