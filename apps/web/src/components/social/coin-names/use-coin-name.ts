"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useState, type ComponentProps } from "react";

import { coinNameIssue, tickerStem, type CoinNameIssue, type CoinNameRead, type CoinNameRecord, type CoinNameSale } from "@blast/core/modules/social/contracts/coin-names.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { CoinNameForm, CoinNameAvailability } from "#web/components/blast-ui/blocks/coin/CoinNameForm.tsx";
import { coinNameProblem } from "#web/components/blast-ui/blocks/coin/coin-name-text.ts";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";
import { COIN_ADDRESS, coinNameUrl } from "#web/lib/coin-link.ts";

import { useOpenSignIn, useSocialViewer } from "../SignInGate.tsx";
import { useServerPayer } from "../use-server-payer.ts";
import { useBalanceCheck } from "../coins/use-balance-check.ts";
import { promotionPrice } from "../promotions/promotion-flow.ts";
import { promotionKeys, type PromotedCoin } from "../promotions/promoted-coin.ts";
import { blockedBy, failedButton, failureText, purchaseFailure, readAgain } from "../purchase-failure.ts";
import { NAMES_CLOSED, readCoinName } from "./coin-names-client.ts";
import { buyCoinName, checkCoinName, type CoinNameFailure, type CoinNameOutcome } from "./coin-name-flow.ts";

const NAME_STALE_MS = 30_000;

/** A coin's live name and what one costs today: one shared, edge-cached read per coin page. Null reads nothing. */
export function useCoinNameRead(coinKey: string | null) {
  const read = useQuery({
    queryKey: ["coin-name", coinKey],
    queryFn: coinKey === null ? skipToken : async ({ signal }) => unwrapApiResult(await readCoinName(coinKey, signal)),
    staleTime: NAME_STALE_MS,
    // Another of the coin's names may take over when this one ends. A failed read keeps the name it had, and the next is due as before.
    refetchInterval: ({ state }) => untilNextName(state.data),
  }, useAppQueryClient());
  const name = read.data?.name ?? null;
  const now = useBoundaryClock(name?.ends_at_ms, read.dataUpdatedAt);
  return { live: name && name.ends_at_ms > now ? name : null, offer: read.data?.sale ?? null, pending: coinKey !== null && read.isPending };
}

const HOUR_MS = 3_600_000;

/**
 * How long an open page keeps a live name before it reads again: until the name ends, and an hour at most, because an
 * operator can take a name back. A shared answer can hold the ended name a few seconds more.
 */
function untilNextName(read: CoinNameRead | undefined): number | false {
  if (!read?.name) return false;
  const left = read.name.ends_at_ms - Date.now();
  return left > 0 ? Math.min(left + 1_000, HOUR_MS) : 15_000;
}

/** The name a coin's link goes by (`coinLink`): the one its header shows, from the same shared read. Null without one, and until that read answers. */
export function useBoughtName(coin: PromotedCoin | null): string | null {
  return useCoinNameRead(coin && promotionKeys(coin).name).live?.name ?? null;
}

/**
 * `paying`: what the payment under way, or one without an answer, was asked for. The form shows it until that ends,
 * whatever the price is by then.
 * `until`: the year's last day, formatted when the purchase lands (an event, so never during a server render).
 */
type Phase = Readonly<{
  step: string;
  failure: CoinNameFailure | null;
  paying?: CoinNameSale;
  bought: Readonly<{ record: CoinNameRecord; until: string }> | null;
}>;
const READY: Phase = { step: "", failure: null, bought: null };

const UNTIL = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** A name's last day: "18 Dec 2027". */
export const coinNameUntil = (endsAtMs: number) => UNTIL.format(endsAtMs);

/** "one year". */
export const termText = (days: number) => days === 365 ? "one year" : `${days} days`;

function useAvailability(name: string, issue: CoinNameIssue | null): CoinNameAvailability {
  const settled = useDebouncedValue(name, 400);
  const check = useQuery({
    queryKey: ["coin-name", settled],
    queryFn: async ({ signal }) => unwrapApiResult(await readCoinName(settled, signal)),
    enabled: issue === null && settled === name,
    staleTime: 5_000,
  }, useAppQueryClient());
  if (issue !== null) return null;
  if (settled !== name || check.isFetching) return "checking";
  // A failed check never leaves Pay dead: paying checks the name again on the server.
  if (check.isError) return "unchecked";
  if (!check.data) return null;
  return check.data.name ? "taken" : "available";
}

/**
 * The name being bought and what became of it. The card keeps it, not the form: closing the form loses neither a
 * payment on its way nor one without an answer.
 */
export function useCoinNameDraft(symbol: string) {
  const first = tickerStem(symbol).slice(0, 20);
  const [name, setName] = useState(first);
  const [phase, setPhase] = useState(READY);
  const waiting = phase.step !== "" || phase.failure?.unanswered !== undefined;
  return {
    name, setName, phase, setPhase,
    /** Something about a payment is still to be seen, so the form stays within reach though the sale closed. */
    unseen: waiting || phase.failure !== null,
    /** The buyer closed the form. */
    leave: () => {
      if (waiting) return;
      setName(first);
      setPhase(READY);
    },
  };
}

/**
 * Buying a name: the form's props through picking, paying and the bought
 * state, and the Privy signer bridge's callback. The money path is `buyCoinName`.
 */
export function useCoinNamePurchase({ coin, offer, onSale, draft }: Readonly<{
  coin: ComponentProps<typeof CoinNameForm>["coin"];
  offer: CoinNameSale;
  /** False once the sale closed under an open form, which still shows its last offer. */
  onSale: boolean;
  draft: ReturnType<typeof useCoinNameDraft>;
}>): Readonly<{
  bridge: ReturnType<typeof useServerPayer>["bridge"];
  form: ComponentProps<typeof CoinNameForm>;
}> {
  const { key: coinKey, symbol } = coin;
  const queries = useAppQueryClient();
  const viewer = useSocialViewer();
  const openSignIn = useOpenSignIn();
  const { bridge, payer } = useServerPayer();
  const toast = useToast();
  const { name, setName, phase, setPhase } = draft;
  const holds = useBalanceCheck();
  const terms = phase.paying ?? offer;
  const issue = coinNameIssue(name, symbol);
  const availability = useAvailability(name, issue);
  const signedIn = viewer.signedIn && !viewer.sessionPending;

  async function pay() {
    if (!signedIn) return openSignIn();
    if (phase.step) return;
    const onStep = (step: string) => setPhase({ ...READY, step, paying: offer });
    onStep("Preparing");
    const paying = await payer();
    if (!paying) {
      return setPhase({ ...READY, failure: purchaseFailure("Your Blast wallet is getting ready.", { code: "coin_name_wallet_missing" }) });
    }
    finish(await buyCoinName({ ...paying, coinKey, name, symbol, offer, onStep }));
  }

  /** What became of a payment that has no answer yet. Pays nothing. */
  async function check(order: string) {
    const { getAccessToken } = viewer;
    if (phase.step || !getAccessToken) return;
    setPhase({ ...phase, step: "Confirming" });
    finish(await checkCoinName({ getAccessToken }, order, name, symbol));
  }

  function finish(outcome: CoinNameOutcome) {
    const landed = "bought" in outcome ? outcome.bought : outcome.earlier;
    if (landed) {
      // The shared read is edge-cached for up to a minute; the buyer sees their name now. Written under the
      // coin it bought, which is another coin when an earlier payment of theirs settled instead.
      const { name: bought, coin_key, ends_at_ms } = landed;
      const live = (shown: CoinNameRead | undefined): CoinNameRead =>
        // The sale may have closed since this order: what is on sale stays as last read.
        ({ sale: shown ? shown.sale : offer, offer: null, name: { name: bought, coin_key, ends_at_ms: ends_at_ms ?? 0 } });
      // A read still under way began before this purchase and would take the name away again.
      for (const read of [bought, coin_key]) void queries.cancelQueries({ queryKey: ["coin-name", read], exact: true });
      queries.setQueryData<CoinNameRead>(["coin-name", bought], live);
      // The shortest live name stands for a coin with many, as the server answers (`readLiveCoinName`).
      queries.setQueryData<CoinNameRead>(["coin-name", coin_key], (shown) =>
        shown?.name && shown.name.ends_at_ms > Date.now() && shown.name.name.length <= bought.length ? shown : live(shown));
    } else if ("error" in outcome && outcome.error.includes("coin_name_price_changed")) {
      void queries.invalidateQueries({ queryKey: ["coin-name", coinKey] });
    }
    if ("error" in outcome && outcome.earlier) {
      const { name: earlier, digest } = outcome.earlier;
      toast(`You own ${earlier}`, { sub: "Your earlier payment went through.", transaction: { digest: digest, status: "confirmed" } });
    }
    if ("error" in outcome && blockedBy(outcome) === "sale") {
      // The server knows better than the last read or one under way; the next read may know better than this answer.
      void queries.cancelQueries({ queryKey: ["coin-name", coinKey], exact: true });
      queries.setQueryData<CoinNameRead>(["coin-name", coinKey], (shown) => shown && { ...shown, sale: null });
      return setPhase(READY);
    }
    if ("error" in outcome) return setPhase({ ...READY, failure: outcome, paying: outcome.unanswered ? terms : undefined });
    const { bought } = outcome;
    toast(`You own ${bought.name}`, { sub: COIN_ADDRESS + bought.name, transaction: { digest: bought.digest, status: "confirmed" } });
    setPhase({ ...READY, bought: { record: bought, until: bought.ends_at_ms === null ? "" : coinNameUntil(bought.ends_at_ms) } });
  }

  // Only another read clears it: no other name changes the buyer's balance.
  const isShort = blockedBy(phase.failure) === "balance";

  /** A press while Pay is off: reads again what stood in the way, and pays nothing. */
  async function recheck() {
    if (phase.step) return;
    setPhase({ ...phase, step: "Checking" });
    const clear = onSale && isShort
      ? await holds(SUI_COIN_TYPE, BigInt(offer.price_mist))
      : await readAgain(queries, ["coin-name", coinKey]);
    setPhase(clear && isShort ? READY : { ...phase, step: "" });
  }

  const sentOrder = phase.failure?.unanswered;
  const button = failedButton(phase.failure, () => void recheck());
  const closed = !onSale && sentOrder === undefined;
  const record = phase.bought?.record ?? null;
  const shown = record?.name ?? name;
  return {
    bridge,
    form: {
      coin, name: shown, availability, price: promotionPrice(terms), days: terms.days, signedIn,
      onName: (next) => { setName(next); if (!phase.step && !isShort) setPhase(READY); },
      problem: issue && !record ? coinNameProblem(issue, name, tickerStem(symbol)) : null,
      step: phase.step, error: failureText(phase.failure, closed),
      press: button.press,
      block: closed ? { reason: NAMES_CLOSED, goTo: () => void recheck() } : button.block,
      onPay: () => void (sentOrder === undefined || !signedIn ? pay() : check(sentOrder)),
      bought: phase.bought && record ? {
        until: phase.bought.until,
        digest: record.digest,
        onCopy: () => void navigator.clipboard.writeText(coinNameUrl(shown))
          .then(() => toast("Copied coin link", { sub: COIN_ADDRESS + shown }), () => toast("Couldn’t copy. Select the text instead.", { tone: "error" })),
      } : null,
    },
  };
}
