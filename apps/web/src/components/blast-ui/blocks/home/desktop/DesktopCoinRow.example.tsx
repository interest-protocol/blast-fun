import type { KitExample } from "../../../kit/catalog/example.ts";
import type { DesktopCoin } from "./coin.ts";
import { HolderRisk } from "./DesktopCoinRow.tsx";
import { EDGE_COINS, GRADUATED_LANE, GRADUATING_LANE, NEW_LANE } from "./example-coins.ts";
import { LiveRowExample, RowsExample } from "./example-lanes.tsx";

/**
 * The worst data a real coin can carry, shared by the stress examples here and in the card and
 * lane examples: every figure missing, names and tickers at the lengths metadata allows,
 * non-Latin and RTL names, a logo that 404s, and figures at both ends of the scale.
 */
function worst(key: string, symbol: string, name: string, rest: Partial<DesktopCoin> = {}): DesktopCoin {
  return {
    key,
    href: `#${key}`,
    symbol,
    name,
    address: `0x5e1f7a0c2b9d4e8f6a3c1b0d9e7f5a2c4b6d8e0f1a3c5b7d9e2f4a6c8b0d1e3f::${key}::${symbol}`,
    logo: null,
    kind: "bonding",
    progress: null,
    priceUsd: null,
    marketCap: null,
    change: null,
    age: null,
    links: {},
    hot: false,
    verified: false,
    ...rest,
  };
}

/** Rich-row worst cases, one failure per row as real data arrives mixed. */
export const WORST_COINS: readonly DesktopCoin[] = [
  // Seconds old: no trade yet, so no price, no market cap and no 24h window.
  worst("w-fresh", "FRESH", "Fresh Launch", { progress: 0, age: "0s" }),
  // The longest ticker and name coin metadata allows, with every tag and link on.
  worst("w-long", "GIGACHADSUPERCYCLE2026", "Gigachad Super Cycle Twenty Twenty Six Edition", {
    progress: 57, priceUsd: "0.0001234", marketCap: "$123.4K", change: { text: "+1284%", dir: "up" }, age: "12h",
    links: { x: "#x", web: "#web", telegram: "#tg" }, hot: true, verified: true,
  }),
  // One letter, and a logo URL that 404s: the tile must fall back to the letter.
  worst("w-one", "X", "A", {
    progress: 100, priceUsd: "0.5", marketCap: "$0", change: { text: "0.0%", dir: "flat" }, age: "1d",
    logo: "/worst-case-logo-404.png",
  }),
  // Pure emoji, as memecoin metadata often is.
  worst("w-emoji", "🦊🚀", "🦊🚀💎🙌", {
    progress: 42, priceUsd: "0.0000094", marketCap: "$9.4K", change: { text: "+6.0%", dir: "up" }, age: "3m", links: { x: "#x" },
  }),
  // CJK and Arabic (RTL) names and tickers.
  worst("w-cjk", "柴犬", "柴犬コイン", {
    progress: 12, priceUsd: "0.0000064", marketCap: "$6.4K", change: { text: "−1.8%", dir: "down" }, age: "5h", hot: true,
  }),
  worst("w-rtl", "قمر", "عملة القمر الذهبي", {
    progress: 88, priceUsd: "0.0000071", marketCap: "$7.1K", change: { text: "+2.0%", dir: "up" }, age: "6h", verified: true,
  }),
  // Forty characters with no space and nowhere to break.
  worst("w-nobreak", "UNSTOPPABLEMEMECOIN", "unstoppablememecoinsupercyclewagmi202612", {
    progress: 31, priceUsd: "0.0000171", marketCap: "$17.1K", change: { text: "+11.8%", dir: "up" }, age: "7h",
    links: { x: "#x", web: "#web" },
  }),
  // Both ends of the scale: a trillion-dollar cap, a seven-figure percent, a four-figure price.
  worst("w-huge", "ASTRO", "Astronomical", {
    progress: 99.9, priceUsd: "123456.789", marketCap: "$1.2T", change: { text: "+9.9M%", dir: "up" }, age: "1,284h",
    links: { x: "#x", web: "#web", telegram: "#tg" }, hot: true, verified: true,
  }),
  // A total loss: zero cap, the largest fall, no links.
  worst("w-zero", "RUGGED", "Rugged", {
    progress: 0.4, priceUsd: "0", marketCap: "$0", change: { text: "−100.0%", dir: "down" }, age: "2d",
  }),
];

/** The same coins as the Graduated lane draws them: no ring, a day line, name first. */
export const WORST_GRADUATED: readonly DesktopCoin[] = WORST_COINS.map((coin, n) => ({
  ...coin,
  kind: "graduated",
  progress: null,
  spark: n % 3 === 0 ? undefined : n % 3 === 1 ? [1, 2] : GRADUATED_LANE[0]!.spark,
}));

/** Two presales raising now, as the lanes draw them: no price yet, so the raise sits where the market cap does. */
export const PRESALE_NEW: DesktopCoin = worst("p-kelp", "KELP", "Kelp", {
  progress: 18.4, age: null, links: { x: "#x" }, presale: { raised: "$1.8K", target: "$10K", backers: 23, clock: "6h left" },
});
export const PRESALE_BONDING: DesktopCoin = worst("p-tide", "TIDE", "Tidal", {
  kind: "graduating", progress: 73.1, links: { x: "#x", web: "#web" }, verified: true, presale: { raised: "$29.2K", target: "$40K", backers: 388, clock: "11d left" },
});
const PRESALE_ALLOWLIST: DesktopCoin = worst("p-halo", "HALO", "Halo", {
  kind: "graduating", progress: 100, links: { x: "#x" }, presale: { raised: "$10.4K", target: "$10K", backers: 388, clock: "23h left", allowlisted: true },
});

const examples: KitExample[] = [
  {
    // The New lane's first row on the board: Paper Moon, 24%, $0.0₅94, 3m, X, $9.4K, +6.0%.
    id: "desktop-coin-row-moon",
    title: "Rich row, New lane (board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={NEW_LANE.slice(0, 1)} lane="new" />,
  },
  {
    id: "desktop-coin-row-hot",
    title: "HOT and falling (Radial, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={NEW_LANE.slice(4, 5)} lane="new" />,
  },
  {
    id: "desktop-coin-row-verified",
    title: "Verified, three links (Ember, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={NEW_LANE.slice(5, 6)} lane="new" />,
  },
  {
    // The three inline glyphs side by side: they share one box, hit area, hover, press and focus.
    id: "desktop-coin-row-glyphs",
    title: "Helmet, copy and links together (post-quantum)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={[{ ...NEW_LANE[5]!, postQuantum: "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L" }]} lane="new" />,
  },
  {
    id: "desktop-coin-row-graduating",
    title: "Graduating at 99%, gold ring, no age (Snowball, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={GRADUATING_LANE.slice(0, 1)} lane="graduating"
      holderRisk={<HolderRisk level="Extreme" holders={GRADUATING_LANE[0]!.holders} largest={GRADUATING_LANE[0]!.activity?.largest} warning={{ label: "Supply to one wallet", value: "69%" }} atGraduation />} />,
  },
  {
    id: "desktop-coin-row-risk-checking",
    title: "Holder snapshot while the risk is read: a skeleton at a level's size",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={GRADUATING_LANE.slice(0, 1)} lane="graduating"
      holderRisk={<HolderRisk level={null} holders={GRADUATING_LANE[0]!.holders} largest={GRADUATING_LANE[0]!.activity?.largest} />} />,
  },
  {
    // A presale is a normal lane row: the Presale pill, its fill as the lead and ring, backers, and its raise in the market cap's place.
    id: "desktop-coin-row-presale",
    title: "Presales beside curves: New at 18%, Bonding at 73% and a full one with an allowlist (commit only)",
    frame: "desktop",
    height: 310,
    render: () => (
      <>
        <RowsExample coins={[NEW_LANE[0]!, PRESALE_NEW]} lane="new" />
        <RowsExample coins={[GRADUATING_LANE[2]!, PRESALE_BONDING, PRESALE_ALLOWLIST]} lane="graduating" />
      </>
    ),
  },
  {
    id: "desktop-coin-row-graduated",
    title: "Graduated line row with chart and chevron (RCLUB, board)",
    frame: "desktop",
    height: 90,
    render: () => <RowsExample coins={GRADUATED_LANE.slice(0, 1)} lane="graduated" />,
  },
  {
    id: "desktop-coin-row-edges",
    title: "Unpriced, long name and ticker, flat, no links",
    frame: "desktop",
    height: 240,
    render: () => <RowsExample coins={EDGE_COINS} lane="new" />,
  },
  {
    id: "desktop-coin-row-buy-states",
    title: "Quick buy: busy, no amount set, not enough",
    frame: "desktop",
    height: 240,
    render: () => (
      <>
        <RowsExample busy="MOON" coins={NEW_LANE.slice(0, 1)} lane="new" />
        <RowsExample coins={NEW_LANE.slice(1, 2)} lane="new" quickBuy={{ amount: null, coin: "SUI", enough: false, signs: true }} />
        <RowsExample coins={NEW_LANE.slice(2, 3)} lane="new" quickBuy={{ amount: "500", coin: "SUI", enough: false, signs: true }} />
      </>
    ),
  },
  {
    // No pointer on the rows: a buy and a sale on their way keep their spinners on screen until they settle.
    id: "desktop-coin-row-trade-pending",
    title: "Quick buy and Sell on their way, pointer elsewhere",
    frame: "desktop",
    height: 180,
    render: () => (
      <>
        <RowsExample busy="MOON" coins={NEW_LANE.slice(0, 1)} lane="new" />
        <RowsExample coins={NEW_LANE.slice(1, 2)} lane="new" selling={NEW_LANE[1]!.key} />
      </>
    ),
  },
  {
    id: "desktop-coin-row-live",
    title: "Live trades: bubble, shake, rolling digits (sample feed)",
    frame: "desktop",
    height: 90,
    render: () => <LiveRowExample coin={NEW_LANE[0]!} />,
  },
  {
    id: "desktop-coin-row-worst",
    title: "Worst case: no figures, longest name and ticker, emoji, CJK, RTL, unbreakable, $1.2T",
    frame: "desktop",
    height: 620,
    render: () => <RowsExample coins={WORST_COINS} lane="new" />,
  },
  {
    id: "desktop-coin-row-worst-graduating",
    title: "Worst case in the Graduating lane (no age column)",
    frame: "desktop",
    height: 620,
    render: () => <RowsExample coins={WORST_COINS} lane="graduating" />,
  },
  {
    id: "desktop-coin-row-worst-graduated",
    title: "Worst case as line rows: no chart, a two-point chart, no market cap",
    frame: "desktop",
    height: 620,
    render: () => <RowsExample coins={WORST_GRADUATED} lane="graduated" />,
  },
];

export default examples;
