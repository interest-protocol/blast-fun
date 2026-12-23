"use client";

import { skipToken, useQuery, type QueryClient } from "@tanstack/react-query";
import { useState, type ComponentProps } from "react";

import { PROMOTION_RENEW_MS, promotionRenewable, type PromotionOffer, type PromotionRead, type PromotionRecord } from "@blast/core/modules/social/contracts/promotions.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { BoostForm } from "#web/components/blast-ui/blocks/coin/BoostForm.tsx";
import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useOpenSignIn, useSocialViewer } from "../SignInGate.tsx";
import { useActiveWallet } from "../use-active-wallet.ts";
import { useServerPayer } from "../use-server-payer.ts";
import { useBalanceCheck } from "../coins/use-balance-check.ts";
import { blockedBy, failedButton, failureText, purchaseFailure, readAgain, type PurchaseFailure } from "../purchase-failure.ts";
import { BOOSTS_CLOSED, buyPromotion, PROMOTION_PLACES, promotionPrice, promotionTime, readMyPromotions, readPromotion, settledPromotion, SPOTS_TAKEN } from "./promotion-flow.ts";
import { dropSentBoost, keepSentBoost, readSentBoost, useSentBoost } from "./sent-boosts.ts";

const HOUR_MS = 3_600_000;
const PROMOTION_STALE_MS = 60_000;
/** This answer is about the trader, not the coin, so every coin page shares one read. */
const MINE_STALE_MS = 5 * 60_000;
/** A payment with no answer is asked about this often, for this long: well past the two minutes a wallet has to sign. */
const CHECK_EVERY_MS = 30_000;
const CHECK_FOR_MS = 10 * 60_000;
/** After that, for a day the server can only grant once a spot opens. */
const CHECK_LATE_MS = 5 * 60_000;

/** The offer a test buyer gets before the sale is open to everyone; read only then. */
function useMyPromotions(wanted: boolean) {
  const { callsign, getAccessToken, sessionIdentity, sessionPending, signedIn, signingOut } = useSocialViewer();
  const enabled = wanted && signedIn && !sessionPending && !signingOut && !!callsign && !!getAccessToken;
  const read = useQuery({
    queryKey: queryKeys.me.promotions(callsign, sessionIdentity),
    queryFn: enabled ? async ({ signal }) => unwrapApiResult(await readMyPromotions({ getAccessToken, signal })) : skipToken,
    staleTime: MINE_STALE_MS,
    retry: false,
  }, useAppQueryClient());
  return { offer: enabled ? read.data?.offer ?? null : null, updatedAt: read.dataUpdatedAt, loading: enabled && read.isLoading };
}

const publicKey = (coinKey: string | null) => ["coin-promotion", coinKey];

/**
 * A coin's boost: whether it runs and until when, and whether a day can be
 * bought now. One public, edge-shared read per coin page; null reads nothing.
 */
export function usePromotion(coinKey: string | null) {
  const read = useQuery({
    queryKey: publicKey(coinKey),
    queryFn: coinKey === null ? skipToken : async ({ signal }) => unwrapApiResult(await readPromotion(coinKey, signal)),
    staleTime: PROMOTION_STALE_MS,
  }, useAppQueryClient());
  const mine = useMyPromotions(read.isSuccess && read.data.offer === null);
  const offer = read.data?.offer ?? mine.offer;
  const endsAt = read.data?.ends_at_ms ?? 0;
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

/**
 * The boost this wallet sent a payment for from this device, and what became of
 * it. Mounted with the card, so an order whose answer was lost, or whose tab was
 * closed, is asked about whatever is on sale. While it is `open` nothing more
 * can be paid.
 */
export function useBoostPayment(coinKey: string | null) {
  const queries = useAppQueryClient();
  const { getAccessToken } = useSocialViewer();
  const address = useActiveWallet(coinKey !== null).wallet?.address ?? null;
  const sent = useSentBoost(address, coinKey);
  const queryKey = queryKeys.me.promotion(sent?.id);
  const ask = sent && address && coinKey && getAccessToken ? async ({ signal }: Readonly<{ signal: AbortSignal }>) => {
    const record = await settledPromotion({ getAccessToken, signal }, sent.id);
    if (record.state === "paid") showEnd(queries, coinKey, record.ends_at_ms);
    else if (!isWaiting(record)) {
      // It ran out, or Blast took it down: nothing left to say, and the coin's shown end may be gone too.
      dropSentBoost(address, coinKey, sent.id);
      void queries.invalidateQueries({ queryKey: publicKey(coinKey) });
    }
    return record;
  } : null;
  const settle = useQuery({
    queryKey,
    queryFn: ask ?? skipToken,
    staleTime: ({ state }) => isWaiting(state.data) ? CHECK_EVERY_MS : Infinity,
    retry: false,
    refetchInterval: ({ state }) => {
      if (!sent || !isWaiting(state.data)) return false;
      return Date.now() - sent.at < CHECK_FOR_MS ? CHECK_EVERY_MS : CHECK_LATE_MS;
    },
  }, queries);

  const waiting = sent !== null && isWaiting(settle.data);
  // Long after the wallet's time ran out the server still has no payment for it: buying opens again, and asks once more first.
  const lost = waiting && settle.data !== undefined && settle.dataUpdatedAt - sent.at > CHECK_FOR_MS;
  return {
    open: waiting && !lost ? sent : null,
    /** The payment that never got an answer. */
    lost: lost ? sent : null,
    paidUntil: settle.data?.state === "paid" ? settle.data.ends_at_ms : null,
    digest: settle.data?.digest ?? null,
    checking: settle.isFetching,
    /** What the server says now; null when it gives no answer. */
    check: async () => ask && queries.fetchQuery({ queryKey, queryFn: ask, staleTime: 0, retry: false }).catch(() => null),
    /** The buyer has seen what they paid for. False when another card or tab already said so. */
    seen: () => {
      if (!address || !coinKey || !sent || readSentBoost(address, coinKey)?.id !== sent.id) return false;
      dropSentBoost(address, coinKey, sent.id);
      return true;
    },
  };
}

export type BoostPayment = ReturnType<typeof useBoostPayment>;

const isWaiting = (record: PromotionRecord | undefined) => record === undefined || record.state === "held" || record.state === "expired";

/** The shared public answer can be a minute behind an end the server just gave this trader. */
function showEnd(queries: QueryClient, coinKey: string, endsAtMs: number | null) {
  if (endsAtMs === null) return;
  queries.setQueryData<PromotionRead>(publicKey(coinKey), (shown) => shown && { ...shown, ends_at_ms: Math.max(endsAtMs, shown.ends_at_ms ?? 0) });
}

/**
 * One press of the form's button, until its answer.
 * `paying`: only while a payment is under way, what it was asked for. The form shows it whatever the price is by then.
 */
type Attempt = Readonly<{ step: string; failure: PurchaseFailure | null; paying?: PromotionOffer }>;
const IDLE: Attempt = { step: "", failure: null };

/** The card keeps the attempt, not the form: closing the form while the wallet asks does not free Pay for a second payment, or change its price. */
export function useBoostAttempt(payment: BoostPayment, sale: Purchase["sale"]) {
  const [attempt, setAttempt] = useState(IDLE);
  const { failure, paying } = attempt;
  // The page now shows the payment, or the closed sale, that this refusal was about. Kept, it would come back stale later.
  if (failure && (payment.open || (!sale.onSale && blockedBy(failure) === "sale"))) setAttempt(IDLE);
  return {
    ...attempt,
    setAttempt,
    /** The form opened or closed: only a payment under way is kept, not what became of an earlier one. */
    forget: () => { if (!paying) setAttempt(IDLE); },
  };
}

type Purchase = Readonly<{
  coin: ComponentProps<typeof BoostForm>["coin"];
  offer: PromotionOffer;
  sale: ReturnType<typeof usePromotion>;
  payment: BoostPayment;
  attempt: ReturnType<typeof useBoostAttempt>;
  onDone: () => void;
}>;

/** The paid boost, kept while the form is open: another card or tab may confirm the same payment and forget it. */
function useReceipt({ paidUntil, digest }: BoostPayment): Readonly<{ until: number; digest: string | null }> | null {
  const [receipt, setReceipt] = useState<ReturnType<typeof useReceipt>>(null);
  if (paidUntil !== null && paidUntil !== receipt?.until) setReceipt({ until: paidUntil, digest });
  return receipt;
}

/** The boost form's props through signing in, paying and the paid state. The money path is `buyPromotion`. */
export function usePromotionPurchase({ coin, offer, sale, payment, attempt, onDone }: Purchase): Readonly<{
  bridge: ReturnType<typeof useServerPayer>["bridge"];
  form: ComponentProps<typeof BoostForm>;
}> {
  const openSignIn = useOpenSignIn();
  const { signedIn, sessionPending } = useSocialViewer();
  const account = signedIn && !sessionPending;
  const { bridge, pay, recheck } = usePayBoost({ coin, offer, sale, payment, attempt });
  const { step, failure } = attempt;
  const { open } = payment;
  const terms = shownTerms({ offer, sale, payment, attempt });
  const receipt = useReceipt(payment);
  const closed = step || open || receipt ? null : closedSale(sale);
  return {
    bridge,
    form: {
      coin,
      price: promotionPrice(terms),
      hours: terms.hours,
      places: PROMOTION_PLACES,
      until: endShown({ until: open ? open.until : sale.until, added: closed ? 0 : terms.hours, now: sale.now }),
      bought: receipt && promotionTime(receipt.until, sale.now),
      digest: receipt && receipt.digest,
      signedIn: account,
      step: step || (open && payment.checking ? "Confirming" : ""),
      ...(open ? CHECK_PAYMENT : payButton(closed, failedButton(failure, () => void recheck()))),
      note: closed?.note ?? "",
      error: failureText(failure, closed !== null) || paymentText(payment),
      onPay: () => {
        if (!account) openSignIn();
        else void (open ? payment.check() : pay());
      },
      onDone,
    },
  };
}

/** The price and hours on the form: of the payment under way, then of the one that was sent, then today's. */
function shownTerms({ offer, sale, payment, attempt }: Omit<Purchase, "coin" | "onDone">): Pick<PromotionOffer, "price_mist" | "hours"> {
  return attempt.paying ?? payment.open?.terms ?? sale.offer ?? offer;
}

/** The boost's end once `added` hours are paid; null for a coin that has none yet. */
function endShown({ until, added, now }: Readonly<{ until: number | null; added: number; now: number }>): string | null {
  return until === null ? null : promotionTime(until + added * HOUR_MS, now);
}

type PurchaseButton = Pick<ComponentProps<typeof BoostForm>, "press" | "block">;

/** A payment with no answer yet: its button only asks, whatever the sale or an earlier failure says. */
const CHECK_PAYMENT: PurchaseButton = { press: "check", block: null };

/** A closed sale says so before what the last press left. */
function payButton(closed: ReturnType<typeof closedSale>, { press, block }: PurchaseButton): PurchaseButton {
  return { press, block: closed?.block ?? block };
}

/** One press of Pay: the order, the wallet, the payment. What became of it is `useBoostPayment`'s. */
function usePayBoost({ coin, offer, sale, payment, attempt }: Omit<Purchase, "onDone">) {
  const queries = useAppQueryClient();
  const { bridge, payer } = useServerPayer();
  const holds = useBalanceCheck();
  const { setAttempt } = attempt;

  const fail = (message: string, code: string) => setAttempt({ step: "", failure: purchaseFailure(message, { code }) });

  async function pay() {
    if (attempt.step) return;
    const onStep = (step: string) => setAttempt({ step, failure: null, paying: offer });
    onStep("Preparing");
    let unpaid: string | undefined;
    if (payment.lost) {
      const last = await payment.check();
      if (!last) return fail("Couldn’t check your last payment.", "promotion_settle_unavailable");
      if (last.state === "paid") return setAttempt(IDLE);
      if (isWaiting(last)) unpaid = payment.lost.id;
    }
    const paying = await payer();
    if (!paying) return fail("Your Blast wallet is getting ready.", "promotion_wallet_missing");
    // Another tab paid, or saw this payment through, or the card did not know this wallet yet: show what is true now, sell nothing.
    if (readSentBoost(paying.address, coin.key)?.id !== unpaid) {
      void queries.invalidateQueries({ queryKey: publicKey(coin.key) });
      return setAttempt(IDLE);
    }
    let sent = "";
    const outcome = await buyPromotion({
      ...paying, coinKey: coin.key, offer, shownEndMs: sale.until, onStep,
      onSend: ({ promotion_id: id, price_mist, hours }) => {
        sent = id;
        keepSentBoost(paying.address, coin.key, { id, until: sale.until, terms: { price_mist, hours }, at: Date.now() });
      },
    });
    if (!("error" in outcome)) {
      void queries.invalidateQueries({ queryKey: queryKeys.me.promotion(outcome.sent) });
      return setAttempt(IDLE);
    }
    if (sent) dropSentBoost(paying.address, coin.key, sent);
    if (outcome.endsAtMs) showEnd(queries, coin.key, outcome.endsAtMs);
    else void queries.invalidateQueries({ queryKey: publicKey(coin.key) });
    setAttempt({ step: "", failure: outcome });
  }

  /** A press while Pay is off: reads again what stood in the way, and pays nothing. */
  async function recheck() {
    const { step, failure } = attempt;
    if (step) return;
    const checking: Attempt = { step: "Checking", failure };
    setAttempt(checking);
    const clear = blockedBy(failure) === "balance"
      ? await holds(SUI_COIN_TYPE, BigInt(offer.price_mist))
      : await readAgain(queries, publicKey(coin.key));
    // Closing the form forgot this check, and its answer with it.
    setAttempt((now) => now === checking ? { step: "", failure: clear ? null : failure } : now);
  }

  return { bridge, pay, recheck };
}

/** What to say about a payment whose result is not known. */
function paymentText({ open, checking, lost }: BoostPayment): string {
  if (open && !checking) return diagnosticMessage("Still confirming your payment. You won’t pay twice.", { code: "promotion_pending" });
  if (lost) return diagnosticMessage("No boost came from your last payment. If SUI left your wallet, we’ll refund it.", { code: "promotion_not_paid" });
  return "";
}

/** Why nothing can be bought while the form is open, on its button, and when the next spot opens; null while it can. */
function closedSale({ onSale, until, opensAt, now }: Purchase["sale"]): Readonly<{ block: ActionBlock; note: string }> | null {
  if (onSale) return null;
  if (opensAt === null) return { block: { reason: BOOSTS_CLOSED }, note: "" };
  const opens = promotionTime(opensAt, now);
  return until === null ? { block: { reason: SPOTS_TAKEN }, note: `Next spot opens ${opens}.` } : { block: { reason: `Add more from ${opens}` }, note: "" };
}
