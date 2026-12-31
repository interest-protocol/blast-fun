"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { FEEL_HOLD_AMOUNTS_USD, holdAriaLabel, holdLabel, useFeelHold, type FeelHoldProps, type HoldTimers } from "#web/components/blast-feel/index.ts";
import { showTrade, type ShownTrade, type TradeEnd } from "#web/components/blast-feel/trade-show.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { commitOffLine } from "@blast/core/web/contracts/commit.ts";
import { atomsValue } from "@blast/core/web/format.ts";
import { coinMoney, commitAmounts, commitRefusal, QUICK_COMMIT_MAX_IMPACT_BPS, type CommitInput } from "@blast/core/modules/social/commit/quote.ts";
import type { FeedItem, FeedItemPresale } from "@blast/core/web/contracts/items.ts";
import type { SocialTradeQuote } from "@blast/core/modules/social/contracts/trades.ts";

import type { WalletCoinView } from "../coins/coin-model";
import { firstRoute, nothingCoversText, spendableAtoms, type PayNeed, type RouteAllowance, type RouteAttempt, type RouteCandidate } from "../coins/pay-route";
import { CHECKING_LAST_BUY, WAITING_IN_LINE, commitErrorText, heldDirectInput, heldLadderUsd, heldPayPlan, heldQuoteCoin, heldRoutedInput, heldSaleRefusal, HOLD_COIN_PRICE_OFF, HOLD_VALUE_UNKNOWN, holdOverCapText, type HeldPayPlan, type HeldQuote } from "./commit-input";
import { useCommitKit } from "../feed-ui/shell-bridge";
import { saleLifecycleAt } from "@blast/core/web/contracts/presales.ts";
import { commitFactsAt, commitQuoteUsd, sourceThroughName } from "./commit-view";
import type { CommitPhase } from "./commit-flow";
import type { CommitFacts, CommitKit, CommitSendResult } from "./commit-kit";
import type { CommitBlastInput } from "./CommitPanel";
import { prepareCommitPayment, prepareLandingPayment, saleQuoteCoin } from "./commit-payment";

/**
 * Hold to blast on any Blast button (R3-13, OA-25 Q3: "hold-to-blast on every
 * Blast button, through T-024's commit route and refusals").
 *
 * The gesture is the Feel layer's (`useFeelHold`); everything about the money
 * is the **one commit module's**, through the commit host's kit
 * (`commit-kit.ts`, R3-54) — exactly what Blast mode's quick blast confirms
 * through:
 *
 *  - **the ladder's bound** is the highest rung one coin covers, from the
 *    commit quote's own reads (`kit.quotes`), the sale coin's exact balance
 *    and, only when that coin is short of the top rung, the wallet's other
 *    coins (`kit.walletCoins`), warmed at the press and read at every step —
 *    never a guess, never a sum;
 *  - **the quote at the release** is `quotes.fresh` (no older than the sale
 *    read's own lifetime) run through `commit/quote.ts`'s refusals: blasting
 *    off, a sale that closed while held, the allowlist, the minimum, the wallet
 *    cap with what is already in, the balance. A refusal says itself in the
 *    gate's words and writes nothing;
 *  - **the coin** is the sale's own when it covers the amount; otherwise one
 *    wallet coin (SUI, then the base coins, then the largest holding; SUI
 *    keeps its gas reserve) swapped into it in the same transaction, sized so
 *    the swap's guaranteed output lands the dollars asked (`heldPayPlan`).
 *    Coins are never combined. A route the router refuses, a short balance or
 *    an off price tries the next coin, at most `HOLD_ROUTE_QUOTES` quotes in
 *    `HOLD_RELEASE_BUDGET_MS`; the sale's own refusal never does;
 *  - **the write** is `kit.send` — the commit dialog's own `blastWith` →
 *    `runCommitFor` → `runCommit`: the blockers, the signature, the intent
 *    registered through `callSocialApi` with the transaction digest as its
 *    idempotency key (T-024), the transaction-log row (R3-27), the toast with
 *    its explorer link and the `land` / `error` sound. A held blast carries
 *    no why, refuses a swap that moves the price more than
 *    `QUICK_COMMIT_MAX_IMPACT_BPS`, and credits the post it came through when
 *    it came through one.
 *
 * With no commit host above (a page outside the shell, a fixture without a
 * kit), or for a visitor, the button keeps only its own press.
 */

export type HeldBlastTarget = Readonly<{
  presaleId: string;
  name: string;
  /** The sale takes commitments (its lifecycle is `open` and its start has passed, `saleLifecycleAt`); the quote re-checks the clock at the release. */
  open: boolean;
  /**
   * The post a "Blast" came through, read at the release: the intent
   * credits its entry (T-024, stored only if visible) and the toast names its
   * author. Null for a surface that is not a post.
   */
  source?: () => Readonly<{ entryId: string | null; through: string | null }>;
}>;

export type HeldBlastOptions = Readonly<{
  /** The kit to commit through; the shell's commit host's by default. */
  kit?: CommitKit | null;
  /** The press stays a plain press: Blast mode's panel is open on this sale, or another card is armed. */
  blocked?: boolean;
  /** A held blast went through: repaint the sale from the route. */
  onSent?: (presaleId: string) => void;
  /** An owner's task registry (R3-60): the hold's timers and listeners stop with it. */
  tasks?: HoldTimers;
}>;

export type HeldBlast = Readonly<{
  /** Spread on the button; empty while the hold is off. */
  holdProps: Partial<FeelHoldProps>;
  charging: boolean;
  /** True from the release until the write has answered. */
  blasting: boolean;
  /** The button's label: the charge, the amount on its way or a lost answer being looked for, else the button's own. */
  label: (own: string) => string;
  /** The accessible name while it charges or sends, else undefined (the button keeps its own). */
  ariaLabel: string | undefined;
  className: string;
  style: CSSProperties | undefined;
  chargeLevel?: number;
}>;

const usd = (value: number) => coinMoney(value, "USDC");

/** At most this many swap quotes per release: a hold has no confirm screen to wait behind. */
export const HOLD_ROUTE_QUOTES = 2;
/** The release's whole budget; no coin starts its quote with less than `HOLD_QUOTE_FLOOR_MS` of it left. */
export const HOLD_RELEASE_BUDGET_MS = 8_000;
const HOLD_QUOTE_TIMEOUT_MS = 5_000;
const HOLD_QUOTE_FLOOR_MS = 1_000;
const QUOTE_FAILED = "Couldn’t get a swap quote. Try again.";

/** The refusal's own words: the published line for the blasting-off wall, else the gate's (`commitErrorText`). */
export function heldRefusalText(input: CommitInput | null): string | null {
  if (input === null) return commitErrorText("unreadable", null);
  const refusal = commitRefusal(input);
  if (refusal === null) return null;
  if (refusal === "blocked") return commitOffLine(input.blockers);
  return commitErrorText(refusal, input);
}

/** What the release judged: the facts and the commitment the write will send. */
export type HeldJudgement = Readonly<{ facts: CommitFacts; input: CommitInput; order: CommitBlastInput; quote: SocialTradeQuote | null }>;

/** A refusal at the release. `addFunds`: no single coin covers it, so the toast offers the deposit. */
export type HeldRefusal = Readonly<{ refusal: string; addFunds?: true }>;

type HeldKit = Pick<CommitKit, "quotes" | "quotePayment" | "walletCoins" | "inputBalance" | "paymentCoin">;

type HeldFunding = Readonly<{ facts: CommitFacts; quote: HeldQuote }>;

/** The sale's facts and its own coin: the exact balance, and the payment metadata only when the sale has no dollar rate. */
async function readHeldQuote(kit: HeldKit, presaleId: string, now: () => number): Promise<HeldFunding | null> {
  const facts = commitFactsAt(await kit.quotes.fresh(presaleId).catch(() => null), now());
  if (!facts?.sale) return null;
  const address = facts.wallet?.address;
  if (kit.inputBalance && !address) return null;
  const type = saleQuoteCoin(facts.sale).coinType;
  const [exact, metadata] = await Promise.all([
    address && kit.inputBalance ? kit.inputBalance.read(address, type).catch(() => null) : undefined,
    commitQuoteUsd(facts.sale, facts.viewer) === null ? kit.paymentCoin?.read(type).catch(() => null) : undefined,
  ]);
  if (exact === null) return null;
  const quote = heldQuoteCoin(facts, exact, metadata ?? undefined);
  return quote ? { facts, quote } : null;
}

/** The wallet's other coins; null when they can't be read. A kit without the reader pays with the sale's coin only. */
async function readHeldCoins(kit: HeldKit, facts: CommitFacts): Promise<readonly WalletCoinView[] | null> {
  if (!kit.walletCoins) return [];
  const address = facts.wallet?.address;
  return address ? kit.walletCoins.read(address).catch(() => null) : null;
}

/** The press: the sale's coin, and the wallet's other coins only when that coin is short of the ladder's top rung. */
async function warmHeldPayment(kit: HeldKit, presaleId: string): Promise<void> {
  const funding = await readHeldQuote(kit, presaleId, Date.now);
  const top = FEEL_HOLD_AMOUNTS_USD.at(-1);
  if (funding && top !== undefined && heldPayPlan(funding.facts, top, funding.quote, undefined, Date.now()).pay === "unread") await readHeldCoins(kit, funding.facts);
}

/** The ladder's bound from cached reads only (`heldLadderUsd`); null while any of them is unread. */
export function heldAvailableUsd(kit: HeldKit, presaleId: string, nowMs: number): number | null {
  const facts = commitFactsAt(kit.quotes.peek(presaleId).facts, nowMs);
  if (!facts?.sale) return null;
  const address = facts.wallet?.address;
  const type = saleQuoteCoin(facts.sale).coinType;
  let exact: bigint | undefined;
  if (kit.inputBalance) {
    const peeked = address ? kit.inputBalance.peek(address, type) : null;
    if (peeked === null) return null;
    exact = peeked;
  }
  const metadata = commitQuoteUsd(facts.sale, facts.viewer) === null ? kit.paymentCoin?.peek(type) ?? undefined : undefined;
  const coins = !kit.walletCoins ? [] : address ? kit.walletCoins.peek(address) ?? undefined : undefined;
  return heldLadderUsd(facts, heldQuoteCoin(facts, exact, metadata), coins, FEEL_HOLD_AMOUNTS_USD, nowMs);
}

/**
 * A routed coin's exact balance, read again at the release; what it can spend keeps SUI's gas reserve.
 * These exact reads (and `readHeldQuote`'s) run under the balance reader's own limits, outside the release's 8 s quote budget.
 */
async function exactRouteCoin(kit: HeldKit, facts: CommitFacts, coin: WalletCoinView): Promise<WalletCoinView | null> {
  let atoms = coin.atoms;
  if (kit.inputBalance) {
    const address = facts.wallet?.address;
    const exact = address ? await kit.inputBalance.read(address, coin.coinType).catch(() => null) : null;
    if (exact === null) return null;
    atoms = exact;
  }
  const spendable = spendableAtoms({ coinType: coin.coinType, atoms });
  return { ...coin, atoms: spendable, amount: atomsValue(spendable, coin.decimals) ?? 0 };
}

/**
 * One routed coin, as `firstRoute` tries it: its exact balance (short is free
 * and tries the next coin), the landing quote within what is left of the
 * budget (`prepareLandingPayment`: exact-out, `min_out` ≥ the need, at most
 * one near-miss retry), then the value check. Only the sale's own refusal
 * stops the press.
 */
function routeAttempt(kit: HeldKit, facts: CommitFacts, need: PayNeed, amountUsd: number, now: () => number) {
  return async (route: RouteCandidate, { quotesLeft, remainingMs }: RouteAllowance): Promise<RouteAttempt<HeldJudgement>> => {
    const coin = await exactRouteCoin(kit, facts, route.coin);
    if (coin === null) return { next: commitErrorText("unreadable", null), quotes: 0 };
    if (coin.atoms < route.estimateAtoms) return { next: "Not enough to cover it", quotes: 0 };
    const payment = await prepareLandingPayment(heldRoutedInput(facts, route, now()), coin, need.atoms, kit.quotePayment, now, {
      maxImpactBps: QUICK_COMMIT_MAX_IMPACT_BPS,
      quotesLeft,
      signal: AbortSignal.timeout(Math.min(HOLD_QUOTE_TIMEOUT_MS, remainingMs + HOLD_QUOTE_FLOOR_MS)),
    });
    const { quotes } = payment;
    if ("refusal" in payment) return payment.kind === "sale" ? { stop: payment.refusal, quotes } : { next: payment.refusal, quotes };
    const refreshed = commitFactsAt(facts, now());
    const sale = refreshed.sale ?? payment.input.sale;
    const input = {
      ...payment.input,
      sale: { ...sale, quoteDecimals: payment.input.sale.quoteDecimals },
      viewer: { ...payment.input.viewer, quoteUsd: commitQuoteUsd(sale, refreshed.viewer) },
    };
    const { usd: committedUsd } = commitAmounts(input);
    const paidUsd = (atomsValue(BigInt(payment.quote.amount_in!), coin.decimals) ?? 0) * (coin.price ?? 0);
    const priceRefusal = swapValueRefusal(payment.quote, committedUsd, paidUsd, amountUsd);
    if (priceRefusal !== null) return { next: priceRefusal, quotes };
    return { ok: { facts: refreshed, input, quote: payment.quote, order: { ...payment.order, usd: committedUsd } }, quotes };
  };
}

/** The plan once the wallet's other coins are read, which happens only when the sale's coin is short; null: unreadable. */
async function readHeldPlan(kit: HeldKit, { facts, quote }: HeldFunding, amountUsd: number, nowMs: number): Promise<HeldPayPlan | null> {
  const plan = heldPayPlan(facts, amountUsd, quote, undefined, nowMs);
  if (plan.pay !== "unread") return plan;
  const coins = await readHeldCoins(kit, facts);
  return coins === null ? null : heldPayPlan(facts, amountUsd, quote, coins, nowMs);
}

/**
 * The quote at the release: the commit quote's fresh facts (`quotes.fresh`,
 * joining a read in flight), the sale's own refusals, the coin that pays
 * (`heldPayPlan`) and, for another coin, its swap quote, in the gate's words.
 * Nothing is built or sent here.
 */
export async function judgeHeldBlast(
  kit: HeldKit,
  presaleId: string,
  amountUsd: number,
  nowMs: number | (() => number),
  budgetMs: number = HOLD_RELEASE_BUDGET_MS,
): Promise<HeldRefusal | HeldJudgement> {
  const deadline = Date.now() + budgetMs;
  const unreadable = { refusal: commitErrorText("unreadable", null) };
  const now = typeof nowMs === "number" ? () => nowMs : nowMs;
  const funding = await readHeldQuote(kit, presaleId, now);
  if (!funding) return unreadable;
  const { facts, quote } = funding;
  const saleRefusal = heldSaleRefusal(facts, amountUsd, quote, now());
  if (saleRefusal !== null) return { refusal: saleRefusal };
  const plan = await readHeldPlan(kit, funding, amountUsd, now());
  if (plan === null) return unreadable;
  switch (plan.pay) {
    case "direct": {
      const payment = await prepareCommitPayment(heldDirectInput(facts, quote, plan.atoms, now()), plan.coin, kit.quotePayment, now);
      return "refusal" in payment ? { refusal: payment.refusal } : { facts, input: payment.input, order: payment.order, quote: payment.quote };
    }
    case "routed": {
      // No coin starts its quote with less than the floor left of the release's budget.
      const routed = await firstRoute(plan.routes, routeAttempt(kit, facts, plan.need, amountUsd, now), { maxQuotes: HOLD_ROUTE_QUOTES, budgetMs: Math.max(0, deadline - Date.now() - HOLD_QUOTE_FLOOR_MS) });
      return "ok" in routed ? routed.ok : { refusal: routed.refusal ?? QUOTE_FAILED };
    }
    case "none":
      return { refusal: nothingCoversText(plan.need, plan.most), addFunds: true };
    case "overCap":
      return { refusal: holdOverCapText(plan.limitUsd) };
    default:
      return { refusal: HOLD_VALUE_UNKNOWN };
  }
}

/**
 * There is no confirm screen to catch a wrong price, so the swap's figures
 * are held to the dollars asked: its guaranteed output above them by more
 * than the cap, or below them by more than the route's own costs (impact,
 * fees, slippage) plus the cap, refuses; so does an input worth more, at the
 * wallet's price, than the dollars plus those costs and the cap. With no
 * dollar value for the output there is nothing to check against, so it
 * refuses too.
 */
function swapValueRefusal(quote: SocialTradeQuote, committedUsd: number, paidUsd: number, amountUsd: number): string | null {
  if (!(committedUsd > 0)) return HOLD_VALUE_UNKNOWN;
  const costBps = (quote.price_impact_bps ?? 0) + (quote.fee_bps ?? 0) + (quote.blast_fee_bps ?? 0) + quote.slippage_bps;
  const most = amountUsd * (1 + QUICK_COMMIT_MAX_IMPACT_BPS / 10_000);
  const least = amountUsd * (1 - (costBps + QUICK_COMMIT_MAX_IMPACT_BPS) / 10_000);
  const paidMost = amountUsd * (1 + (costBps + QUICK_COMMIT_MAX_IMPACT_BPS) / 10_000);
  return committedUsd > most || committedUsd < least || paidUsd > paidMost ? HOLD_COIN_PRICE_OFF : null;
}

/**
 * The write: one `kit.send` — the commit dialog's own flow — with the judged
 * amounts, in USDC, an empty why, and the post it came through.
 */
export function sendHeldBlast(
  kit: Pick<CommitKit, "send">,
  judged: HeldJudgement,
  source: Readonly<{ entryId: string | null; through: string | null }> | null,
  onPhase?: (phase: CommitPhase) => void,
): Promise<CommitSendResult> {
  return kit.send(judged.facts, judged.order, { ...(source && { source }), ...(onPhase && { onPhase }) });
}

/** A post's Blast: its sale, and the post as the source. */
export function heldTargetOfItem(item: FeedItem, viewerCallsign: string | null, nowMs = Date.now()): HeldBlastTarget | null {
  const presale = item.presale;
  if (!presale) return null;
  return {
    ...heldTargetOfPresale(presale, nowMs),
    source: () => ({ entryId: item.entry_id, through: sourceThroughName(item, viewerCallsign) }),
  };
}

/** A sale as the feed and Home's live reads carry it (Today on Blast, a post's chip), at `nowMs`: one scheduled to open later does not charge (#588). */
export function heldTargetOfPresale(presale: FeedItemPresale, nowMs = Date.now()): HeldBlastTarget {
  return {
    presaleId: presale.presale_id,
    name: presale.name,
    open: saleLifecycleAt(presale.lifecycle, presale.start_ms, nowMs) === "open",
  };
}

/** The buy as it shows on the sale. Paid by a swap, its amount is in a wallet coin that only calls itself what it says. */
export function heldTrade(sale: Pick<HeldBlastTarget, "presaleId" | "name">, { facts, order, quote }: HeldJudgement): ShownTrade {
  return {
    side: "buy",
    coin: sale.presaleId,
    symbol: sale.name,
    wallet: facts.wallet?.address ?? "",
    amount: `${order.pay} ${order.paymentSymbol ?? order.payWith}`,
    routed: quote !== null,
  };
}

/** No place on the server, so nothing was sent; or its answer got lost, and Sui itself is asked. */
const DELAYED: Partial<Record<CommitPhase, string>> = { waiting: WAITING_IN_LINE, checking: CHECKING_LAST_BUY };

const SHOW_END: Readonly<Record<CommitSendResult["status"], TradeEnd>> = { sent: "confirmed", pending: "unknown", refused: "failed" };

export function useHeldBlast(target: HeldBlastTarget | null, options: HeldBlastOptions = {}): HeldBlast {
  const shellKit = useCommitKit();
  const kit = options.kit === undefined ? shellKit : options.kit;
  const toast = useToast();
  const enabled = kit !== null && kit.signedIn && target !== null && target.open && options.blocked !== true;
  // What the button says while the buy takes longer than usual.
  const [delay, setDelay] = useState<string | null>(null);
  // The quote the release judged, handed to the write that follows it.
  const judged = useRef<HeldJudgement | null>(null);
  // The release's refusal was "no single coin covers it".
  const addFunds = useRef(false);
  // Handlers read the target and kit as they are now, not as they were when the press began.
  const latest = useRef({ kit, target, onSent: options.onSent });
  useEffect(() => {
    latest.current = { kit, target, onSent: options.onSent };
  });

  const charge = useFeelHold({
    enabled,
    tasks: options.tasks,
    availableUsd: () => {
      const { kit: now, target: sale } = latest.current;
      return now && sale ? heldAvailableUsd(now, sale.presaleId, Date.now()) : null;
    },
    saleName: target?.name ?? "",
    onPress: () => {
      const { kit: now, target: sale } = latest.current;
      if (!now || !sale) return;
      // Read only for the interaction, never for every card that renders a Blast button.
      void warmHeldPayment(now, sale.presaleId);
    },
    quote: async (amountUsd) => {
      const { kit: now, target: sale } = latest.current;
      judged.current = null;
      addFunds.current = false;
      if (!now || !sale) return commitErrorText("unreadable", null);
      const judgement = await judgeHeldBlast(now, sale.presaleId, amountUsd, Date.now);
      if ("refusal" in judgement) {
        addFunds.current = judgement.addFunds === true;
        return judgement.refusal;
      }
      judged.current = judgement;
      return null;
    },
    onRefused: (message) => {
      // No single coin covers it: the refusal leads to the deposit.
      const deposit = addFunds.current ? latest.current.kit?.deposit : undefined;
      addFunds.current = false;
      toast(message, { tone: "error", ...(deposit ? { action: { label: "Add funds", onClick: deposit } } : {}) });
    },
    onBlast: async () => {
      const { kit: now, target: sale, onSent } = latest.current;
      const held = judged.current;
      judged.current = null;
      if (!now || !sale || !held || held.facts.sale?.presaleId !== sale.presaleId) throw new Error("nothing judged");
      const show = showTrade(heldTrade(sale, held));
      const result = await sendHeldBlast(now, held, sale.source?.() ?? null, (phase) => setDelay(DELAYED[phase] ?? null)).catch((error: unknown) => {
        show("failed");
        throw error;
      }).finally(() => setDelay(null));
      show(SHOW_END[result.status]);
      // The host played the outcome's sound and toasted a success; a refusal's sentence is ours to show.
      if (result.status === "pending") return;
      if (result.status === "sent") onSent?.(sale.presaleId);
      else if (result.status === "refused" && result.cancelled) toast(result.message ?? "You didn’t confirm it. Nothing was sent.", { tone: "neutral" });
      else toast(result.message ?? "That didn’t go through. Nothing was sent.", { tone: "error" });
    },
  });

  const name = target?.name ?? "";
  const shownUsd = charge.charging ? charge.amountUsd : charge.sendingUsd;
  return useMemo<HeldBlast>(
    () => ({
      holdProps: enabled ? charge.holdProps : {},
      charging: charge.charging,
      blasting: charge.blasting,
      label: (own) => {
        if (delay) return delay;
        return shownUsd === null ? own : holdLabel(shownUsd, usd);
      },
      ariaLabel: delay || shownUsd === null ? undefined : holdAriaLabel(shownUsd, name, usd),
      className: charge.chargeClassName,
      style: charge.chargeStyle,
      chargeLevel: charge.charging ? charge.level : undefined,
    }),
    [charge.blasting, charge.chargeClassName, charge.chargeStyle, charge.charging, charge.level, charge.holdProps, delay, enabled, name, shownUsd],
  );
}
