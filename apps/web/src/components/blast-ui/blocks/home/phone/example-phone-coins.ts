/*
 * The frozen board's three Launches lanes, first frame, as phone coins. Example data only:
 * the screen maps real coins into the same shape.
 */
import type { CoinActivityView } from "../CoinActivity.tsx";
import type { PhoneCoin } from "./coin.ts";
import type { PhoneTickerLeader } from "./PhoneTicker.tsx";

export const BOARD_NEW: readonly PhoneCoin[] = [
  { key: "moon", href: "#moon", symbol: "MOON", name: "Paper Moon", logo: null, kind: "bonding", progress: 24, priceUsd: "0.0000094", marketCap: "$9.4K", change: { text: "+1.8%", dir: "up" }, age: "2m", links: { x: "#x-moon" }, hot: false, verified: false, spark: [0,  11.5,  25,  6.9], creator: { name: "@tidewatch", avatar: null }, tone: "neutral" },
  { key: "pico", href: "#pico", symbol: "PICO", name: "Pico", logo: null, kind: "bonding", progress: 19, priceUsd: "0.0000067", marketCap: "$6.7K", change: { text: "+5.3%", dir: "up" }, age: "6m", links: { x: "#x-pico", web: "#web-pico", telegram: "#telegram-pico" }, hot: false, verified: false, spark: [0,  7.4,  25,  21.9], creator: { name: "@mintmaxi", avatar: null }, tone: "warn" },
  { key: "halo", href: "#halo", symbol: "HALO", name: "Halo", logo: null, kind: "bonding", progress: 18, priceUsd: "0.0000064", marketCap: "$6.4K", change: { text: "+7.6%", dir: "up" }, age: "13m", links: { x: "#x-halo", web: "#web-halo" }, hot: false, verified: false, spark: [0,  20.1,  8.3,  25], creator: { name: "@tidewatch", avatar: null }, tone: "neutral" },
  { key: "planet", href: "#planet", symbol: "PLANET", name: "Little Planet", logo: null, kind: "bonding", progress: 13, priceUsd: "0.0000049", marketCap: "$4.9K", change: { text: "+1.5%", dir: "up" }, age: "38m", links: { x: "#x-planet", telegram: "#telegram-planet" }, hot: false, verified: false, spark: [13,  0,  12,  25], creator: { name: "@quietcrab", avatar: null }, tone: "violet" },
  { key: "rad", href: "#rad", symbol: "RAD", name: "Radial", logo: null, kind: "bonding", progress: 32, priceUsd: "0.000013", marketCap: "$12.6K", change: { text: "+2.9%", dir: "up" }, age: "41m", links: { x: "#x-rad", web: "#web-rad", telegram: "#telegram-rad" }, hot: true, verified: false, spark: [7.3,  23.6,  0,  25], creator: { name: "@tidewatch", avatar: null }, tone: "cyan" },
  { key: "ember", href: "#ember", symbol: "EMBER", name: "Ember", logo: null, kind: "bonding", progress: 17.6, priceUsd: "0.0000097", marketCap: "$9.7K", change: { text: "−6.0%", dir: "down" }, age: "45m", links: { x: "#x-ember" }, hot: false, verified: true, spark: [25,  4.9,  8.3,  0], creator: { name: "@moonsmith", avatar: null }, tone: "violet" },
  { key: "fern", href: "#fern", symbol: "FERN", name: "Fern", logo: null, kind: "bonding", progress: 13.7, priceUsd: "0.0000076", marketCap: "$7.6K", change: { text: "+0.8%", dir: "up" }, age: "1h", links: { x: "#x-fern" }, hot: false, verified: false, spark: [0,  25,  8.3,  15.2], creator: { name: "@tidewatch", avatar: null }, tone: "warn" },
  { key: "quill", href: "#quill", symbol: "QUILL", name: "Quill", logo: null, kind: "bonding", progress: 32.9, priceUsd: "0.000018", marketCap: "$17.6K", change: { text: "+4.8%", dir: "up" }, age: "1h", links: { x: "#x-quill", web: "#web-quill" }, hot: true, verified: false, spark: [0,  12.9,  16.9,  25], creator: { name: "@pumpkinpapa", avatar: null }, tone: "warn" },
  { key: "tide", href: "#tide", symbol: "TIDE", name: "Tide", logo: null, kind: "bonding", progress: 25.5, priceUsd: "0.000014", marketCap: "$13.8K", change: { text: "+0.2%", dir: "up" }, age: "1h", links: { x: "#x-tide" }, hot: true, verified: false, spark: [16.9,  0,  25,  18.3], creator: { name: "@moonsmith", avatar: null }, tone: "cyan" },
  { key: "moss", href: "#moss", symbol: "MOSS", name: "Moss", logo: null, kind: "bonding", progress: 13.4, priceUsd: "0.0000075", marketCap: "$7.5K", change: { text: "+4.1%", dir: "up" }, age: "1h", links: { x: "#x-moss", web: "#web-moss" }, hot: false, verified: false, spark: [1.7,  0,  15.1,  25], creator: { name: "@mintmaxi", avatar: null }, tone: "cyan" },
  { key: "lark", href: "#lark", symbol: "LARK", name: "Lark", logo: null, kind: "bonding", progress: 15.7, priceUsd: "0.0000087", marketCap: "$8.7K", change: { text: "−5.4%", dir: "down" }, age: "2h", links: { x: "#x-lark", web: "#web-lark", telegram: "#telegram-lark" }, hot: false, verified: false, spark: [25,  14.5,  5,  0], creator: { name: "@tidewatch", avatar: null }, tone: "cyan" },
  { key: "dune", href: "#dune", symbol: "DUNE", name: "Dune", logo: null, kind: "bonding", progress: 12.5, priceUsd: "0.0000070", marketCap: "$7K", change: { text: "+11.3%", dir: "up" }, age: "2h", links: { x: "#x-dune" }, hot: false, verified: false, spark: [0,  13.3,  16.5,  25], creator: { name: "@quietcrab", avatar: null }, tone: "neutral" },
  { key: "wren", href: "#wren", symbol: "WREN", name: "Wren", logo: null, kind: "bonding", progress: 10.6, priceUsd: "0.0000060", marketCap: "$6K", change: { text: "+5.6%", dir: "up" }, age: "2h", links: { web: "#web-wren" }, hot: false, verified: false, spark: [0,  18.9,  15.8,  25], creator: { name: "@moonsmith", avatar: null }, tone: "neutral" },
];

export const BOARD_GRADUATING: readonly PhoneCoin[] = [
  { key: "snow", href: "#snow", symbol: "SNOW", name: "Snowball", logo: null, kind: "graduating", progress: 99, priceUsd: "0.000052", marketCap: "$52.1K", change: { text: "+5.8%", dir: "up" }, age: "9h", links: { x: "#x-snow", web: "#web-snow", telegram: "#telegram-snow" }, hot: false, verified: false, spark: [0,  10.5,  20.2,  13.2,  20.3,  25,  16.6,  20.8,  16.9], creator: { name: "@quietcrab", avatar: null }, tone: "violet" },
  { key: "stone", href: "#stone", symbol: "STONE", name: "Stone Cut", logo: null, kind: "graduating", progress: 92, priceUsd: "0.000048", marketCap: "$48.2K", change: { text: "+80.1%", dir: "up" }, age: "1d", links: { x: "#x-stone", web: "#web-stone" }, hot: false, verified: true, spark: [0,  0.1,  1.7,  1.1,  1.8,  0.4,  1.2,  1.4,  3.2,  4.2,  4.5,  5.4,  9.2,  10.3,  10.3,  14,  16,  19.1,  18.7,  21.9,  22.9,  25], creator: { name: "@tidewatch", avatar: null }, tone: "cyan" },
  { key: "glint", href: "#glint", symbol: "GLINT", name: "Glint", logo: null, kind: "graduating", progress: 87, priceUsd: "0.000046", marketCap: "$45.8K", change: { text: "+29.9%", dir: "up" }, age: "20h", links: { x: "#x-glint", telegram: "#telegram-glint" }, hot: false, verified: true, spark: [0.6,  0,  4.5,  6,  10.7,  13.6,  13.1,  18.1,  21.4,  21.4,  20.7,  17.9,  16.2,  18.1,  20.7,  23.3,  25,  22.4,  24.5], creator: { name: "@quietcrab", avatar: null }, tone: "warn" },
  { key: "drift", href: "#drift", symbol: "DRIFT", name: "Drift", logo: null, kind: "graduating", progress: 81, priceUsd: "0.000029", marketCap: "$29K", change: { text: "−17.5%", dir: "down" }, age: "14h", links: { x: "#x-drift" }, hot: false, verified: false, spark: [23.6,  23.5,  25,  21,  16.4,  11.1,  14.6,  16.5,  15.2,  12.8,  7.8,  5.4,  0], creator: { name: "@moonsmith", avatar: null }, tone: "neutral" },
  { key: "prism", href: "#prism", symbol: "PRISM", name: "Prism", logo: null, kind: "graduating", progress: 77, priceUsd: "0.000041", marketCap: "$40.6K", change: { text: "+12.1%", dir: "up" }, age: "2d", links: { x: "#x-prism", web: "#web-prism" }, hot: false, verified: false, spark: [6.5,  5.4,  4.3,  0,  4.2,  10.5,  14.5,  11,  8.7,  14.9,  11.7,  13.1,  15.8,  19,  21,  24.1,  21.3,  25,  21.3,  18.3,  19,  18.2], creator: { name: "@degenfern", avatar: null }, tone: "cyan" },
  { key: "jade", href: "#jade", symbol: "JADE", name: "Jade", logo: null, kind: "graduating", progress: 73.5, priceUsd: "0.000039", marketCap: "$38.8K", change: { text: "+20.4%", dir: "up" }, age: "10h", links: { x: "#x-jade", telegram: "#telegram-jade" }, hot: true, verified: false, spark: [0,  5.5,  7.9,  6.5,  10.1,  13.8,  20.6,  20.4,  15.5,  25], creator: { name: "@quietcrab", avatar: null }, tone: "neutral" },
  { key: "kelp", href: "#kelp", symbol: "KELP", name: "Kelp", logo: null, kind: "graduating", progress: 71.1, priceUsd: "0.000037", marketCap: "$37.5K", change: { text: "+14.9%", dir: "up" }, age: "11h", links: { x: "#x-kelp", web: "#web-kelp" }, hot: false, verified: false, spark: [0,  6.4,  7.6,  9.1,  17.2,  18.7,  20,  17.4,  25,  22.2,  22.6], creator: { name: "@pumpkinpapa", avatar: null }, tone: "cyan" },
  { key: "loom", href: "#loom", symbol: "LOOM", name: "Loom", logo: null, kind: "graduating", progress: 69, priceUsd: "0.000036", marketCap: "$36.4K", change: { text: "+31.0%", dir: "up" }, age: "12h", links: { telegram: "#telegram-loom" }, hot: false, verified: false, spark: [0,  1,  5.4,  9.8,  9,  14.5,  16.1,  20.2,  22,  20.4,  25], creator: { name: "@degenfern", avatar: null }, tone: "violet" },
  { key: "mint", href: "#mint", symbol: "MINT", name: "Mint", logo: null, kind: "graduating", progress: 66.9, priceUsd: "0.000035", marketCap: "$35.4K", change: { text: "−2.1%", dir: "down" }, age: "13h", links: { x: "#x-mint", telegram: "#telegram-mint" }, hot: false, verified: false, spark: [9.9,  0,  1.4,  5.3,  19,  25,  17.6,  14.2,  6.2,  17.5,  14.5,  4.2], creator: { name: "@moonsmith", avatar: null }, tone: "cyan" },
  { key: "nova", href: "#nova", symbol: "NOVA", name: "Nova", logo: null, kind: "graduating", progress: 65, priceUsd: "0.000034", marketCap: "$34.4K", change: { text: "+26.1%", dir: "up" }, age: "14h", links: { x: "#x-nova", web: "#web-nova", telegram: "#telegram-nova" }, hot: false, verified: false, spark: [0.3,  0,  5.8,  5.7,  9.9,  6.3,  7.3,  13.2,  17.7,  13.3,  18.6,  19.2,  25], creator: { name: "@pumpkinpapa", avatar: null }, tone: "neutral" },
  { key: "onyx", href: "#onyx", symbol: "ONYX", name: "Onyx", logo: null, kind: "graduating", progress: 63.3, priceUsd: "0.000034", marketCap: "$33.5K", change: { text: "+15.4%", dir: "up" }, age: "15h", links: { x: "#x-onyx", web: "#web-onyx", telegram: "#telegram-onyx" }, hot: true, verified: false, spark: [0,  4.9,  2.7,  9.3,  10.8,  11.8,  14.4,  11.6,  19.2,  21.9,  21.6,  25,  19.9,  17.3], creator: { name: "@pixelape", avatar: null }, tone: "cyan" },
  { key: "pine", href: "#pine", symbol: "PINE", name: "Pine", logo: null, kind: "graduating", progress: 61.7, priceUsd: "0.000033", marketCap: "$32.6K", change: { text: "−4.9%", dir: "down" }, age: "16h", links: { x: "#x-pine", web: "#web-pine", telegram: "#telegram-pine" }, hot: false, verified: false, spark: [17.5,  24,  24.1,  19.5,  7.2,  16.3,  25,  14.8,  16.5,  21.4,  12.4,  8.4,  13.5,  0,  3.9], creator: { name: "@degenfern", avatar: null }, tone: "neutral" },
  { key: "reef", href: "#reef", symbol: "REEF", name: "Reef", logo: null, kind: "graduating", progress: 60.1, priceUsd: "0.000032", marketCap: "$31.8K", change: { text: "+26.7%", dir: "up" }, age: "17h", links: { web: "#web-reef", telegram: "#telegram-reef" }, hot: true, verified: false, spark: [0,  3.6,  5.6,  8.1,  8.3,  13.9,  12.3,  10.9,  8.4,  12.6,  15.8,  13.3,  16,  20.5,  25,  22.1], creator: { name: "@tidewatch", avatar: null }, tone: "neutral" },
];

// Each price is the row's own market cap over the standard 1,000,000,000 supply, because that is
// how the cap is worked out: a graduated coin cannot have one without the other.
export const BOARD_GRADUATED: readonly PhoneCoin[] = [
  { key: "aug", href: "#aug", symbol: "AUG", name: "August", logo: null, kind: "graduated", progress: null, priceUsd: "0.000148", marketCap: "$148K", change: { text: "+3.8%", dir: "up" }, age: "2h", links: {}, hot: false, verified: false, spark: [5.3, 0, 8.5, 25], creator: { name: "@moonsmith", avatar: null }, tone: "warn" },
  { key: "night", href: "#night", symbol: "NIGHT", name: "Night Shift", logo: null, kind: "graduated", progress: null, priceUsd: "0.000086", marketCap: "$86K", change: { text: "+0.4%", dir: "up" }, age: "6h", links: {}, hot: false, verified: false, spark: [19.5, 4.3, 14.1, 25, 0, 24.8], creator: { name: "@pixelape", avatar: null }, tone: "violet" },
  { key: "sun", href: "#sun", symbol: "SUN", name: "Sun", logo: null, kind: "graduated", progress: null, priceUsd: "0.000121", marketCap: "$121K", change: { text: "−1.9%", dir: "down" }, age: "12h", links: {}, hot: false, verified: false, spark: [25, 19.5, 3.7, 9.6, 13.3, 0, 1.1, 1.1, 8.4, 9.8, 6.2], creator: { name: "@mintmaxi", avatar: null }, tone: "warn" },
  { key: "vela", href: "#vela", symbol: "VELA", name: "Vela", logo: null, kind: "graduated", progress: null, priceUsd: "0.000094", marketCap: "$94K", change: { text: "+6.3%", dir: "up" }, age: "1d", links: {}, hot: false, verified: true, spark: [0.4, 0, 4.6, 3.1, 1.8, 0.5, 6.9, 14.3, 12.8, 15, 14.7, 20.5, 23.1, 22.6, 19.9, 18.6, 25, 21.6, 20, 17.2, 20.9, 19.8], creator: { name: "@degenfern", avatar: null }, tone: "cyan" },
  { key: "rclub", href: "#rclub", symbol: "RCLUB", name: "RCLUB", logo: null, kind: "graduated", progress: null, priceUsd: "0.0000618", marketCap: "$61.8K", change: { text: "−2.4%", dir: "down" }, age: "1d", links: {}, hot: false, verified: false, spark: [25, 24.6, 24.4, 17.6, 16.1, 8.8, 11.2, 14.3, 14.3, 21.2, 15.1, 13.5, 10.4, 6.3, 2, 8.9, 5, 0, 5.6, 1.5, 4.5, 8.3], creator: { name: "@pumpkinpapa", avatar: null }, tone: "neutral" },
  { key: "yarn", href: "#yarn", symbol: "YARN", name: "Yarn", logo: null, kind: "graduated", progress: null, priceUsd: "0.00014", marketCap: "$140K", change: { text: "+0.1%", dir: "up" }, age: "2d", links: {}, hot: false, verified: false, spark: [11.4, 7.1, 10.9, 11.9, 13.9, 17.8, 13, 11.7, 5.1, 0, 3.8, 6.6, 5.9, 10.9, 12.9, 14.1, 19.4, 25, 22, 23, 18.1, 12.1], creator: { name: "@quietcrab", avatar: null }, tone: "neutral" },
  { key: "zest", href: "#zest", symbol: "ZEST", name: "Zest", logo: null, kind: "graduated", progress: null, priceUsd: "0.000059", marketCap: "$59K", change: { text: "−1.8%", dir: "down" }, age: "2d", links: {}, hot: false, verified: false, spark: [16, 18.9, 22, 18, 18.8, 22.2, 25, 22.9, 20.3, 22.5, 21.7, 17.7, 19.5, 16.8, 16.2, 15.3, 11, 8.7, 4.7, 1.1, 0, 3], creator: { name: "@mintmaxi", avatar: null }, tone: "neutral" },
  { key: "birch", href: "#birch", symbol: "BIRCH", name: "Birch", logo: null, kind: "graduated", progress: null, priceUsd: "0.000119", marketCap: "$119K", change: { text: "+2.2%", dir: "up" }, age: "3d", links: {}, hot: false, verified: false, spark: [0, 1.2, 1.7, 5.4, 6.2, 5, 8.5, 8.7, 12.4, 14.5, 15.8, 15.4, 16.1, 20.5, 24.5, 25, 22.3, 21.7, 22, 19.9, 19.2, 16.3], creator: { name: "@tidewatch", avatar: null }, tone: "cyan" },
  { key: "cedar", href: "#cedar", symbol: "CEDAR", name: "Cedar", logo: null, kind: "graduated", progress: null, priceUsd: "0.000086", marketCap: "$86K", change: { text: "+7.4%", dir: "up" }, age: "3d", links: {}, hot: false, verified: false, spark: [5.9, 6.7, 3.9, 0, 4.5, 5.5, 8.5, 10.2, 13.5, 12.9, 11.3, 12.6, 14.3, 15, 18.5, 18.9, 21.2, 21, 24.6, 25, 24.1, 18.9], creator: { name: "@quietcrab", avatar: null }, tone: "violet" },
  { key: "delta", href: "#delta", symbol: "DELTA", name: "Delta", logo: null, kind: "graduated", progress: null, priceUsd: "0.000077", marketCap: "$77K", change: { text: "+7.3%", dir: "up" }, age: "4d", links: {}, hot: false, verified: false, spark: [4.7, 7.8, 6.4, 3.7, 2.6, 0.8, 0, 0.2, 1.5, 2.3, 2.7, 4.1, 9.9, 15.7, 17.4, 23, 22.6, 22.2, 22.4, 25, 19.3, 21.5], creator: { name: "@moonsmith", avatar: null }, tone: "cyan" },
  { key: "echo", href: "#echo", symbol: "ECHO", name: "Echo", logo: null, kind: "graduated", progress: null, priceUsd: "0.000066", marketCap: "$66K", change: { text: "−3.8%", dir: "down" }, age: "4d", links: {}, hot: false, verified: false, spark: [25, 21.5, 19, 16.9, 15.1, 11.5, 12.1, 11.1, 9.1, 11.5, 12, 11.2, 7.6, 4.1, 0, 2.7, 1.9, 3.9, 3.1, 1, 3.1, 5.3], creator: { name: "@quietcrab", avatar: null }, tone: "violet" },
  { key: "fjord", href: "#fjord", symbol: "FJORD", name: "Fjord", logo: null, kind: "graduated", progress: null, priceUsd: "0.000159", marketCap: "$159K", change: { text: "−1.5%", dir: "down" }, age: "5d", links: {}, hot: false, verified: false, spark: [15.4, 18.7, 23.2, 20.6, 18.4, 18.3, 22.4, 22.2, 22.5, 24.8, 25, 20.2, 15.5, 16.5, 12.8, 9.6, 5.1, 2.7, 0.3, 2.2, 0, 1.8], creator: { name: "@lunawhale", avatar: null }, tone: "warn" },
  { key: "grove", href: "#grove", symbol: "GROVE", name: "Grove", logo: null, kind: "graduated", progress: null, priceUsd: "0.000178", marketCap: "$178K", change: { text: "+3.2%", dir: "up" }, age: "5d", links: {}, hot: false, verified: false, spark: [0, 5.8, 15.1, 11.1, 9.7, 8.8, 16.1, 21.2, 16.8, 10.4, 21.3, 16.9, 8.3, 5.3, 14.7, 19.3, 10.2, 18.4, 25, 21.5, 23.9, 22.7], creator: { name: "@tidewatch", avatar: null }, tone: "violet" },
];

/**
 * What a row's gray meta line carries when a coin is actually trading: holders and their five-minute
 * move, the window's volume, its buys and sells, and the pool's liquidity. No example coin above
 * carries any of it, so the catalog never drew the line until these went in; a busy coin is the one
 * case that decides the row's height, so every list example needs one.
 */
export const BUSY_ACTIVITY: CoinActivityView = {
  volume: { window: "24h", text: "$1.7K", label: "$1,742 traded in the last 24 hours" },
  tradeSides: { buys: "19", sells: "8", label: "19 buys and 8 sells in the last 24 hours" },
  trades: { text: "27", label: "27 trades in the last 24 hours" },
  liquidity: { text: "$12.4K", label: "$12,400 of liquidity" },
};

/** The same line at the top of the scale: five-figure counts and a seven-figure pool. */
export const HEAVY_ACTIVITY: CoinActivityView = {
  volume: { window: "24h", text: "$184.2M", label: "$184,246,901 traded in the last 24 hours" },
  tradeSides: { buys: "18.4K", sells: "9.1K", label: "18,412 buys and 9,077 sells in the last 24 hours" },
  trades: { text: "27.5K", label: "27,489 trades in the last 24 hours" },
  liquidity: { text: "$12.4M", label: "$12,432,900 of liquidity" },
};

/** Nobody has traded it: the line carries the First buy press instead of figures. */
export const FIRST_BUY_ACTIVITY: CoinActivityView = {
  volume: { window: "24h", text: null, label: "No trades yet" },
  firstBuy: true,
};

/** Nobody traded it for a day: its last trade stands where the volume would. */
export const QUIET_ACTIVITY: CoinActivityView = {
  volume: { window: "24h", text: null, label: "No trades in 24 hours" },
  lastTrade: { side: "buy", usd: "$12.40", age: "3d", label: "Last trade: a buy of $12.40 3d ago" },
};

/** Holders arriving fast enough to draw the count pink (`fastHolderGrowth`), far in the future so it never expires mid-capture. */
export const BUSY_HOLDER_CHANGE = { count: 24, expiresAtMs: 4_102_444_800_000 } as const;

/** A holder count that just fell: the one case that puts a minus sign and its own window on the line. */
export const LOST_HOLDER_CHANGE = { count: -1, expiresAtMs: 4_102_444_800_000 } as const;

const move = (rank: number, symbol: string, text: string): PhoneTickerLeader => ({
  key: symbol, rank, symbol, name: symbol, href: `#${symbol.toLowerCase()}`, logo: null, change: { text, dir: text.startsWith("+") ? "up" : "down" },
});

/** Home's Top 10. The third and the tenth places are paid for, and nobody traded the fifth coin today. */
export const EXAMPLE_LEADERS: readonly PhoneTickerLeader[] = [
  move(1, "SEED", "+21.8%"), move(2, "MQ", "+10.6%"), move(3, "QNTM", "−2.7%"), move(4, "HIPPO", "+1.5%"),
  { ...move(5, "WIRE", ""), change: null },
  move(6, "BLUB", "+1.2%"), move(7, "JOEY", "+0.9%"), move(8, "MANIFEST", "−0.4%"), move(9, "BOD", "−1.1%"), move(10, "SWARM", "−3.6%"),
];
