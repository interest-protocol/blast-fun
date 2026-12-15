import type { QueryClient } from "@tanstack/react-query";
import { launchOwnSui, launchQuote, toAtomic, type LaunchIssue } from "@blast/core/modules/social/launch/model.ts";
import { INITIAL_LAUNCH_GAS_RESERVE_MIST, launchPostQuantumTermsSchema } from "@blast/core/web/contracts/launch.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { roundedShortfall } from "./launch-funding";
import { useWalletCoinBalance, walletCoinBalanceQuery, type WalletCoinBalance } from "../coins/use-wallet-coin-balance";
import { amountsPending, issuesOf, validFirstBuy, selectedPostQuantum, visibleIssues, type LaunchState } from "./launch-store";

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
    || (quantum && !launchPostQuantumTermsSchema.safeParse(quantum).success)) return null;

  const paymentState = state.stored?.payment_state;
  const worker = paymentState === "paid" || paymentState === "refunding" || paymentState === "refunded"
    ? 0n : BigInt(quantum?.fee_mist ?? 0);
  const fee = BigInt(rules.creation_fee) + worker;
  const minimum = Boolean(quantum || (state.publishing && (state.receipt?.coinPublished || state.stored?.coin_published)));
  const gas = minimum ? MIN_GAS_BUDGET_MIST : INITIAL_LAUNCH_GAS_RESERVE_MIST;
  // A malformed edit must not discount the base fee or hide a known shortfall.
  const valid = validFirstBuy(draft);
  const buy = valid ? toAtomic(draft.first_buy, quote.decimals) : 0n;
  const own = valid ? launchOwnSui(draft, rules) + worker : fee;
  const required = own + gas;
  if (required > 2n ** 64n - 1n) return null;
  const separate = buy > 0n && quote.quote_type !== SUI_COIN_TYPE;
  return { fee, minimum, gas, buy, quote, separate, own, required, valid, worker };
}

function shortfallText(atoms: bigint, decimals: number, symbol: string) {
  return `Add ${roundedShortfall(atoms, decimals)} ${symbol} to continue.`;
}

type Costs = ReturnType<typeof launchCosts>;
export type LaunchPayment = ReturnType<typeof launchPayment>;

function paymentShortfall(costs: Costs, available: bigint | null, other: bigint | null) {
  if (!costs) return null;
  if (available !== null && available < costs.required) return shortfallText(costs.required - available, 9, "SUI");
  if (other !== null && other < costs.buy) return shortfallText(costs.buy - other, costs.quote.decimals, costs.quote.symbol);
  return null;
}

function launchPayment(state: LaunchState, issues: readonly LaunchIssue[], costs: Costs, sui: WalletCoinBalance, quote: WalletCoinBalance) {
  const balances = costs?.separate ? [sui, quote] : [sui];
  const failed = balances.find((b): b is Extract<WalletCoinBalance, { status: "unavailable" }> => b.status === "unavailable" && !b.retrying);
  const restoring = Boolean(state.publishing && state.stored?.publishing && state.selfAddress && !state.publishedLaunchId && state.receipt === undefined);
  const loading = restoring || balances.some(b => b.status === "loading" || (b.status === "unavailable" && b.retrying));
  const available = sui.status === "ready" ? sui.atoms : null;
  const other = costs?.separate && quote.status === "ready" ? quote.atoms : null;
  const shortfall = restoring || state.stored?.payment_state === "waiting" ? null : paymentShortfall(costs, available, other);
  const busy = state.sheetOpen && !state.publishError;
  const wrongWallet = Boolean(state.publishing && state.stored?.launch_progress && state.selfAddress !== state.stored.launch_progress.creator);
  const active = Boolean(!busy && !wrongWallet && !state.receiptError && state.phase === "ready" && state.context.publish.available && state.accountId && state.draftId
    && state.selfAddress && state.networkFees === "wallet" && !state.publishedLaunchId
    && !state.saveConflict && !state.staleDraft && !state.reopening && !state.checkingDraftEdit);
  const finish = active && state.publishing && !!state.receipt?.launchId;
  const ready = Boolean(active && state.stored?.payment_state !== "refunded" && state.stored?.payment_state !== "refunding" && !finish && costs && !failed && !loading && !shortfall
    && !state.pendingReset && !state.pendingImages
    && !state.logoPreview && !state.coverPreview && !state.logoFailed);
  // An incomplete draft can reveal its errors, but can never reach signing.
  const canReview = ready && !state.publishing && visibleIssues(state, issues).length > 0;
  const eligible = Boolean(ready && costs?.valid && !amountsPending(state) && state.logoUrl && issues.length === 0);
  return { costs, available, other, shortfall, failed, loading, canReview, eligible, busy, finish, restoring, wrongWallet };
}

export function checksSigner(state: LaunchState) {
  return state.networkFees === "wallet" && state.phase === "ready" && !state.reopening && !state.publishedLaunchId;
}

export function useLaunchPayment(state: LaunchState, issues: readonly LaunchIssue[]) {
  const costs = launchCosts(state);
  const check = checksSigner(state);
  const sui = useWalletCoinBalance(state.selfAddress, SUI_COIN_TYPE, check);
  const quote = useWalletCoinBalance(state.selfAddress, state.draft.quote_type, check && !!costs?.separate);
  return launchPayment(state, issues, costs, sui, quote);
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
