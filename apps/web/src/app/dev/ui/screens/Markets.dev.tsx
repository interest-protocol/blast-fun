"use client";

import { useState } from "react";

import { ChartPriceStatus } from "#web/components/blast-ui/blocks/coin/ChartPriceStatus.tsx";
import { FeeSummary } from "#web/components/blast-ui/blocks/coin/FeeSummary.tsx";
import layout from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { capNumber } from "#web/components/blast-ui/blocks/home/dollar-text.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { DesktopCoinRow, type DesktopLaneKey } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { DesktopLane, LaneFiltersPopover, type DesktopLaneFilter } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import { GRADUATED_LANE, GRADUATING_LANE, NEW_LANE, QUICK_BUY_2_SUI } from "#web/components/blast-ui/blocks/home/desktop/example-coins.ts";
import { LaunchesScreenExample } from "#web/components/blast-ui/blocks/home/phone/example-phone-screen.tsx";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { LaunchPosts } from "#web/components/launchpad/theses/LaunchTheses.tsx";
import { checkThesis, postLabel } from "#web/components/social/post/thesis-check.ts";
import { ThesisCard, ThesisCardTitle, ThesisField } from "#web/components/social/post/ThesisBox.tsx";
import { WhyComposer } from "#web/components/social/post/WhyComposer.tsx";
import type { PublicPost } from "@blast/core/modules/launchpad-social/post-contract.ts";
import { MarketOverview } from "#web/components/social/bonding/CoinPageParts.tsx";
import { CoinCapFigure, CoinPriceFigure, MarketPriceRow } from "#web/components/social/bonding/CoinHeaderParts.tsx";

import { capturedLanes } from "./home-snapshot.dev.tsx";
import styles from "./screens.module.css";

type LaneGroup = readonly [DesktopLaneKey, readonly DesktopCoin[]];
type LaneOptions = Readonly<{ amount: string; held?: boolean; holders?: number; busy?: boolean }>;

const lanes: readonly LaneGroup[] = [
  ["new", NEW_LANE],
  ["graduating", GRADUATING_LANE],
  ["graduated", GRADUATED_LANE],
];

function Lane({ group: [lane, coins], amount, held, holders, busy, onIntent }: LaneOptions & Readonly<{ group: LaneGroup; onIntent: (intent: string) => void }>) {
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
    <DesktopLane empty="No matches" lane={lane}
      filters={<LaneFiltersPopover filter={filter} hidden={["age", "progress", "devMax", "volume", "liquidity", "top10Max", "lastTrade"]} lane={lane} onFilterChange={setFilter} place="lane" />}>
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
      <Lane amount="2" group={["graduated", linkedRows]} held onIntent={() => {}} />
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
      <Lane amount="2" group={["new", [untraded]]} onIntent={() => {}} />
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

const tooLong = "I am watching liquidity and repeat buyers after graduation. ".repeat(6);
const wrote = { bullish: "Repeat buyers keep coming back after every dip.", long: tooLong, link: "Read https://example.com first" };

/** The one thesis box, as a coin, your own trade and a commitment show it. A commitment posts with its own button. */
export function MarketsThesisBox({ typed, failure, head = "Why $PICO?", commit = false }: Readonly<{ typed?: keyof typeof wrote; failure?: string; head?: string; commit?: boolean }>) {
  const [text, setText] = useState(typed ? wrote[typed] : "");
  const checked = checkThesis(text);
  return (
    <ThesisCard head={<ThesisCardTitle>{head}</ThesisCardTitle>}>
      <ThesisField text={text} onText={setText} label="Your thesis" placeholder={head === "Why $PICO?" ? head : "Add a note"} failure={failure}
        action={commit ? undefined : <KitButton size="lg" variant="primary" disabled={!checked.text}>{postLabel(checked.problem)}</KitButton>} />
    </ThesisCard>
  );
}

/** "Add thesis" on your own commitment, which opens the same box. */
export function MarketsOwnTradeThesis() {
  return <WhyComposer entryId="a:1:0:0:0" kind="presale_commit" onPosted={() => {}} />;
}

const day = 86_400_000;
const olderPost = (id: number, postedAt: number, post: Partial<PublicPost>): PublicPost => ({
  id: `00000000-0000-4000-8000-00000000000${id}`, thesisId: `00000000-0000-4000-8000-00000000000${id}`, provenance: { network: "mainnet", deployment: "5".repeat(64), checkpoint: 1 }, launchId: `0x${"c".repeat(64)}`, authorIdentityId: `00000000-0000-4000-8000-00000000001${id}`, author: null, authorLabels: ["wallet"],
  kind: "community_thesis", stance: null, body: "Early and staying.", evidenceLinks: [], revisionOf: null, moderationState: "public",
  disclosure: { text: null, walletAddress: null, verification: "not_requested", observedCheckpoint: null, observedAt: null },
  postedAt: new Date(postedAt).toISOString(), createdAt: new Date(postedAt).toISOString(), ...post,
});

/** Theses written on a launch before the box, in the coin's own list. */
export function MarketsOlderTheses() {
  const [now] = useState(() => Date.now());
  const wallet = `0x${"42".repeat(32)}`;
  return <LaunchPosts nowMs={now} posts={[
    olderPost(1, now - day, { kind: "creator_update", authorLabels: ["creator", "wallet"], author: { type: "address", address: wallet }, body: "Liquidity plan published. Same migration target.",
      evidenceLinks: ["https://example.com/pico-plan"], disclosure: { text: null, walletAddress: wallet, verification: "verified_holder", observedCheckpoint: "1", observedAt: new Date(now - day).toISOString() } }),
    olderPost(2, now - 3 * day, { stance: "bullish", body: tooLong, author: { type: "account", callsign: "longest_name_1234567", displayName: "A very long display name for a trader", avatarUrl: null, verified: true } }),
    olderPost(3, now - 9 * day, { stance: "bearish", body: "Too many wallets moved together." }),
  ]} />;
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
