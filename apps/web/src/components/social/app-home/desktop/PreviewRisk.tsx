"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { parseCurveBody } from "@blast/core/modules/launchpad-coin/market-sections.ts";
import { HOME_MAX_HOLDERS } from "@blast/core/modules/social/contracts/home.ts";
import type { CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { readV1 } from "@blast/core/modules/launchpad-contract/v1.ts";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { burnFigures } from "#web/components/launchpad/coin/sell-burn.ts";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import { linkedCheckState, withFewHolders } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { RISK_WORD } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { HolderRisk } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { coinsByIdsQuery } from "../../coin-home/home-client.ts";
import type { MarketPage } from "../../coin-home/market-batch.ts";
import { hasBondingCurve, isDexMarket } from "../home-coin-view.ts";
import { useCoinLinks } from "../../bonding/coin-linked-holders.ts";
import { beforeGraduation, currentShare, missesPool, previewChecks, previewHolders, type Detail, type Preview } from "./preview-checks.ts";
import { judgedChecks } from "../../bonding/coin-risk.ts";
import { curveRisk } from "../../bonding/curve-risk.ts";

async function readPreviewCurve(launchId: string, coin: string) {
  const read = await readV1("market", `/v1/pools/blast_curve/${launchId}`,
    body => parseCurveBody(body, launchId), browserMarketDependencies(null));
  if (read.status === "unavailable" || read.data.kind !== "answer") throw new Error("Curve unavailable");
  const { launch } = read.data.value;
  if (!coinKey(coin) || coinKey(launch.coinType) !== coinKey(coin)) throw new Error("Wrong curve");
  return launch.lifecycle === "migrated" ? null : previewCurve(read.data.value);
}

function previewCurve({ launch, economics, plan }: CurveRead) {
  const inputs = launch.economics.inputs;
  const decimals = inputs.quoteDecimals === null ? null : Number(inputs.quoteDecimals);
  return curveRisk({
    plan, economics, virtual: inputs.virtualQuote, target: inputs.graduationTarget, raised: inputs.quoteReserve,
    burns: burnFigures(null, inputs, inputs, false), quote: launch.quoteType, quoteDecimals: decimals,
    amount: n => decimals === null ? "—" : formatAmountShort(n, decimals), dev: null, launcher: null,
  });
}

function usePreviewCurve({ coin, row }: Preview, enabled: boolean) {
  const bonding = hasBondingCurve(row);
  const launch = bonding ? row.launch_id : null;
  const curve = useQuery({
    queryKey: ["blast", "public", "preview-curve", launch, coin.address],
    queryFn: () => launch ? readPreviewCurve(launch, coin.address) : null,
    enabled: enabled && !!launch, retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
  }, useAppQueryClient());
  // Offline, the first read waits for a connection: no answer is coming, so the preview says so.
  const offline = curve.isPending && curve.isPaused;
  return {
    plan: curve.isError ? undefined : curve.data ?? undefined,
    pending: !!launch && curve.isPending && !offline,
    failed: bonding && (!launch || curve.isError || offline),
  };
}

/** The coin page's own read, by its key: a sale's page asks by presale id, and by coin type nobody would answer. */
function detailQuery({ coin, row }: Preview) {
  return row.presale_id === null
    ? coinsByIdsQuery([coin.address], "24h", undefined, "row")
    : coinsByIdsQuery([row.presale_id], "24h", HOME_MAX_HOLDERS, "row");
}

/** The answer's read of the previewed coin, unless it is from before the coin graduated. */
function detailOf({ coin, row }: Preview, answer: MarketPage | undefined): Detail | undefined {
  const found = answer?.coins.find(item => coinKey(item.coin_type) === coinKey(coin.address));
  return found && !beforeGraduation(row, found) ? found : undefined;
}

/** Asks only when the row lacks a figure, but grades with any read the coin page left in the cache: each figure has its own date. */
function usePreviewDetail(preview: Preview, enabled: boolean) {
  const { coin, row } = preview;
  const needed = !currentShare(coin.stats?.top10) || !row.top_holders.holders.length || missesPool(row);
  const detail = useQuery({
    ...detailQuery(preview),
    enabled: enabled && needed, retry: false, refetchOnWindowFocus: false,
    // A cached read with no word on this coin is asked again, however fresh.
    staleTime: query => detailOf(preview, query.state.data) ? PUBLIC_STALE_MS : 0,
  }, useAppQueryClient());
  const match = detailOf(preview, detail.data);
  // After a read that failed, or waits for a connection, the cached one can still warn, but never say Low.
  return { match, pending: needed && detail.isFetching, missing: needed && (!match || detail.isError || detail.isPaused) };
}

/** Mount only in the open preview. Skip pointer flyovers and share the coin page's cached reads without polling. */
function usePreviewEvidence(props: Preview) {
  const { coin } = props;
  const [settled, setSettled] = useState(false);
  useEffect(() => scheduleDelay(() => setSettled(true), 200), []);
  const { plan, pending, failed } = usePreviewCurve(props, settled);
  // No other check can raise an Extreme warning. Avoid asking for more data in that case.
  const checkHolders = settled && !pending && plan?.warning?.state !== "extreme";
  const detail = usePreviewDetail(props, checkHolders);
  const links = useCoinLinks(coin.address, null, checkHolders, null, false, false);
  const stats = previewChecks(props, detail.match);
  const linked = linkedCheckState(withFewHolders(links, !!stats.holders));
  const unread = failed || detail.missing;
  return { stats, holders: previewHolders(props, detail.match), plan, linked, settled, pending, detailPending: detail.pending, unread };
}

/** A coin that graduates under an open preview starts its checks again, for the pool it now trades in. */
export function PreviewRisk(props: Preview) {
  return <PreviewLevel key={isDexMarket(props.row) ? "pool" : "curve"} {...props} />;
}

function PreviewLevel(props: Preview) {
  const { stats, holders, plan, linked, settled, pending, detailPending, unread } = usePreviewEvidence(props);
  const { level } = judgedChecks({ ...stats, curve: plan, ...(unread && { unread: true }) }, linked);
  const waiting = !settled || pending || detailPending || linked === "loading";
  const largest = stats.largest?.none ? undefined : stats.largest?.text;
  const snapshot = { holders, largest, share: stats.top10 ?? props.coin.stats?.top10 };
  if (waiting && level !== "extreme") return <HolderRisk level={null} {...snapshot} />;
  const warning = level && plan?.warning?.state === level ? plan.warning : undefined;
  return <HolderRisk level={level ? RISK_WORD[level] : "Unrated"} {...snapshot}
    warning={warning} atGraduation={warning !== plan?.start} />;
}
