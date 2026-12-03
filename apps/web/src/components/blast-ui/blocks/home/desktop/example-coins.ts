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
  coin("RCLUB", "RCLUB", { kind: "graduated", marketCap: "$61.8K", change: { text: "−2.4%", dir: "down" }, age: "1d", spark: RCLUB_LINE }),
  coin("AUG", "August", { kind: "graduated", marketCap: "$148K", change: { text: "+3.8%", dir: "up" }, age: "2h", spark: AUG_LINE }),
];

/** The footer's quick buy on the board: 2 SUI, enough in the wallet. */
export const QUICK_BUY_2_SUI: QuickBuySetting = { amount: "2", coin: "SUI", enough: true };

/** Worst cases the board does not draw: no price yet, a long name and ticker, no links. */
export const EDGE_COINS: readonly DesktopCoin[] = [
  coin("FRESH", "Fresh Launch", { progress: 0, age: "now" }),
  coin("SUPERLONGTICKER", "The Extremely Long Coin Name That Keeps Going", { progress: 57, priceUsd: "0.0001234", marketCap: "$123.4K", change: { text: "+128.4%", dir: "up" }, age: "12h", links: { x: "#x", web: "#web", telegram: "#tg" }, hot: true, verified: true }),
  coin("QUIET", "Quiet", { progress: 41, priceUsd: "0.0000410", marketCap: "$41K", change: { text: "0.0%", dir: "flat" }, age: "1d" }),
];
