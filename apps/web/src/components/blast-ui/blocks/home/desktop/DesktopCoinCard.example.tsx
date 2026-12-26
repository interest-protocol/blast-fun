import type { KitExample } from "../../../kit/catalog/example.ts";
import type { DesktopCoin } from "./coin.ts";
import { WORST_COINS } from "./DesktopCoinRow.example.tsx";
import { EDGE_COINS, GRADUATED_LANE, GRADUATING_LANE, NEW_GRID, PICTURE_CARD_HELD, PICTURE_CARD_STATES } from "./example-coins.ts";
import { GridExample } from "./example-lanes.tsx";

/** The worst coins as grid cards: creator handles at their limits, a picture that 404s, no day line. */
const WORST_CARDS: readonly DesktopCoin[] = WORST_COINS.map((coin, n) => ({
  ...coin,
  spark: n % 3 === 0 ? undefined : NEW_GRID[n % NEW_GRID.length]!.spark,
  creator: [
    undefined,
    { name: "averyveryverylongcreatorhandle2026", avatar: null },
    { name: "jo", avatar: null },
    { name: "\ud83e\udd8a\ud83d\ude80", avatar: null },
    { name: "\u738b\u79c0\u82f1", avatar: null },
    { name: "\u0646\u0648\u0631 \u0627\u0644\u0647\u062f\u0649", avatar: null },
    { name: "brokenpicture", avatar: "/worst-case-avatar-404.png" },
    { name: "a", avatar: null },
    { name: "degenfern", avatar: null },
  ][n],
}));

/**
 * The two states the HOT pill has to sit in: a bonding coin, where the curve figure holds the
 * picture's other corner, and a graduated one, which has no figure at all and leaves the pill to
 * carry the corner alone. August's picture is the pale one, which is why the pill is on glass.
 */
const HOT_CARDS: readonly DesktopCoin[] = [
  { ...NEW_GRID.find((entry) => entry.hot)!, hot: true },
  { ...GRADUATED_LANE[1]!, creator: { name: "@augustine", avatar: null }, hot: true },
  { ...GRADUATED_LANE[0]!, creator: { name: "@rclubdev", avatar: null }, hot: false },
];

const examples: KitExample[] = [
  {
    // One card per state: hot, 90%+ gold, graduated, falling, no trades, held (Sell), long name, broken picture, unpriced.
    id: "desktop-coin-card-states",
    title: "Picture cards: hot, gold, graduated, falling, no trades, held, long name, broken picture",
    frame: "desktop",
    height: 560,
    render: () => <GridExample coins={PICTURE_CARD_STATES} held={PICTURE_CARD_HELD} label="Card states" />,
  },
  {
    // The board's grid view, New lane: Paper Moon to Tide, six across.
    id: "desktop-coin-card-grid",
    title: "Grid cards, New lane (board)",
    frame: "desktop",
    height: 560,
    render: () => <GridExample coins={NEW_GRID} />,
  },
  {
    // Launches › Graduating: the bonding curve in pink, then holders, volume and the dev's share.
    id: "desktop-coin-card-graduating",
    title: "Grid cards, Graduating lane",
    frame: "desktop",
    height: 520,
    render: () => <GridExample coins={GRADUATING_LANE} label="Graduating coins" variant="graduating" />,
  },
  {
    // No price yet, a long name, no links and no creator; then the quick buy with no amount and with too little SUI.
    id: "desktop-coin-card-edges",
    title: "Cards: unpriced, long name, no links",
    frame: "desktop",
    height: 300,
    render: () => <GridExample coins={EDGE_COINS} label="Edge cases" />,
  },
  {
    id: "desktop-coin-card-no-amount",
    title: "Card quick buy before an amount is set",
    frame: "desktop",
    height: 300,
    render: () => <GridExample coins={NEW_GRID.slice(0, 2)} quickBuy={{ amount: null, coin: "SUI", enough: true, signs: true }} />,
  },
  {
    id: "desktop-coin-card-short",
    title: "Card quick buy without enough SUI",
    frame: "desktop",
    height: 300,
    render: () => <GridExample coins={NEW_GRID.slice(2, 4)} quickBuy={{ amount: "2", coin: "SUI", enough: false, signs: true }} />,
  },
  {
    id: "desktop-coin-card-hot",
    title: "HOT on a card: bonding, graduated, and not hot",
    frame: "desktop",
    height: 300,
    render: () => <GridExample coins={HOT_CARDS} label="Hot" />,
  },
  {
    id: "desktop-coin-card-worst",
    title: "Worst case: no market cap, longest name and handle, emoji, CJK, RTL, a picture that 404s",
    frame: "desktop",
    height: 600,
    render: () => <GridExample coins={WORST_CARDS} label="Worst case" />,
  },
];

export default examples;
