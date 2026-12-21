"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { parseCurveBody } from "@blast/core/modules/launchpad-coin/market-sections.ts";
import type { CurveRead } from "@blast/core/modules/launchpad-coin/contracts.ts";
import { readV1 } from "@blast/core/modules/launchpad-contract/v1.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { burnFigures } from "#web/components/launchpad/coin/sell-burn.ts";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import { linkedCheckState } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { RISK_WORD } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { coinsByIdsQuery } from "../../coin-home/home-client.ts";
import { useCoinLinks } from "../../bonding/coin-linked-holders.ts";
import { checkStatsOf, devCheck, largestStat, type CheckSource } from "../../bonding/coin-checks.ts";
import { judgedChecks, type CheckStats } from "../../bonding/coin-risk.ts";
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

/** Mounted only in the open preview. Skip pointer flyovers and share the coin page's cached reads without polling. */
export function usePreviewRisk(coin: DesktopCoin) {
  const client = useAppQueryClient();
  const [settled, setSettled] = useState(false);
  useEffect(() => scheduleDelay(() => setSettled(true), 200), []);
  const source = coin.preview?.row;
  const enabled = !!source && settled;
  const launch = coin.kind === "graduated" || source?.lifecycle === "migrated" ? null : source?.launch_id;
  const curve = useQuery({
    queryKey: ["blast", "public", "preview-curve", launch, coin.address],
    queryFn: () => launch ? readPreviewCurve(launch, coin.address) : null,
    enabled: enabled && !!launch, retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
  }, client);
  // No other check can raise an Extreme warning. Avoid asking for more data in that case.
  const plan = curve.isError ? undefined : curve.data ?? undefined;
  const checkHolders = enabled && !(launch && curve.isPending) && plan?.warning?.state !== "extreme";
  const top10 = current(coin.stats?.top10);
  const needDetail = !!source && (!top10 || !source.top_holders.holders.length);
  const detail = useQuery({
    ...coinsByIdsQuery([coin.address], "24h", undefined, "row"),
    enabled: checkHolders && needDetail, retry: false, refetchOnWindowFocus: false,
  }, client);
  const links = useCoinLinks(coin.address, null, checkHolders, null, false, false);
  const row = needDetail && !detail.isError
    ? detail.data?.coins.find(item => coinKey(item.coin_type) === coinKey(coin.address)) : undefined;
  const stats = previewChecks(coin, row);
  const linked = linkedCheckState(links);
  const { level } = judgedChecks({
    ...stats, curve: plan,
    ...(((launch && curve.isError) || (needDetail && !row)) && { unread: true }),
  }, linked);
  const waiting = source && (!settled || (launch && curve.isPending) || (needDetail && detail.isFetching) || linked === "loading");
  if (waiting && level !== "extreme") return { level: "Checking…" };
  const warning = level && plan?.warning?.state === level ? plan.warning : undefined;
  return { level: level ? RISK_WORD[level] : "Unrated", warning, atGraduation: warning !== plan?.start, share: stats.top10 };
}

/** The list's "Dev sold" sorting value is not a share. Grade only the measured holding and sales. */
export function previewChecks(coin: DesktopCoin, detail?: CheckSource["coin"]): CheckStats {
  const { row, health } = coin.preview ?? {};
  const dev = row?.creator ?? undefined;
  const read: CheckStats = detail ? checkStatsOf({ coin: detail, dev, streamed: null, latest: null, liquidityUsd: null }) : {};
  const top10 = current(coin.stats?.top10) ?? read.top10;
  const developer = health && (!health.old || health.fromRead?.dev) && (health.devBps != null || health.devSold)
    ? devCheck(health) : read.dev;
  return {
    top10,
    largest: read.largest ?? (row && largestStat(row.top_holders, top10?.excludesServices, dev)),
    dev: developer,
    ...(developer?.sold && developer.sellPercent === undefined && { unread: true }),
    snipers: current(coin.stats?.snipers),
  };
}

function current(stat: CheckStats["top10"]) {
  return stat?.old || stat?.none ? undefined : stat;
}
