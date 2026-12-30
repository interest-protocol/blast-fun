/*
 * The frozen desktop board's first frame, for the desktop Home block examples only. Prices,
 * market caps, changes, ages, fills and links are the board's; addresses are made up.
 */
import { AUG_LINE, RCLUB_LINE } from "../../../kit/example-rows.tsx";
import type { DesktopCoin, QuickBuySetting } from "./coin.ts";

function coin(symbol: string, name: string, rest: Partial<DesktopCoin>): DesktopCoin {
  const slug = symbol.toLowerCase();
  return {
    key: symbol,
    href: `#${slug}`,
    symbol,
    name,
    address: `0x5e1f7a0c2b9d4e8f6a3c1b0d9e7f5a2c4b6d8e0f1a3c5b7d9e2f4a6c8b0d1e3f::${slug}::${symbol}`,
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

/** The New lane, top to bottom. */
export const NEW_LANE: readonly DesktopCoin[] = [
  coin("MOON", "Paper Moon", { progress: 24, priceUsd: "0.0000094", marketCap: "$9.4K", change: { text: "+6.0%", dir: "up" }, age: "3m", links: { x: "#x-moon" } }),
  coin("PICO", "Pico", { progress: 19, priceUsd: "0.0000067", marketCap: "$6.7K", change: { text: "+9.6%", dir: "up" }, age: "9m", links: { x: "#x-pico" } }),
  coin("HALO", "Halo", { progress: 18, priceUsd: "0.0000064", marketCap: "$6.4K", change: { text: "+5.9%", dir: "up" }, age: "14m", links: { x: "#x-halo", web: "#web-halo" } }),
  coin("PLANET", "Little Planet", { progress: 13, priceUsd: "0.0000049", marketCap: "$4.9K", change: { text: "+2.3%", dir: "up" }, age: "38m", links: { x: "#x-planet", web: "#web-planet" } }),
  coin("RAD", "Radial", { progress: 32, priceUsd: "0.0000126", marketCap: "$12.6K", change: { text: "−1.8%", dir: "down" }, age: "2h", links: { x: "#x-rad", web: "#web-rad" }, hot: true }),
  coin("EMBER", "Ember", { progress: 16.6, priceUsd: "0.0000091", marketCap: "$9.1K", change: { text: "+2.0%", dir: "up" }, age: "5h", links: { x: "#x-ember", web: "#web-ember", telegram: "#tg-ember" }, verified: true }),
  coin("FERN", "Fern", { progress: 12.7, priceUsd: "0.0000071", marketCap: "$7.1K", change: { text: "+14.6%", dir: "up" }, age: "6h", links: { x: "#x-fern", web: "#web-fern", telegram: "#tg-fern" } }),
  coin("QUILL", "Quill", { progress: 31.9, priceUsd: "0.0000171", marketCap: "$17.1K", change: { text: "+11.8%", dir: "up" }, age: "7h", links: { x: "#x-quill", web: "#web-quill" }, hot: true }),
  coin("TIDE", "Tide", { progress: 24.5, priceUsd: "0.0000133", marketCap: "$13.3K", change: { text: "−5.9%", dir: "down" }, age: "8h", links: { x: "#x-tide", web: "#web-tide", telegram: "#tg-tide" }, hot: true }),
];

/** The Graduating lane's first rows. */
export const GRADUATING_LANE: readonly DesktopCoin[] = [
  coin("SNOW", "Snowball", { kind: "graduating", progress: 99, priceUsd: "0.0000521", marketCap: "$52.1K", change: { text: "+1.4%", dir: "up" }, links: { x: "#x-snow", telegram: "#tg-snow" }, hot: true }),
  coin("STONE", "Stone Cut", { kind: "graduating", progress: 92, priceUsd: "0.0000482", marketCap: "$48.2K", change: { text: "+7.0%", dir: "up" }, links: { x: "#x-stone", web: "#web-stone", telegram: "#tg-stone" }, verified: true }),
  coin("LOOM", "Loom", { kind: "graduating", progress: 73.8, priceUsd: "0.0000389", marketCap: "$38.9K", change: { text: "+16.8%", dir: "up" }, links: { web: "#web-loom" } }),
];

/** The Graduated lane's first row, and August further down. */
export const GRADUATED_LANE: readonly DesktopCoin[] = [
  coin("RCLUB", "RCLUB", { kind: "graduated", priceUsd: "0.0000618", marketCap: "$61.8K", change: { text: "−2.4%", dir: "down" }, age: "1d", spark: RCLUB_LINE }),
  coin("AUG", "August", { kind: "graduated", priceUsd: "0.000148", marketCap: "$148K", change: { text: "+3.8%", dir: "up" }, age: "2h", spark: AUG_LINE }),
];

/** The footer's quick buy on the board: 2 SUI, enough in the wallet. */
export const QUICK_BUY_2_SUI: QuickBuySetting = { amount: "2", coin: "SUI", enough: true, signs: true };

/**
 * Worst cases the board does not draw: no price yet, a long name and ticker, no links, and the
 * two coins with nothing to put in the money column. They are not the same case and must not read
 * the same: Fresh Launch has no 24-hour move because it launched a minute ago, which is "New";
 * Dormant has none because nobody has traded it in a day, which is a dash and a reason.
 */
export const EDGE_COINS: readonly DesktopCoin[] = [
  coin("FRESH", "Fresh Launch", { progress: 0, age: "now", young: true }),
  coin("DORMANT", "Dormant", { progress: 38, priceUsd: "0.0000210", marketCap: "$21K", age: "3d" }),
  coin("SUPERLONGTICKER", "The Extremely Long Coin Name That Keeps Going", { progress: 57, priceUsd: "0.0001234", marketCap: "$123.4K", change: { text: "+1284%", dir: "up" }, age: "12h", links: { x: "#x", web: "#web", telegram: "#tg" }, hot: true, verified: true }),
  // A day without a trade, and a market cap with almost no money behind it.
  coin("STILL", "Still", { progress: 2, priceUsd: "0.0030400", marketCap: "$3M", thinCap: "Only $144 is behind this market cap", age: "3d", holders: 2, activity: {
    volume: { window: "24h", text: null, label: "No trades in 24 hours" }, lastTrade: { side: "sell", usd: "$31.40", age: "2d", label: "Last trade: a sell of $31.40 2d ago" } } }),
  coin("QUIET", "Quiet", { progress: 41, priceUsd: "0.0000410", marketCap: "$41K", change: { text: "0.0%", dir: "flat" }, age: "1d" }),
];

/** The grid view's extras for the New lane on the board: each card's creator and day line, by ticker. */
const GRID_EXTRAS: Readonly<Record<string, readonly [string, readonly number[]]>> = {
  MOON: ["Mira", [0, 0.064, 0.068, 1]],
  PICO: ["Juno", [0, 0.268, 1, 0.788]],
  HALO: ["Sol", [0, 0.932, 0.24, 1]],
  PLANET: ["Sol", [0.32, 0, 0.484, 1]],
  RAD: ["Reed", [0.888, 1, 0, 0.352]],
  EMBER: ["Kai", [0.296, 0.332, 0, 0.772, 1]],
  FERN: ["Mira", [0, 0.44, 0.988, 0.856, 1, 0.988]],
  QUILL: ["Nova", [0.296, 0, 0.112, 0.528, 0.752, 0.844, 1]],
  TIDE: ["Juno", [0.872, 0.652, 0.548, 1, 0.332, 0.72, 0, 0.12]],
};

/** The New lane as grid cards. */
export const NEW_GRID: readonly DesktopCoin[] = NEW_LANE.map((entry) => {
  const [creator, spark] = GRID_EXTRAS[entry.symbol]!;
  return { ...entry, creator: { name: `@${creator}`, avatar: null }, spark };
});

const vol = (text: string | null, window = "24h") => ({ volume: { window, text, label: text ? `${window} volume: ${text}` : `${window} volume unavailable` } });

/**
 * The picture card's states, one card each: hot and bonding with a real picture, 90%+ (the gold
 * bar), graduated, falling, no trades in the window (an explained change dash, no volume), a holder's card with
 * Sell, a long name, a picture that 404s, and a coin that is not yet priced. `HOLD` is held.
 */
export const PICTURE_CARD_STATES: readonly DesktopCoin[] = [
  coin("HELM", "Helmet", { logo: "/blast-ui/coins/v1-helmet.jpg", progress: 46, priceUsd: "0.0000412", marketCap: "$41.2K", change: { text: "+212%", dir: "up" }, changePeriod: "1 hour", age: "52m", holders: 318, hot: true, standout: { change: true, volume: true, marketCap: true, holders: true }, activity: { ...vol("$18.4K", "1h"), recentVolume: { text: "$2.3K", label: "5m volume: $2.3K" } }, spark: [0, 0.1, 0.35, 0.3, 0.7, 1], creator: { name: "helmsman", avatar: null }, links: { x: "#x-helm", web: "#web-helm" } }),
  coin("WHEEL", "Wheels", { logo: "/blast-ui/coins/v1-wheels.jpg", kind: "graduating", progress: 94, priceUsd: "0.0000688", marketCap: "$68.8K", change: { text: "+38.2%", dir: "up" }, age: "4h", holders: 1240, activity: vol("$96.1K"), spark: [0, 0.2, 0.5, 0.45, 0.9, 1] }),
  { ...GRADUATED_LANE[1]!, logo: "/blast-ui/coins/v1-manifest.jpg", holders: 5820, activity: vol("$1.2M"), hot: true },
  coin("SLIDE", "Slide", { progress: 21, priceUsd: "0.0000088", marketCap: "$8.8K", change: { text: "−41.5%", dir: "down" }, age: "3h", holders: 64, activity: vol("$2.1K"), spark: [1, 0.8, 0.85, 0.4, 0.2, 0] }),
  coin("NAP", "Long Nap", { progress: 8, priceUsd: "0.0000052", marketCap: "$5.2K", changeMissing: "no-trades", age: "2d", holders: 0, activity: vol("$0") }),
  coin("HOLD", "Bag Holder", { logo: "/blast-ui/coins/v1-ourblastbot.jpg", progress: 63, priceUsd: "0.0000251", marketCap: "$25.1K", change: { text: "+12.4%", dir: "up" }, age: "6h", holders: 211, activity: { ...vol("$6.3K"), tradeSides: { buys: "41", sells: "12", label: "41 buys and 12 sells in 24 hours" } }, spark: [0.2, 0, 0.4, 0.6, 0.55, 1], creator: { name: "bagqueen", avatar: null }, links: { x: "#x-hold", web: "#web-hold", telegram: "#tg-hold" } }),
  coin("SUPERLONGTICKER", "The Extremely Long Coin Name That Keeps Going", { progress: 57, priceUsd: "0.0001234", marketCap: "$123.4K", change: { text: "+1284%", dir: "up" }, age: "12h", holders: 12_400, activity: vol("$310K"), spark: [0, 0.5, 0.4, 1], creator: { name: "averyveryverylongcreatorhandle2026", avatar: null }, links: { x: "#x-long" } }),
  coin("BROKE", "Broken Picture", { logo: "/worst-case-coin-404.png", progress: 35, priceUsd: "0.0000190", marketCap: "$19K", change: { text: "+4.1%", dir: "up" }, age: "1h", holders: 37, activity: vol(null) }),
  coin("FRESH", "Fresh Launch", { progress: 0, age: "now", young: true }),
];

/** The held coins in `PICTURE_CARD_STATES`: their cards show Sell. */
export const PICTURE_CARD_HELD: ReadonlySet<string> = new Set(["HOLD"]);
