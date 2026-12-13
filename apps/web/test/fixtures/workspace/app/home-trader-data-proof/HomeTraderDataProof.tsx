"use client";

/*
 * Home trader data (proposal PR 5) on the real blocks, with sample data: the eight fixture cases,
 * plus a loading card and a stale-feed card, as desktop cards, the Trending List with its stat
 * columns (at the real main column widths), and phone cards with the Stats slot. Local evidence
 * only; not a page of the app.
 */
import type { AppHomeCoin } from "../../../../../../../packages/core/src/modules/social/contracts/app-home.ts";
import { BlastUiRoot } from "../../../../../src/components/blast-ui/BlastUiRoot.tsx";
import type { DesktopCoin } from "../../../../../src/components/blast-ui/blocks/home/desktop/coin.ts";
import { DesktopCoinCard, DesktopCoinGrid } from "../../../../../src/components/blast-ui/blocks/home/desktop/DesktopCoinCard.tsx";
import { DesktopTrending, type DesktopTrendingRow, type TrendingColumn } from "../../../../../src/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";
import { NEW_LANE, QUICK_BUY_2_SUI } from "../../../../../src/components/blast-ui/blocks/home/desktop/example-coins.ts";
import { DesktopCoinRow } from "../../../../../src/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { LaneFrame } from "../../../../../src/components/blast-ui/blocks/home/desktop/example-lanes.tsx";
import { PhoneCoinCard } from "../../../../../src/components/blast-ui/blocks/home/phone/PhoneCoinCard.tsx";
import { RowsExample } from "../../../../../src/components/blast-ui/blocks/home/phone/example-phone-lists.tsx";
import { coinStatsOf, creatorView, type TraderHealth } from "../../../../../src/components/social/app-home/trader-stats.ts";
import { HEADER_SORTS } from "../../../../../src/components/social/app-home/desktop/desktop-home-model.ts";
import { countText } from "../../../../../src/components/social/app-home/desktop/trending-rows.ts";

/** The headers the live List sorts by, so the proof shows the same buttons and plain labels. */
const SORTABLE = new Set<TrendingColumn>(Object.keys(HEADER_SORTS) as TrendingColumn[]);

const WALLET = `0x3f2a${"0".repeat(56)}9c1d`;
type Creator = NonNullable<AppHomeCoin["creator"]>;
const creator = (over: Partial<Creator>): Creator => ({
  address: WALLET, callsign: null, x_handle: null, avatar_url: null, x_followers: null, launches: 0, graduated: 0, ...over,
});

type Case = Readonly<{
  label: string; base: DesktopCoin; over: Partial<DesktopCoin>; creator: Creator | null;
  sides?: Readonly<{ buys: number; sells: number }>; health?: TraderHealth; pros?: number; liq?: number; pending?: boolean;
}>;

const BASE = NEW_LANE[4]!;
const vol = (text: string | null) => ({ volume: { window: "1h", text, label: text ? `${text} volume in the last 1 hour` : "No trades in the last 1 hour" } });

const CASES: readonly Case[] = [
  { label: "New coin", base: NEW_LANE[0]!, over: { name: "Moon Frog", symbol: "FROG", key: "FROG", holders: 0, age: "14s", marketCap: "$4.1K", change: null, young: true, progress: 2, activity: { ...vol(null), firstBuy: true }, spark: undefined }, creator: creator({ x_handle: "frogdad", x_followers: 312 }) },
  { label: "Busy", base: BASE, over: { name: "Sui Shiba", symbol: "SHIBS", key: "SHIBS", holders: 4100, age: "2h", marketCap: "$412K", change: { text: "+86%", dir: "up" }, progress: 72, hot: true, activity: { ...vol("$184K"), tradeSides: { buys: "3K", sells: "1.1K", label: "3,000 buys and 1,100 sells" }, liquidity: { text: "$50K", label: "Pool liquidity $50K" } } },
    creator: creator({ x_handle: "shibmaxi", x_followers: 48_000, launches: 4, graduated: 1 }), sides: { buys: 3_000, sells: 1_100 },
    health: { top10Bps: 2_200, devBps: 300, netUsd: 18_000, sniperBps: 400, insiderBps: 100, bundledBps: 200, feesUsd: 1_800 }, pros: 7, liq: 50_000 },
  { label: "Quiet", base: NEW_LANE[2]!, over: { name: "Lazy Otter", symbol: "OTTR", key: "OTTR", holders: 212, age: "3d", marketCap: "$18K", change: { text: "−4%", dir: "down" }, progress: 24, activity: vol("$310") },
    creator: creator({ x_handle: "otterworks", x_followers: 1_100, launches: 1 }), sides: { buys: 2, sells: 1 }, health: { top10Bps: 4_100, devBps: 900, netUsd: -120 }, liq: 7_200 },
  { label: "Graduated", base: NEW_LANE[3]!, over: { name: "Blast Cat", symbol: "BCAT", key: "BCAT", holders: 18400, kind: "graduated", age: "21d", marketCap: "$2.4M", change: { text: "+12%", dir: "up" }, progress: null, activity: { ...vol("$920K"), liquidity: { text: "$310K", label: "Cetus pool liquidity: $310K" } } },
    creator: creator({ x_handle: "blastcat", x_followers: 120_000, launches: 6, graduated: 3 }), sides: { buys: 1_400, sells: 800 }, health: { top10Bps: 1_500, netUsd: 41_000 }, pros: 23, liq: 310_000 },
  { label: "No socials", base: NEW_LANE[5]!, over: { name: "Plain Coin", symbol: "PLAIN", key: "PLAIN", holders: 96, age: "5h", marketCap: "$31K", change: { text: "+9%", dir: "up" }, progress: 38, links: {}, verified: false, activity: vol("$6.4K") },
    creator: creator({}), sides: { buys: 200, sells: 12 }, health: { top10Bps: 3_000, devBps: 500, netUsd: 900 }, liq: 11_000 },
  { label: "Dev sold", base: NEW_LANE[6]!, over: { name: "Rug Radar", symbol: "RADAR", key: "RADAR", holders: 1184, age: "9h", marketCap: "$22K", change: { text: "−31%", dir: "down" }, progress: 30, activity: vol("$14K") },
    creator: creator({ x_handle: "radar_dev", x_followers: 2_300, launches: 9 }), sides: { buys: 300, sells: 340 }, health: { top10Bps: 3_500, devSold: true, netUsd: -3_200, sniperBps: 600 }, liq: 9_000 },
  { label: "High snipers", base: NEW_LANE[7]!, over: { name: "Fast Hands", symbol: "FAST", key: "FAST", holders: 830, age: "6m", marketCap: "$58K", change: { text: "+240%", dir: "up" }, progress: 55, hot: true, activity: vol("$71K") },
    creator: creator({ x_handle: "fasthands", x_followers: 640, launches: 2 }), sides: { buys: 600, sells: 303 }, health: { top10Bps: 4_800, devBps: 200, netUsd: 9_600, sniperBps: 3_800, bundledBps: 1_100, insiderBps: 700 }, pros: 2, liq: 22_000 },
  { label: "Long names", base: NEW_LANE[8]!, over: { name: "Extraordinarily Long Coin Name Of The Century", symbol: "SUPERLONGTICKERX", key: "SUPERLONGTICKERX", holders: 52000, age: "1h", marketCap: "$1.24M", change: { text: "+1,240%", dir: "up" }, progress: 96, activity: vol("$3.1M") },
    creator: creator({ x_handle: "averylonghandle", x_followers: 1_240_000, launches: 28, graduated: 11 }), sides: { buys: 9_000, sells: 3_000 }, health: { top10Bps: 1_900, devBps: 5, netUsd: 412_000, sniperBps: 100, feesUsd: 31_000 }, pros: 41, liq: 188_000 },
];

function coinOf(entry: Case): DesktopCoin {
  const made = creatorView(entry.creator);
  const trades = entry.sides ? { total: entry.sides.buys + entry.sides.sells, ...entry.sides } : null;
  const stats = coinStatsOf({ pro_traders: entry.pros }, {
    window: "1h", trades, health: entry.health,
    liquidity: entry.liq ? { text: entry.over.activity?.liquidity?.text ?? `$${entry.liq}`, label: "Pool liquidity", usd: entry.liq } : undefined,
  });
  const coin: DesktopCoin = { ...entry.base, ...entry.over, href: "#", ...(entry.pending ? { statsPending: true } : { stats }) };
  return made && !entry.pending ? { ...coin, creator: made } : coin;
}

const EXTRA: readonly Case[] = [
  { ...CASES[1]!, label: "Loading", over: { ...CASES[1]!.over, key: "SHIBS-LOADING" }, pending: true },
  { ...CASES[2]!, label: "Stale feed", over: { ...CASES[2]!.over, key: "OTTR-STALE" }, health: { ...CASES[2]!.health, old: true } },
];

const COINS = [...CASES, ...EXTRA].map(coinOf);

const ROWS: readonly DesktopTrendingRow[] = [...COINS].sort((a, b) => (b.stats?.net?.value ?? -Infinity) - (a.stats?.net?.value ?? -Infinity)).map((coin, index) => ({
  coin, rank: index + 1, detailsPending: coin.statsPending, sub: `${coin.symbol} · ${coin.age}`, blast: true,
  price: { text: "$0.0₄41", say: "price" }, c1: coin.change ? { ...coin.change, say: coin.change.text } : null, c2: null,
  chartSay: "chart", volume: coin.activity?.volume.text ?? null, liquidity: coin.activity?.liquidity?.text ?? null,
  holders: coin.statsPending || coin.holders == null ? null : countText(coin.holders),
  trades: coin.stats?.tx ? { text: coin.stats.tx.text, buyPct: 60, say: coin.stats.tx.say } : null, quickBuy: QUICK_BUY_2_SUI,
}));

const heading = { fontSize: 12, color: "var(--c-muted)", textTransform: "uppercase", marginTop: 24 } as const;

/** The List inside a column as wide as Home's main column: 920 px at 1280 and up, 576 px in a 900 px window. */
function List({ width, title }: Readonly<{ width: number; title: string }>) {
  return (
    <div data-proof-section={`list-${width}`} style={{ maxWidth: width }}>
      <h2 style={heading}>{title}</h2>
      <div className="tr">
        <DesktopTrending label="Trending coins, 1 hour" liquidity other="24h" rows={ROWS} sort={{ key: "net", asc: false }} sortable={SORTABLE} timeframe="1h" onQuickBuy={() => {}} onSort={() => {}} />
      </div>
    </div>
  );
}

export function HomeTraderDataProof() {
  return (
    <BlastUiRoot nonce={null}>
      <main data-proof="home-trader-data" style={{ padding: 16, background: "var(--c-bg)", color: "var(--c-ink)", minHeight: "100dvh" }}>
        <section data-proof-section="desktop" style={{ maxWidth: 920 }}>
          <h2 style={{ ...heading, marginTop: 0 }}>Desktop cards · the 8 cases, then loading and a stale feed</h2>
          <DesktopCoinGrid label="Cards">
            {COINS.map((coin) => (
              <DesktopCoinCard coin={coin} key={coin.key} quickBuy={QUICK_BUY_2_SUI} onQuickBuy={() => {}} />
            ))}
          </DesktopCoinGrid>
        </section>
        <List title="List view · sorted by Net · main column 920 px" width={920} />
        <List title="List view · main column 576 px (900 px window)" width={576} />
        <section data-proof-section="rows" style={{ display: "flex", flexWrap: "wrap", gap: 24, alignItems: "flex-start" }}>
          <div style={{ width: 340 }}>
            <h2 style={heading}>Desktop lane rows · First buy on the new coin</h2>
            <LaneFrame>
              {COINS.slice(0, 4).map((coin) => <DesktopCoinRow coin={coin} key={coin.key} lane="new" quickBuy={QUICK_BUY_2_SUI} onQuickBuy={() => {}} />)}
            </LaneFrame>
          </div>
          <div style={{ width: 390 }}>
            <h2 style={heading}>Phone lane rows</h2>
            <RowsExample rows={COINS.slice(0, 4).map((coin) => ({ coin: { ...coin, tone: undefined }, lane: "new" as const }))} />
          </div>
        </section>
        <section data-proof-section="phone">
          <h2 style={heading}>Phone cards</h2>
          <div className="ln-page lg-on" style={{ maxWidth: 420 }}>
            {COINS.map((coin) => <PhoneCoinCard coin={{ ...coin, tone: undefined }} key={coin.key} quickBuy={{ amount: "5", coin: "SUI", enough: true, signs: false }} onQuickBuy={() => {}} />)}
          </div>
        </section>
      </main>
    </BlastUiRoot>
  );
}
