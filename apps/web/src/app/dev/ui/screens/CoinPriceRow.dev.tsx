"use client";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { useState } from "react";

import { AppShell } from "#web/components/blast-ui/AppShell.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { usePublishWalletTrades } from "#web/components/launchpad/activity/wallet-trades.tsx";
import { noteOwnTrade, publishChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import { ChartLastTrade } from "#web/components/launchpad/chart/ChartLastTrade.tsx";
import { BondingCoinScreen } from "#web/components/social/bonding/BondingCoinScreen.tsx";
import { coinScreenFixture } from "#web/test/fixtures/social/bonding/coin-screen-fixtures.ts";

import styles from "./screens.module.css";

const page = coinScreenFixture("live");
if (page.curve.state !== "available" || page.source.poolKey === null) throw new Error("The live fixture reads its curve");
const poolKey = page.source.poolKey;
const { provenance } = page.curve;
const start = provenance.checkpoint ?? 0;
const NO_ROWS: readonly ActivityRow[] = [];
const LAST_TRADE: Omit<ActivityRow, "timestampMs"> = {
  kind: "curve_buy", source: null, actor: null, lifecycle: null, position: `${start + 1}:1:0:0`, checkpoint: start + 1,
  digest: "example", amounts: { quote: 987_654_321_000n, meme: 1n },
};

function LastTradeSource({ latest }: Readonly<{ latest: ActivityRow | null }>) {
  usePublishWalletTrades(NO_ROWS, latest);
  return <div className={styles.slot} data-price-row-anchor="">Activity</div>;
}

/**
 * The coin page from its first price to the viewer's own trade: the chart's live close arrives, the feed names the last
 * trade, then the viewer trades at a newer checkpoint and the header waits for a close that includes it. Nothing below
 * the header may move at any step. The buttons play each step; the chart is an empty box that names the last trade, as
 * the real one does beside its newest candle.
 */
export function CoinPriceRow() {
  const [latest, setLatest] = useState<ActivityRow | null>(null);
  const publish = (price: string) => publishChartPrice(poolKey, { provenance, poolKey, cursor: null, price });
  const slot = <div className={styles.slot} />;
  return (
    <AppShell signedIn={false} viewer={null} portfolio={{ status: "unavailable" }} signInHref="/sign-in">
      <BondingCoinScreen activityAnchored page={page} details={null} slots={{
        activity: <LastTradeSource latest={latest} />, chart: <div className={styles.slot}><ChartLastTrade placement="candle" /></div>, discovery: null, execution: slot, holders: slot,
        market: null, overview: null, theses: null,
      }} />
      <div className={styles.slot}>
        <KitButton onClick={() => publish("0.0000000168")}>Small price</KitButton>
        <KitButton onClick={() => publish("123456.78901")}>Large price</KitButton>
        <KitButton onClick={() => setLatest({ ...LAST_TRADE, timestampMs: Date.now() })}>Last trade</KitButton>
        <KitButton onClick={() => noteOwnTrade(page.launchId, start + 1)}>Your trade</KitButton>
      </div>
    </AppShell>
  );
}
