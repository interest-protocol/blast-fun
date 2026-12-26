"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { CREATE_QUOTE_TYPE, quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { CreatorEarning } from "@blast/core/web/contracts/creator-earnings.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { creatorCapsHref } from "#web/components/blast-ui/blocks/profile/creator-caps.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { useUnlocks } from "#web/components/vesting/use-unlocks.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import type { WalletLaunchReward } from "#web/modules/launchpad-contract/browser-rewards.ts";
import { usePresaleClaims } from "../claim/ClaimButton.tsx";
import { projectClaimPosition } from "../claim/claim-projection.ts";
import { claimCanRetry, creatorCapsClaimTarget } from "../claim/claims.ts";
import { watchClaimSettlement } from "../claim/claim-settlement.ts";
import { quoteTypeOf } from "../creator-earnings/earning-claims.ts";
import { useCreatorEarnings } from "../creator-earnings/use-creator-earnings.ts";
import { useShellClaimPath } from "../feed-ui/shell-bridge.tsx";
import { readLaunchFeesPage } from "../launch-rewards/launch-rewards-client.ts";
import { useWalletPages } from "../launch-rewards/use-wallet-pages.ts";
import { useCreatorCapNotices } from "../notifications/creator-cap-notices.ts";
import { priceQuery } from "../prices/price-client.ts";
import { useMePresales } from "../profile/use-profile-data.ts";
import { allocationToDo, capsToDo, earningToDo, feeToDo, largestFirst, presaleToDo, unlockToDo, type RateOf } from "./claims-to-do.ts";
import { uniqueItems, type ToDo } from "./signals-model.ts";

const rateInterval = (query: Parameters<typeof pollInterval>[1]) => pollInterval(PORTFOLIO_PRICE_MAX_AGE_MS / 2, query);

/** Dollars per coin for what a claim pays, read again as every other rate on the site is. `pending` until each was asked once. */
export function useRates(types: readonly (string | null | undefined)[]): Readonly<{ rateOf: RateOf; pending: boolean }> {
  const known = [...new Set(types.flatMap(type => type ? [quotePriceType(type)] : []))].filter(type => type !== CREATE_QUOTE_TYPE);
  const reads = useQueries({ queries: known.map(id => ({ ...priceQuery({ kind: "coin", id, window: "1h" }), refetchInterval: rateInterval })) }, useAppQueryClient());
  const rates = new Map(known.map((type, index) => [type, Number(reads[index]?.data?.price_usd ?? 0)]));
  const rateOf: RateOf = type => {
    if (!type) return null;
    const id = quotePriceType(type);
    return id === CREATE_QUOTE_TYPE ? 1 : rates.get(id) || null;
  };
  return { rateOf, pending: reads.some(read => read.isPending) };
}

const noRate: RateOf = () => null;
const launchId = (row: Readonly<{ launchId: string }>) => row.launchId;

/** The wallet a launch's unclaimed caps go to, or null when they are not the reader's to claim. */
type CapsOf = (row: WalletLaunchReward) => string | null;

/** The fees there are to claim, with the price of each coin they and the unlocks pay. An empty one has no row, so its price is not read. */
function usePricedClaims(earnings: readonly CreatorEarning[], fees: readonly WalletLaunchReward[], unlocks: readonly DirectoryRow[], capsOf: CapsOf) {
  const earned = earnings.filter(row => earningToDo(row, noRate).length);
  const owed = fees.filter(row => feeToDo(row, noRate, capsOf(row)).length);
  const { rateOf, pending } = useRates([
    ...earned.map(row => quoteTypeOf(row.quote_symbol)), ...owed.map(({ quote }) => quote), ...unlocks.map(row => row.coin_type),
  ]);
  // Two claims of a kind stand in the order of their dollars, and a row never moves once it is shown. One launch can have two.
  const claims = [...owed.flatMap(row => feeToDo(row, noRate, capsOf(row))), ...earned.flatMap(row => earningToDo(row, noRate))];
  return { earned, owed, rateOf, unordered: pending && (claims.length > 1 || unlocks.length > 1) };
}

/** Reads the wallet's fees again once a claim on one of its launches answers: the indexer decides what is left. */
function useFeesAfterClaims(claims: Claims, launches: readonly WalletLaunchReward[], coins: readonly Readonly<{ launchId: string }>[], refresh: () => void) {
  const [listed, setListed] = useState<readonly string[]>([]);
  const known = new Set(listed);
  const added = [...new Set([...launches, ...coins].map(launchId))].filter(id => !known.has(id));
  if (added.length) setListed([...listed, ...added]);
  const landed = [
    ...listed.map(id => creatorCapsClaimTarget({ launchId: id, name: "" }).key),
    ...launches.flatMap(row => feeToDo(row, noRate)).map(({ key }) => key),
  ].filter(key => claims.view(key).state === "done").join("|");
  const again = useEffectEvent(refresh);
  useEffect(() => {
    if (!landed) return undefined;
    again();
    return watchClaimSettlement(() => again());
  }, [landed]);
}

type Reads = Readonly<{
  claims: Claims; fees: ReturnType<typeof useWalletPages<WalletLaunchReward>>; presales: ReturnType<typeof useMePresales>;
  earnings: ReturnType<typeof useCreatorEarnings>; caps: ReturnType<typeof useCreatorCapNotices>; unlocks: ReturnType<typeof useUnlocks>;
}>;

/** How to ask again for each read that did not answer. */
function failedReads({ claims, fees, presales, earnings, caps, unlocks }: Reads): readonly (() => void)[] {
  return [
    { failed: claims.walletFailed, retry: () => claims.retryWallet?.() },
    { failed: fees.state.status === "error", retry: fees.retry },
    { failed: fees.state.status === "ready" && fees.state.failed !== null, retry: fees.more },
    { failed: presales.status === "error", retry: () => void presales.retry() },
    { failed: earnings.status === "error" || earnings.refreshFailed, retry: earnings.retry },
    caps, unlocks,
  ].flatMap(({ failed, retry }) => failed ? [retry] : []);
}

/** Reads the next page of every list that has one. */
function morePages({ fees, earnings, caps }: Pick<Reads, "fees" | "earnings" | "caps">) {
  const more = [...(fees.state.next ? [fees.more] : []), ...(earnings.more ? [earnings.loadMore] : []), ...(caps.more ? [caps.more] : [])];
  return {
    more: more.length ? () => { for (const next of more) next(); } : null,
    loadingMore: fees.state.loadingMore || earnings.loadingMore || caps.loadingMore,
  };
}

/** Everything the account can claim now: fees first, then presales, creator rights and unlocks. */
export function useClaimsToDo(account: Readonly<{ account_id: string; callsign: string }> | null, now: number) {
  const active = account !== null;
  const claims = usePresaleClaims(useShellClaimPath(), { toastRefusals: true });
  const { wallet } = claims;
  const [market] = useState(() => browserMarketDependencies(null));
  const earnings = useCreatorEarnings(active);
  const fees = useWalletPages(readLaunchFeesPage, launchId, wallet ?? "", market, active && wallet !== null);
  const presales = useMePresales(active && wallet !== null, true, wallet ?? undefined);
  const caps = useCreatorCapNotices(account?.account_id ?? null, true);
  const unlocks = useUnlocks();
  const waiting = new Set(caps.coins.map(launchId));
  const capsOf: CapsOf = row => waiting.has(row.launchId) ? wallet : null;
  const { earned, owed, rateOf, unordered } = usePricedClaims(earnings.earnings, fees.state.rows, unlocks.rows, capsOf);
  useFeesAfterClaims(claims, fees.state.rows, caps.coins, fees.refresh);
  if (!active) return { rows: [], rights: [], claims, rateOf, pending: true, failed: false, retry: () => undefined, more: null, loadingMore: false };

  const positions = presales.status === "ready" ? presales.value.positions : [];
  const all = uniqueItems([
    ...largestFirst([...owed.flatMap(row => feeToDo(row, rateOf, capsOf(row))), ...earned.flatMap(row => earningToDo(row, rateOf))]),
    ...largestFirst(positions.flatMap(position => presaleToDo(projectClaimPosition(position, claims), now))),
    // A launch with fees has its row above: the same press claims its rights.
    ...caps.coins.map(row => capsToDo(row, caps.setup ? null : wallet, creatorCapsHref(account.callsign))),
    ...earnings.vestings.flatMap(allocationToDo),
    ...largestFirst(unlocks.rows.map(row => unlockToDo(row, unlocks.now, rateOf))),
  ]);
  const rows = all.filter(({ act }) => act.kind !== "claim" || (claims.available && claims.supports(act.target.kind) && claimView(claims, act.target).state !== "done"));
  const withFees = new Set(owed.map(row => creatorCapsClaimTarget({ launchId: row.launchId, name: "" }).key));
  const rightKeys = new Set(caps.coins.map(row => creatorCapsClaimTarget({ launchId: row.launchId, name: "" }).key).filter(key => !withFees.has(key)));
  const walletReads = wallet !== null && (fees.state.status === "loading" || presales.status === "loading");
  const retries = failedReads({ claims, fees, presales, earnings, caps, unlocks });
  return {
    rows, claims, rateOf,
    /** Those of `rows` that pay nothing yet: a new launch's creator rights. */
    rights: rows.filter(({ key }) => rightKeys.has(key)),
    pending: claims.walletPending || walletReads || earnings.status === "loading" || caps.pending || unlocks.pending || unordered,
    /** A read did not answer, so there may be more to claim than the rows say. */
    failed: retries.length > 0,
    retry: () => { for (const again of retries) again(); },
    ...morePages({ fees, earnings, caps }),
  };
}

type Claims = ReturnType<typeof usePresaleClaims>;
type Target = Extract<ToDo["act"], { kind: "claim" }>["target"];
/** Where one claim stands, as every claim button on the site reads it. */
export const claimView = (claims: Claims, target: Target) => claims.view(target.key, target.vesting?.claimed, target.collection?.received);

/** The one word on a claim's button. A sent claim is never pressed again: its transaction may still land. */
export function claimWord(view: ReturnType<typeof claimView>): "Claim" | "Claimed" | "Try again" | "Sent" {
  if (view.state === "done") return "Claimed";
  if (view.state !== "failed") return "Claim";
  if (view.digest) return "Sent";
  return claimCanRetry(view) ? "Try again" : "Claim";
}
