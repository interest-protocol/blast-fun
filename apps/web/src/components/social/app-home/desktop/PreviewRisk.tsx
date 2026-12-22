"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { parseCurveBody } from "@blast/core/modules/launchpad-coin/market-sections.ts";
import { HOME_MAX_HOLDERS } from "@blast/core/modules/social/contracts/home.ts";
import type { CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { readV1 } from "@blast/core/modules/launchpad-contract/v1.ts";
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
import { hasBondingCurve } from "../home-coin-view.ts";
import { useCoinLinks } from "../../bonding/coin-linked-holders.ts";
import { beforeGraduation, currentShare, missesPool, previewChecks, type Preview } from "./preview-checks.ts";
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
    amount: n => decimals === null ? "—" : formatAmountShort(n, decimals), launcher: null,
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
  return {
    plan: curve.isError ? undefined : curve.data ?? undefined,
    pending: !!launch && curve.isPending,
    failed: bonding && (!launch || curve.isError),
  };
}

/** The coin page's own read, by its key: a sale's page asks by presale id, and by coin type nobody would answer. */
function detailQuery({ coin, row }: Preview) {
  return row.presale_id === null
    ? coinsByIdsQuery([coin.address], "24h", undefined, "row")
    : coinsByIdsQuery([row.presale_id], "24h", HOME_MAX_HOLDERS, "row");
}

function usePreviewDetail(preview: Preview, enabled: boolean) {
  const { coin, row } = preview;
  const needed = !currentShare(coin.stats?.top10) || !row.top_holders.holders.length || missesPool(row);
  const detail = useQuery({
    ...detailQuery(preview),
    enabled: enabled && needed, retry: false, refetchOnWindowFocus: false,
  }, useAppQueryClient());
  const found = needed && !detail.isError
    ? detail.data?.coins.find(item => coinKey(item.coin_type) === coinKey(coin.address)) : undefined;
  const match = found && !beforeGraduation(row, found) ? found : undefined;
  return { match, pending: needed && detail.isFetching, missing: needed && !match };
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
  return { stats, plan, linked, settled, pending, detailPending: detail.pending, unread };
}

export function PreviewRisk(props: Preview) {
  const { stats, plan, linked, settled, pending, detailPending, unread } = usePreviewEvidence(props);
  const { level } = judgedChecks({ ...stats, curve: plan, ...(unread && { unread: true }) }, linked);
  const waiting = !settled || pending || detailPending || linked === "loading";
  const share = stats.top10 ?? props.coin.stats?.top10;
  if (waiting && level !== "extreme") return <HolderRisk level="Checking…" share={share} />;
  const warning = level && plan?.warning?.state === level ? plan.warning : undefined;
  return <HolderRisk level={level ? RISK_WORD[level] : "Unrated"} share={share}
    warning={warning} atGraduation={warning !== plan?.start} />;
}
