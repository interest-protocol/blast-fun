"use client";

import { useState } from "react";

import { ChartPriceStatus } from "#web/components/blast-ui/blocks/coin/ChartPriceStatus.tsx";
import { FeeSummary } from "#web/components/blast-ui/blocks/coin/FeeSummary.tsx";
import layout from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { capNumber } from "#web/components/blast-ui/blocks/home/dollar-text.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { DesktopCoinRow, type DesktopLaneKey } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { DesktopLane, type DesktopLaneFilter } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import { GRADUATED_LANE, GRADUATING_LANE, NEW_LANE, QUICK_BUY_2_SUI } from "#web/components/blast-ui/blocks/home/desktop/example-coins.ts";
import { LaunchesScreenExample } from "#web/components/blast-ui/blocks/home/phone/example-phone-screen.tsx";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { ComposerForm } from "#web/components/launchpad/theses/ComposerForm.tsx";
import { EMPTY_DRAFT } from "#web/components/launchpad/theses/theses-model.ts";
import { CoinCapFigure, CoinPriceFigure, MarketOverview, MarketPriceRow } from "#web/components/social/bonding/CoinPageParts.tsx";

import { capturedLanes } from "./home-snapshot.dev.tsx";
import styles from "./screens.module.css";

type LaneGroup = readonly [DesktopLaneKey, string, readonly DesktopCoin[]];
type LaneOptions = Readonly<{ amount: string; held?: boolean; holders?: number; busy?: boolean }>;

const lanes: readonly LaneGroup[] = [
  ["new", "New", NEW_LANE],
  ["graduating", "Bonding", GRADUATING_LANE],
  ["graduated", "Graduated", GRADUATED_LANE],
];

function Lane({ group: [lane, title, coins], amount, held, holders, busy, onIntent }: LaneOptions & Readonly<{ group: LaneGroup; onIntent: (intent: string) => void }>) {
  const [filter, setFilter] = useState<DesktopLaneFilter>({});
  const min = capNumber(filter.mcMin);
  const max = capNumber(filter.mcMax);
  const visible = coins.map((coin, i) => holders == null ? coin : { ...coin, holders: holders + i }).filter((coin) => {
    const cap = capNumber(coin.marketCap?.slice(1));
    return (!filter.holders || (coin.holders ?? 0) >= filter.holders) &&
      (!filter.verified || coin.verified) &&
      (min == null || (cap != null && cap >= min)) &&
      (max == null || (cap != null && cap <= max));
  });
  return (
    <DesktopLane empty="No matches" filter={filter} hidden={["age", "progress", "devMax", "volume1h", "top10Max", "lastTrade"]}
      lane={lane} onFilterChange={setFilter} title={title}>
      {visible.map((coin) => (
        <DesktopCoinRow busy={busy && coin.key === visible[0]?.key} coin={coin} key={coin.key} lane={lane}
          onQuickBuy={() => onIntent("Buy " + coin.symbol)}
          quickBuy={{ ...QUICK_BUY_2_SUI, amount }}
          quickSell={{ disabled: !held, disabledReason: held ? undefined : "No position", onSell: () => onIntent("Sell " + coin.symbol), out: "SUI", slippagePct: 5 }} />
      ))}
    </DesktopLane>
  );
}

function Board({ groups = lanes, ...options }: LaneOptions & Readonly<{ groups?: readonly LaneGroup[] }>) {
  const [intent, setIntent] = useState("");
  return (
    <>
      <KitDefs />
      <div className={styles.board}>
        {groups.map((group) => <Lane group={group} key={group[0]} onIntent={setIntent} {...options} />)}
      </div>
      <p role="status">{intent && intent + " · Preview only"}</p>
    </>
  );
}

export function MarketsHome() {
  return <Board amount="2" held holders={12} />;
}

export function MarketsHomeSnapshot() {
  return (
    <>
      <Board amount="2" groups={capturedLanes} />
      <p>dev.blast.fun · 14 Dec 2026 · Captured figures. Sample wallet and letter tiles. No live trades.</p>
    </>
  );
}

// The same mix of chart, links and quotes that pushed JOEY onto three lines.
// Preview links and charts only. Keep the captured snapshot unchanged.
const linkedRows: readonly DesktopCoin[] = ([
  ["NOGAS", 686, "$561", "$49.2K", "−5.7%", { x: "#x", web: "#web" }],
  ["JOEY", 278, "$743", "$14.2K", "−14.0%", { x: "#x", telegram: "#telegram" }],
  ["MANIFEST", 3236, "$951", "$157K", "−8.4%", { x: "#x", web: "#web", telegram: "#telegram" }],
  ["Wheels", 481, "$112", "$4.7K", "−7.6%", { x: "#x", web: "#web", telegram: "#telegram" }],
] as const).map(([symbol, holders, text, marketCap, change, links]) => ({
  ...GRADUATED_LANE[0]!, symbol, key: symbol, name: symbol, href: "#" + symbol, address: "preview::" + symbol,
  holders, marketCap, change: { text: change, dir: "down" }, links,
  activity: { volume: { text, window: "24h", label: "24h volume: " + text } },
}));

export function MarketsGraduatedRows() {
  return (
    <div className={styles.graduatedRows}>
      <KitDefs />
      <Lane amount="2" group={["graduated", "Graduated", linkedRows]} held onIntent={() => {}} />
    </div>
  );
}

// The links and the First buy shortcut must never share a hit area.
const untraded: DesktopCoin = {
  ...NEW_LANE[0]!, links: { x: "#x", web: "#web", telegram: "#telegram" },
  activity: { volume: { text: null, window: "24h", label: "No trades yet" }, firstBuy: true },
};

export function MarketsUntradedRow() {
  return (
    <div className={styles.untradedRow}>
      <KitDefs />
      <Lane amount="2" group={["new", "New", [untraded]]} onIntent={() => {}} />
    </div>
  );
}

export function MarketsHomePhone() {
  return <LaunchesScreenExample />;
}

export function MarketsCoin() {
  const cap = "16000";
  return (
    <div className={styles.coin}>
      <div className={layout.terminalHeader}>
        <div className={layout.headerPrice}>
          <MarketPriceRow cap={{ figure: <CoinCapFigure cap={cap} tradeId={null} /> }}
            change={{ direction: "up", value: <>+0.83% <span>24h price</span></> }}
            coinHeader price={<CoinPriceFigure price="0.0000263" tradeId={null} />} showCurrency={false} />
        </div>
        <div className={layout.headerStats}>
          <MarketOverview facts={[
            { label: "Liquidity", value: undefined }, { label: "24h volume", value: "$439" },
            { label: "Buyers", value: 14 }, { label: "Holders", value: 296 },
            { label: "Top 10", value: "30%" }, { label: "FDV", value: <CoinCapFigure cap={cap} tradeId={null} /> },
          ]} />
        </div>
      </div>
    </div>
  );
}

export function MarketsCoinPrice({ state }: Readonly<{ state: "refreshing" | "delayed" | "ready" }>) {
  return (
    <>
      <MarketPriceRow coinHeader price={state === "ready" ? <CoinPriceFigure price="0.0000263" tradeId={null} /> : "—"} showCurrency={false} />
      <ChartPriceStatus state={state} />
    </>
  );
}

const PRICE_STEPS = ["waiting", "live", "after your trade"] as const;

/** The coin price from its first read to the viewer's own trade, which holds the last price unseen until a newer one lands. */
export function MarketsCoinPriceSteps() {
  return ["0.0000000168", "12345.678901"].map((price) => {
    const figure = <CoinPriceFigure price={price} tradeId={null} />;
    return PRICE_STEPS.map((step) => (
      <div data-price-step={price} key={step + price}>
        <MarketPriceRow coinHeader price={step === "live" ? figure : "—"} reserve={step === "after your trade" ? figure : null}
          reserveCurrency="SUI" showCurrency={false} />
      </div>
    ));
  });
}

const longThesis = "I am watching liquidity and repeat buyers after graduation. ".repeat(16);

export function MarketsThesisComposer({ pending = false }: Readonly<{ pending?: boolean }>) {
  const [draft, setDraft] = useState(pending ? { ...EMPTY_DRAFT, stance: "neutral" as const, body: longThesis } : EMPTY_DRAFT);
  return (
    <ComposerForm creator={false} draft={draft} onChange={setDraft} onPost={() => {}}
      pending={pending ? "wallet" : null} problems={[]} result={null} signer="wallet" symbol="PICO" />
  );
}

const creatorFees = {
  meme: { accrued: 461200000000n, claimed: 10000000000n, outstanding: 451200000000n },
  quote: { accrued: 3400000000n, claimed: 2400000000n, outstanding: 1000000000n },
};

export function MarketsCreatorRewards({ graduated }: Readonly<{ graduated: boolean }>) {
  return (
    <section className={layout.creatorFees}>
      <h2>Creator</h2>
      <FeeSummary creator={creatorFees} pool={graduated ? creatorFees : undefined}
        units={{ symbol: "PICO", memeDecimals: 6, iconUrl: "/blast-star-eyes-logo.png", quoteSymbol: "SUI", quoteDecimals: 9, quoteType: "0x2::sui::SUI" }} />
    </section>
  );
}
