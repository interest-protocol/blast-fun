import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { launchCreatorFeeRecipient, launchOwnSui, launchQuote, toAtomic, type LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import { INITIAL_LAUNCH_GAS_RESERVE_MIST, launchPostQuantumTermsSchema, type LaunchPublishStepKind } from "@blast/core/web/contracts/launch.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { diagnosticMessage, publicErrorMessage, splitDiagnostic } from "#web/lib/errors.ts";
import { addFundsText } from "./launch-funding";
import { useWalletCoinBalance, walletCoinBalanceQuery, type WalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { walletCoinViews, type WalletCoinView } from "../coins/coin-model";
import { walletQuery } from "../queries";
import { useSocialViewer } from "../SignInGate";
import { useQuoteUsd } from "../prices/use-quote-usd";
import { requestTradeQuote, tradeQuoteReader } from "../trades/trades-client";
import type { TradeQuoteRead } from "../trade/trade-quotes";
import { planLaunchPay, reviewedDrift, SUI_PAY_COIN, withExactBalances, type LaunchPayPlan, type LaunchPayRefusal, type PayCoin } from "./launch-pay-plan";
import { amountsPending, issuesOf, creationFeeOf, launchStore, validFirstBuy, matchesStoredDraft, selectedPostQuantum, type ConfirmedLaunch, type LaunchAgreement, type LaunchState, type PressedFor, type PressedRoute } from "./launch-store";
import { parseSocialResponse } from "#web/components/social/social-api.ts";

// The worker pays only for publishing. Registration may already be done.
// create_launch always needs at least the minimum Sui gas budget. The actual
// budgets are checked again against each built transaction before signing.
const MIN_GAS_BUDGET_MIST = 2_000n;

export function launchCosts(state: LaunchState) {
  const { rules, draft } = state;
  const quantum = selectedPostQuantum(state);
  const quote = launchQuote(draft);
  if (!rules || !quote || !rules.quotes.includes(draft.quote_type) || !/^(0|[1-9]\d{0,19})$/.test(rules.creation_fee)
    || (state.selectPostQuantum && !state.publishing && !quantum)
    || (quantum && !parseSocialResponse(launchPostQuantumTermsSchema, quantum))) return null;

  const paymentState = state.stored?.payment_state;
  const worker = paymentState === "paid" || paymentState === "refunding" || paymentState === "refunded"
    ? 0n : BigInt(quantum?.fee_mist ?? 0);
  const creationFee = creationFeeOf(state);
  const fee = creationFee + worker;
  const minimum = Boolean(quantum || (state.publishing && (state.receipt?.coinPublished || state.stored?.coin_published)));
  const gas = minimum ? MIN_GAS_BUDGET_MIST : INITIAL_LAUNCH_GAS_RESERVE_MIST;
  // A malformed edit must not discount the base fee or hide a known shortfall.
  const valid = validFirstBuy(draft);
  const buy = valid ? toAtomic(draft.first_buy, quote.decimals) : 0n;
  const own = valid ? launchOwnSui(draft, { ...rules, creation_fee: creationFee.toString() }) + worker : fee;
  const required = own + gas;
  if (required > 2n ** 64n - 1n) return null;
  const separate = buy > 0n && quote.quote_type !== SUI_COIN_TYPE;
  return { fee, minimum, gas, buy, quote, separate, own, required, valid, worker };
}

type Costs = ReturnType<typeof launchCosts>;
export type LaunchPayment = ReturnType<typeof launchPayment>;

/** The SUI a routed step keeps for gas: the review's reserve before the coin exists, the minimum budget after. */
export function routedStepGas(step: Extract<LaunchPublishStepKind, "publish_coin" | "create_launch">, costs: NonNullable<Costs>): bigint {
  return step === "publish_coin" ? costs.gas : MIN_GAS_BUDGET_MIST;
}

/** The draft's quote coin as a payment names it. */
export function quotePayCoin(costs: NonNullable<Costs>): PayCoin {
  return { coinType: costs.quote.quote_type, symbol: costs.quote.symbol, decimals: costs.quote.decimals };
}

/**
 * Whether a short payment may be paid from another coin: only from the account's Blast wallet,
 * never on the post-quantum path, and never with creator fees going to an X account (the server
 * needs that launch's digest, so it refuses a swap, `wallet_fee_needs_digest`). Every other launch
 * keeps "Add X SUI to continue".
 */
export function launchRoutes(state: LaunchState): boolean {
  const toX = launchCreatorFeeRecipient(state.draft).kind === "x" || (state.stored ? launchCreatorFeeRecipient(state.stored.draft).kind === "x" : false);
  return state.walletSigner === "privy" && !selectedPostQuantum(state) && !toX;
}

/** What a press with these costs is made for; null until the draft, wallet, rules and costs are known. */
function pressFor(state: LaunchState, costs: Costs): PressedFor | null {
  if (!state.draftId || !state.selfAddress || !state.rules || !costs) return null;
  return { draftId: state.draftId, selfAddress: state.selfAddress, quoteType: state.draft.quote_type, creationFee: state.rules.creation_fee, buy: String(costs.buy) };
}

/** The plan a press swaps with, kept from the press on: a resume is held to its figures, never to a newer quote. */
export function pressedFor(state: LaunchState, plan: LaunchPayPlan | null, costs: Costs): PressedRoute | undefined {
  const made = plan && pressFor(state, costs);
  return made ? { plan, for: made } : undefined;
}

/**
 * The last press's plan, while it still fits: the same draft, wallet, quote coin, creation fee and
 * first buy, on a launch that may still swap. Any change (an unlock and edit, another draft, an X
 * fee recipient) leaves it behind.
 */
function heldPress(state: LaunchState, costs: Costs): LaunchPayPlan | null {
  const pin = state.pressedRoute;
  if (!pin || !launchRoutes(state)) return null;
  const now = pressFor(state, costs);
  if (!now) return null;
  const same = (Object.keys(now) as (keyof PressedFor)[]).every((field) => now[field] === pin.for[field]);
  return same ? pin.plan : null;
}

/**
 * The plan a press holds its fresh quotes to: the one the last press used while it fits, else the
 * card's review. Null when nothing is swapped, or when this launch may not swap at all.
 */
export function reviewedRouteOf(state: LaunchState, routed: LaunchPayPlan | null, costs: Costs): LaunchPayPlan | null {
  if (!launchRoutes(state)) return null;
  return heldPress(state, costs) ?? (routed?.routes.length ? routed : null);
}

/** What a press on this launch agrees to. */
export function confirmedLaunch(state: LaunchState, payment: Pick<LaunchPayment, "routed" | "costs">): ConfirmedLaunch {
  const { selfAddress, draft, logoUrl, cover, rules, stored, context, selectPostQuantum, publishing } = state;
  return { selfAddress, draft, logoUrl, cover, rules, stored, context, selectPostQuantum, publishing, route: reviewedRouteOf(state, payment.routed, payment.costs) };
}

/** Whether the launch would now send other settings, pictures or prices, or from another wallet, than the one agreed to. */
export function changedSince(agreed: LaunchAgreement, now: LaunchAgreement): boolean {
  const before = selectedPostQuantum(agreed);
  const after = selectedPostQuantum(now);
  return agreed.selfAddress !== now.selfAddress || agreed.logoUrl !== now.logoUrl || agreed.cover?.url !== now.cover?.url
    || before?.worker !== after?.worker || before?.fee_mist !== after?.fee_mist || creationFeeOf(agreed) !== creationFeeOf(now)
    || !matchesStoredDraft(agreed.draft, now.draft);
}

/** Whether a paused launch would now send something the creator has not read. Saving a launch that is already on chain signs nothing. */
export function needsReview(state: LaunchState, payment: Pick<LaunchPayment, "routed" | "costs" | "finish"> | undefined): boolean {
  if (payment?.finish) return false;
  const { confirmed } = state;
  if (state.reviewAgain || !confirmed) return Boolean(state.reviewAgain);
  // Without its wallet a paused launch has no button to press.
  if (!state.selfAddress) return false;
  return changedSince(confirmed, state) || (payment !== undefined && confirmed.route !== reviewedRouteOf(state, payment.routed, payment.costs));
}

/**
 * Whether a paused launch is quoted now over 3% dearer than its press: the creator reviews again.
 * Never while a press is on its way (its own quotes decide).
 */
export function pressedDrift(state: LaunchState, plan: LaunchPayPlan, costs: Costs): boolean {
  if (!state.publishing || (state.sheetOpen && !state.publishError)) return false;
  const pressed = heldPress(state, costs);
  return Boolean(pressed && reviewedDrift(plan, pressed));
}

/** A card refusal: its words without "Nothing was sent." (nothing was pressed), with a code line. */
export function cardRefusal(result: LaunchPayRefusal): LaunchPayRefusal {
  const code = result.action === "fund" ? "insufficient_balance" : result.action === "retry" ? "service_unavailable" : "price_moved";
  const words = (text: string) => diagnosticMessage(text.replace(/ Nothing was sent\./g, ""), { code });
  return { ...result, refusal: words(result.refusal), ...(result.why && { why: words(result.why) }) };
}

/** What a review's plan was made for: the wallet, the amounts, and the exact balances of the coins they need. */
export function payRouteBase(state: LaunchState, costs: Costs, available: bigint | null, other: bigint | null): string | null {
  if (!costs || !state.rules || !state.selfAddress || available === null || (costs.separate && other === null)) return null;
  return JSON.stringify([state.selfAddress, costs.quote.quote_type, state.rules.creation_fee, String(costs.buy), String(costs.gas), String(available), other === null ? null : String(other)]);
}

function restoringOf(state: LaunchState) {
  return Boolean(state.publishing && state.stored?.publishing && state.selfAddress && !state.publishedLaunchId && state.receipt === undefined);
}

/** "Add X", or null when the wallet covers every payment in its own coins. */
function directShortfall(state: LaunchState, costs: Costs, available: bigint | null, other: bigint | null) {
  return restoringOf(state) || state.stored?.payment_state === "waiting" ? null : paymentShortfall(costs, available, other);
}

type RouteView = Readonly<{ status: "loading" }> | Readonly<{ status: "ready"; plan: LaunchPayPlan }> | Readonly<{ status: "refused" } & LaunchPayRefusal>;

/** The review's plan, only while it is for these amounts and balances. */
function routeView(state: LaunchState, costs: Costs, available: bigint | null, other: bigint | null): RouteView {
  const base = payRouteBase(state, costs, available, other);
  const stored = state.payRoute;
  return base === null || !stored || stored.base !== base ? { status: "loading" } : stored;
}

/** The refusal in words that give no hidden balance away; its code stays. */
function balanceSafeWhy(route: RouteView): string | null {
  if (route.status !== "refused") return null;
  if (route.action === "retry") return route.refusal;
  return route.why ?? `No swap covers this launch. ${splitDiagnostic(route.refusal).detail ?? ""}`.trim();
}

function paymentShortfall(costs: Costs, available: bigint | null, other: bigint | null) {
  if (!costs) return null;
  if (available !== null && available < costs.required) return addFundsText(costs.required - available, 9, "SUI");
  if (other !== null && other < costs.buy) return addFundsText(costs.buy - other, costs.quote.decimals, costs.quote.symbol);
  return null;
}

/** The full wallet read behind the plan failed: why, and the read again. */
type WalletFailure = Readonly<{ why: string; retry: () => void }>;

/** What the wallet is short of, or for a Blast wallet the review's swaps instead, and why no swap covers it. */
function routedPayment(state: LaunchState, costs: Costs, available: bigint | null, other: bigint | null, walletFailure: WalletFailure | null) {
  const direct = directShortfall(state, costs, available, other);
  const none = { short: direct, refusal: null, refusalWhy: null, routed: null, routeRetry: null, quoting: false };
  // A Blast wallet short of a payment pays it from another coin once the review's quotes answer.
  if (direct === null || !launchRoutes(state)) return none;
  const route = routeView(state, costs, available, other);
  if (route.status === "loading" && walletFailure) return { ...none, refusal: walletFailure.why, refusalWhy: walletFailure.why, routeRetry: walletFailure.retry };
  return {
    // The plan may ask for less than the direct payment: a swap covers the rest.
    short: route.status === "refused" ? route.add ?? direct : null,
    refusal: route.status === "refused" ? route.refusal : null,
    refusalWhy: balanceSafeWhy(route),
    routed: route.status === "ready" ? route.plan : null,
    routeRetry: route.status === "refused" && route.action === "retry" ? () => launchStore.set({ payRoute: undefined }) : null,
    quoting: route.status === "loading",
  };
}

function launchPayment(state: LaunchState, issues: readonly LaunchIssue[], costs: Costs, sui: WalletCoinBalance, quote: WalletCoinBalance, walletFailure: WalletFailure | null = null) {
  const balances = costs?.separate ? [sui, quote] : [sui];
  const failed = balances.find((b): b is Extract<WalletCoinBalance, { status: "unavailable" }> => b.status === "unavailable" && !b.retrying);
  const restoring = restoringOf(state);
  const available = sui.status === "ready" ? sui.atoms : null;
  const other = costs?.separate && quote.status === "ready" ? quote.atoms : null;
  const { short, refusal, refusalWhy, routed, routeRetry, quoting } = routedPayment(state, costs, available, other, walletFailure);
  const loading = restoring || quoting || balances.some(b => b.status === "loading" || (b.status === "unavailable" && b.retrying));
  const busy = state.sheetOpen && !state.publishError;
  const wrongWallet = Boolean(state.publishing && state.stored?.launch_progress && state.selfAddress !== state.stored.launch_progress.creator);
  const active = Boolean(!busy && !wrongWallet && !state.receiptError && state.phase === "ready" && state.context.publish.available && state.accountId && state.draftId
    && state.selfAddress && state.networkFees === "wallet" && !state.publishedLaunchId
    && !state.saveConflict && !state.staleDraft && !state.reopening && !state.checkingDraftEdit);
  const finish = active && state.publishing && !!state.receipt?.launchId;
  const ready = Boolean(active && state.stored?.payment_state !== "refunded" && state.stored?.payment_state !== "refunding" && !finish && costs && !failed && !loading && !short
    && !state.pendingReset && !state.pendingImages
    && !state.logoPreview && !state.coverPreview && !state.coverRemoving && !state.logoFailed);
  const eligible = Boolean(ready && costs?.valid && !amountsPending(state) && state.logoUrl && issues.length === 0);
  return { costs, available, other, short, refusal, refusalWhy, failed, loading, eligible, busy, finish, restoring, wrongWallet, routed, routeRetry, quoting };
}

export function checksSigner(state: LaunchState) {
  return state.networkFees === "wallet" && state.phase === "ready" && !state.reopening && !state.publishedLaunchId;
}

export function useLaunchPayment(state: LaunchState, issues: readonly LaunchIssue[]) {
  const costs = launchCosts(state);
  const check = checksSigner(state);
  const sui = useWalletCoinBalance(state.selfAddress, SUI_COIN_TYPE, check);
  const quote = useWalletCoinBalance(state.selfAddress, state.draft.quote_type, check && !!costs?.separate);
  const walletFailure = useLaunchPayRoute(state, costs, sui, quote, check);
  return launchPayment(state, issues, costs, sui, quote, walletFailure);
}

/** How long the review waits for amounts and balances to settle before it quotes. */
const PLAN_DEBOUNCE_MS = 400;
const noToken = async () => null;
const QUOTE_FAILED: LaunchPayRefusal = { refusal: "Couldn’t get a swap quote.", action: "retry" };

/**
 * The review's plan for a Blast wallet short of a payment: the full wallet read (every coin, with
 * prices for ranking) and one quote per payment, at most two after a near miss, once the amounts
 * and balances settle. It is not refreshed while it is on screen: a press quotes again and holds
 * the new figures to these. Returns the wallet read when it failed: no plan comes without it.
 */
function useLaunchPayRoute(state: LaunchState, costs: Costs, sui: WalletCoinBalance, quote: WalletCoinBalance, check: boolean): WalletFailure | null {
  const { available, other, base } = payRouteAsk(state, costs, sui, quote, check);
  const { getAccessToken } = useSocialViewer();
  const client = useAppQueryClient();
  const wallet = useQuery({ ...walletQuery(getAccessToken ?? noToken), enabled: base !== null && !!getAccessToken }, client);
  const quoteUsd = Number(useQuoteUsd(base !== null ? state.draft.quote_type : null));
  const coins = useMemo(() => (wallet.data?.coins && wallet.data.address === state.selfAddress ? walletCoinViews(wallet.data) : null), [wallet.data, state.selfAddress]);
  const key = payRouteKey(base, coins);
  const wantsPlan = planWanted(state, key);
  const latest = useRef({ state, costs, coins, available, other, quoteUsd, getAccessToken });
  useEffect(() => {
    latest.current = { state, costs, coins, available, other, quoteUsd, getAccessToken };
  });
  useEffect(() => {
    if (!wantsPlan || key === null || base === null) return;
    const controller = new AbortController();
    launchStore.set({ payRoute: { base, key, status: "loading" } });
    const timer = setTimeout(() => planPayRoute(base, key, latest.current, controller.signal), PLAN_DEBOUNCE_MS);
    // Another key, a press, an answer or unmounting: the pending plan stops, and never stays loading.
    return () => {
      clearTimeout(timer);
      controller.abort();
      const stored = launchStore.get().payRoute;
      if (stored?.key === key && stored.status === "loading") launchStore.set({ payRoute: undefined });
    };
  }, [key, base, wantsPlan]);
  // A wallet the server could not read also answers, without its coins.
  const settled = wallet.isError || wallet.data !== undefined;
  if (base === null || coins !== null || !settled || wallet.isFetching) return null;
  return { why: publicErrorMessage(wallet.error, "Couldn’t read your wallet.", "service_unavailable"), retry: () => { void wallet.refetch(); } };
}

/** The balances a review's plan reads, and what it is made for: null when no plan is wanted. */
function payRouteAsk(state: LaunchState, costs: Costs, sui: WalletCoinBalance, quote: WalletCoinBalance, check: boolean) {
  const available = sui.status === "ready" ? sui.atoms : null;
  const other = costs?.separate && quote.status === "ready" ? quote.atoms : null;
  // A launch on its way holds the quotes its press made; the card quotes again only once it stops.
  const pressing = state.sheetOpen && !state.publishError;
  const wanted = check && !pressing && launchRoutes(state) && directShortfall(state, costs, available, other) !== null;
  return { available, other, base: wanted ? payRouteBase(state, costs, available, other) : null };
}

/** The plan's key: what it is made for, and every coin the wallet holds. */
function payRouteKey(base: string | null, coins: readonly WalletCoinView[] | null): string | null {
  return base !== null && coins ? JSON.stringify([base, coins.map((coin) => `${coin.coinType}:${coin.atoms}`).sort()]) : null;
}

/** A plan is wanted until this key's answer arrives: its own "loading" never ends the request. */
function planWanted(state: LaunchState, key: string | null): boolean {
  return key !== null && (state.payRoute?.key !== key || state.payRoute.status === "loading");
}

type PlanInputs = Readonly<{
  state: LaunchState; costs: Costs; coins: readonly WalletCoinView[] | null; available: bigint | null; other: bigint | null;
  quoteUsd: number; getAccessToken: ReturnType<typeof useSocialViewer>["getAccessToken"];
}>;

/**
 * Plans the review's payment for `key` from the latest inputs. The abort signal is the only staleness guard:
 * every real invalidation (key change, press, unmount) aborts through the effect's cleanup, and an outside
 * clear of `payRoute` mid-load ("Review again") must still receive this answer, or the card stays loading.
 */
function planPayRoute(base: string, key: string, inputs: PlanInputs, signal: AbortSignal): void {
  const { costs, coins, available, other, quoteUsd, getAccessToken, state } = inputs;
  if (!costs || !coins || available === null || !state.rules || !getAccessToken) {
    // Nothing to quote with yet: a refusal the creator can retry, never a plan left loading.
    if (!signal.aborted) launchStore.set({ payRoute: { base, key, status: "refused", ...cardRefusal(QUOTE_FAILED) } });
    return;
  }
  const quoteCoin = quotePayCoin(costs);
  const read: TradeQuoteRead = tradeQuoteReader((body, signal) => requestTradeQuote({ getAccessToken, signal }, body));
  void planLaunchPay({
    coins: withExactBalances(coins, [{ coin: SUI_PAY_COIN, atoms: available }, ...(other === null ? [] : [{ coin: quoteCoin, atoms: other }])]),
    quoteCoin, fee: BigInt(state.rules.creation_fee), buy: costs.buy, gas: costs.gas,
    prices: { quote: quoteUsd > 0 ? quoteUsd : null }, read, signal,
  }).catch((): LaunchPayRefusal => QUOTE_FAILED).then((result) => {
    if (signal.aborted) return;
    if (!("plan" in result)) {
      launchStore.set({ payRoute: { base, key, status: "refused", ...cardRefusal(result) } });
      return;
    }
    // A resumed launch quoted over 3% off its press goes back to the figures before it goes on.
    launchStore.set({ payRoute: { base, key, status: "ready", plan: result.plan }, ...(pressedDrift(launchStore.get(), result.plan, costs) ? { reviewAgain: true } : {}) });
  });
}

// React may not have painted a query invalidation or editor change yet.
export function currentLaunchPayment(state: LaunchState, client: QueryClient) {
  const read = (type: string): WalletCoinBalance => {
    const key = walletCoinBalanceQuery(state.selfAddress ?? "", type, async () => null).queryKey;
    const entry = client.getQueryState(key);
    return entry?.status === "success" && entry.data && !entry.isInvalidated && entry.fetchStatus === "idle"
      ? { status: "ready", atoms: entry.data.atoms } : { status: "loading" };
  };
  const costs = launchCosts(state);
  const sui = read(SUI_COIN_TYPE);
  return launchPayment(state, issuesOf(state), costs, sui, costs?.separate ? read(state.draft.quote_type) : sui);
}
