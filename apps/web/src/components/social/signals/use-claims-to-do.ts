"use client";

import { useState } from "react";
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
import { claimCanRetry } from "../claim/claims.ts";
import { PAY_COIN_TYPES } from "../creator-earnings/earning-claims.ts";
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

/** The fees there are to claim, with the price of each coin they and the unlocks pay. An empty one has no row, so its price is not read. */
function usePricedClaims(earnings: readonly CreatorEarning[], fees: readonly WalletLaunchReward[], unlocks: readonly DirectoryRow[]) {
  const earned = earnings.filter(row => earningToDo(row, noRate).length);
  const owed = fees.filter(row => feeToDo(row, noRate).length);
  const { rateOf, pending } = useRates([
    ...earned.map(row => PAY_COIN_TYPES[row.quote_symbol]), ...owed.map(({ quote }) => quote), ...unlocks.map(row => row.coin_type),
  ]);
  // Two claims of a kind stand in the order of their dollars, and a row never moves once it is shown. One launch can have two.
  const claims = [...owed.flatMap(row => feeToDo(row, noRate)), ...earned.flatMap(row => earningToDo(row, noRate))];
  return { earned, owed, rateOf, unordered: pending && (claims.length > 1 || unlocks.length > 1) };
}

/** Everything the account can claim now: fees first, then presales, creator caps and unlocks. */
export function useClaimsToDo(account: Readonly<{ account_id: string; callsign: string }> | null, now: number) {
  const active = account !== null;
  const claims = usePresaleClaims(useShellClaimPath(), { toastRefusals: true });
  const { wallet } = claims;
  const [market] = useState(() => browserMarketDependencies(null));
  const earnings = useCreatorEarnings(active);
  const fees = useWalletPages(readLaunchFeesPage, launchId, wallet ?? "", market, active && wallet !== null).state;
  const presales = useMePresales(active && wallet !== null, true, wallet ?? undefined);
  const caps = useCreatorCapNotices(account?.account_id ?? null, true);
  const unlocks = useUnlocks();
  const { earned, owed, rateOf, unordered } = usePricedClaims(earnings.earnings, fees.rows, unlocks.rows);
  if (!active) return { rows: [], claims, pending: true };

  const positions = presales.status === "ready" ? presales.value.positions : [];
  const rows = uniqueItems([
    ...largestFirst([...owed.flatMap(row => feeToDo(row, rateOf)), ...earned.flatMap(row => earningToDo(row, rateOf))]),
    ...largestFirst(positions.flatMap(position => presaleToDo(projectClaimPosition(position, claims), now))),
    ...caps.coins.map(row => capsToDo(row, caps.setup ? null : wallet, creatorCapsHref(account.callsign))),
    ...earnings.vestings.flatMap(allocationToDo),
    ...largestFirst(unlocks.rows.map(row => unlockToDo(row, unlocks.now, rateOf))),
  ]).filter(({ act }) => act.kind !== "claim" || (claims.available && claims.supports(act.target.kind) && claimView(claims, act.target).state !== "done"));
  const walletReads = wallet !== null && (fees.status === "loading" || presales.status === "loading");
  return { rows, claims, pending: claims.walletPending || walletReads || earnings.status === "loading" || caps.pending || unlocks.pending || unordered };
}

type Claims = ReturnType<typeof usePresaleClaims>;
type Target = Extract<ToDo["act"], { kind: "claim" }>["target"];
/** Where one claim stands, as every claim button on the site reads it. */
export const claimView = (claims: Claims, target: Target) => claims.view(target.key, target.vesting?.claimed, target.collection?.received);

/** The one word on a claim's button. A sent claim is never pressed again: its transaction may still land. */
export function claimWord(view: ReturnType<typeof claimView>): "Claim" | "Claimed" | "Retry" | "Sent" {
  if (view.state === "done") return "Claimed";
  if (view.state !== "failed") return "Claim";
  if (view.digest) return "Sent";
  return claimCanRetry(view) ? "Retry" : "Claim";
}
