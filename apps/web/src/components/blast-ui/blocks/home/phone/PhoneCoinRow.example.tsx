import type { KitExample } from "../../../kit/catalog/example.ts";
import type { PhoneCoin } from "./coin.ts";
import { BOARD_GRADUATED, BOARD_NEW, BUSY_ACTIVITY, BUSY_HOLDER_CHANGE, FIRST_BUY_ACTIVITY, HEAVY_ACTIVITY, LOST_HOLDER_CHANGE, QUIET_ACTIVITY } from "./example-phone-coins.ts";
import { TabsExample } from "./example-phone-live.tsx";
import { LaunchesExample, LiveRowExample, RowsExample, type RowsExampleRow } from "./example-phone-lists.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";

const MOON = BOARD_NEW[0]!;
const EMBER = BOARD_NEW[5]!;
const RAD = BOARD_NEW[4]!;
const AUG = BOARD_GRADUATED[0]!;

const launches = (lane: number, name: string) => (
  <PhoneStage>
    <StageSection>
      <TabsExample filter={{ "aria-label": `${name} filters`, on: false, open: false }} tab="launches" view="list" />
      <LaunchesExample lane={lane} loading />
    </StageSection>
  </PhoneStage>
);

const publication = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";

const STATES: readonly RowsExampleRow[] = [
  { coin: { ...MOON, key: "fresh", symbol: "FRESH", name: "Fresh Launch", priceUsd: null, marketCap: null, change: null, progress: 0, age: "now", young: true, links: {} }, lane: "new" },
  { coin: { ...EMBER, key: "long", symbol: "SUPERLONGTICKER", name: "A Very Long Coin Name Indeed", hot: true }, lane: "new" },
  { coin: { ...RAD, key: "busy" }, lane: "new", busy: true },
  // Keep the publication link next to the ticker, with and without Sell.
  { coin: { ...MOON, key: "bots", symbol: "AUTOBOTS", name: "Autobots", postQuantum: publication }, lane: "new" },
  { coin: { ...EMBER, key: "long-held", symbol: "LONG", name: "Long", postQuantum: publication, change: null }, lane: "new", held: true },
  { coin: { ...MOON, key: "held" }, lane: "new", held: true },
  { coin: { ...EMBER, key: "held-long", address: "0x4", symbol: "SUPERLONGTICKER", name: "A Very Long Coin Name Indeed", hot: true }, lane: "new", held: true },
  { coin: { ...RAD, key: "held-busy" }, lane: "new", busy: true, held: true },
  // Held but unsellable (no decimals yet): touch hides Sell and the bolt keeps its usual place.
  { coin: { ...MOON, key: "held-off" }, lane: "new", held: "disabled" },
  // A full precision preset and Sell must still fit inside one row.
  { coin: { ...MOON, key: "held-precise" }, lane: "new", held: true, quickBuy: { amount: "12345678901.123456789", coin: "SUI", enough: true, signs: true } },
  { coin: { ...EMBER, key: "held-usdc" }, lane: "new", held: true, quickBuy: { amount: "1930.12", coin: "USDC", enough: true, signs: true } },
  { coin: { ...MOON, key: "short" }, lane: "new", quickBuy: { amount: "500", coin: "SUI", enough: false, signs: true } },
  // A 75% share and a whole USDC wallet: the pill shows them cut short ("105", "1.93K"), clear of the market cap.
  { coin: { ...RAD, key: "share" }, lane: "new", quickBuy: { amount: "105.075", coin: "SUI", enough: true, signs: true } },
  { coin: { ...EMBER, key: "usdc" }, lane: "new", quickBuy: { amount: "1930.12", coin: "USDC", enough: true, signs: true } },
  { coin: { ...EMBER, key: "pop" }, lane: "new", pop: { id: 1, side: "buy", usd: 250 } },
  // The reported row (2026-12-10): links, age, holders falling, volume, buys and sells, all at once.
  { coin: { ...EMBER, key: "loaded", symbol: "LONG", name: "Long Data", age: "31m", holders: 10, holderChange: LOST_HOLDER_CHANGE,
    links: { x: "#x", web: "#web", telegram: "#tg" }, activity: BUSY_ACTIVITY, hot: false }, lane: "new" },
  // The same line with every figure at the top of its scale, and the bolt and Sell both taking room.
  { coin: { ...MOON, key: "loaded-heavy", symbol: "HEAVY", name: "Heavy", age: "1,284h", holders: 18_412, holderChange: BUSY_HOLDER_CHANGE,
    links: { x: "#x", web: "#web", telegram: "#tg" }, activity: HEAVY_ACTIVITY, hot: true }, lane: "new", held: true },
  // Nobody has bought it yet and it carries links: the First buy press and the links share the line,
  // which is the one case where the press is not the line's last part (2026-12-10).
  { coin: { ...MOON, key: "first-buy-links", symbol: "FIRST", name: "First Buy With Links", postQuantum: publication, age: "2m", young: true,
    links: { x: "#x", web: "#web", telegram: "#tg" }, activity: FIRST_BUY_ACTIVITY }, lane: "new" },
  // A day without a trade: the last one, no move, and a market cap with almost no money behind it.
  { coin: { ...MOON, key: "quiet", symbol: "QUIET", name: "Quiet", age: "3d", change: null, marketCap: "$3M", thinCap: "Only $144 is behind this market cap", activity: QUIET_ACTIVITY }, lane: "new" },
  { coin: { ...MOON, key: "quiet-held", symbol: "QUIET", name: "Quiet", age: "3d", change: null, activity: QUIET_ACTIVITY }, lane: "new", held: true },
  { coin: { ...BOARD_NEW[12]!, key: "sui", symbol: "SUI", name: "Sui" }, lane: "graduating", quickBuy: null },
  { coin: { ...AUG, key: "gradv", verified: true, priceUsd: null, change: null }, lane: "graduated" },
];


/**
 * The worst data a real coin can carry on the phone, shared with the card example: every figure
 * missing, the longest name and ticker, emoji, CJK and RTL names, an unbreakable forty-character
 * name, a logo that 404s, and figures at both ends of the scale.
 */
export const WORST_PHONE: readonly PhoneCoin[] = [
  // Seconds old: no trade yet, so no price, no market cap and no 24h window.
  { key: "w-fresh", href: "#w-fresh", symbol: "FRESH", name: "Fresh Launch", logo: null, kind: "bonding", progress: 0,
    priceUsd: null, marketCap: null, change: null, age: "0s", links: {}, hot: false, verified: false, tone: "neutral" },
  // The longest ticker and name metadata allows, every tag and link on.
  { key: "w-long", href: "#w-long", symbol: "GIGACHADSUPERCYCLE2026", name: "Gigachad Super Cycle Twenty Twenty Six Edition",
    logo: null, kind: "bonding", progress: 57, priceUsd: "0.0001234", marketCap: "$123.4K", change: { text: "+1284%", dir: "up" },
    age: "12h", links: { x: "#x", web: "#web", telegram: "#tg" }, hot: true, verified: true, spark: [0, 9, 4, 25],
    postQuantum: "8kZkqTkEwhPp9kZkqTkEwhPp9kZkqTkEwhPp9kZkqTkE",
    creator: { name: "@averyveryverylongcreatorhandle2026", avatar: null }, tone: "warn" },
  // One letter, and a logo that 404s: the tile must fall back to the letter.
  { key: "w-one", href: "#w-one", symbol: "X", name: "A", logo: "/worst-case-logo-404.png", kind: "bonding", progress: 100,
    priceUsd: "0.5", marketCap: "$0", change: { text: "0.0%", dir: "flat" }, age: "1d", links: {}, hot: false, verified: false,
    creator: { name: "@jo", avatar: null }, tone: "cyan" },
  // Pure emoji, as memecoin metadata often is.
  { key: "w-emoji", href: "#w-emoji", symbol: "\ud83e\udd8a\ud83d\ude80", name: "\ud83e\udd8a\ud83d\ude80\ud83d\udc8e\ud83d\ude4c", logo: null, kind: "bonding", progress: 42,
    priceUsd: "0.0000094", marketCap: "$9.4K", change: { text: "+6.0%", dir: "up" }, age: "3m", links: { x: "#x" }, hot: false,
    verified: false, spark: [0, 12, 3, 25], creator: { name: "@\ud83e\udd8a\ud83d\ude80", avatar: null }, tone: "violet" },
  // CJK and Arabic (RTL).
  { key: "w-cjk", href: "#w-cjk", symbol: "\u67f4\u72ac", name: "\u67f4\u72ac\u30b3\u30a4\u30f3", logo: null, kind: "bonding", progress: 12,
    priceUsd: "0.0000064", marketCap: "$6.4K", change: { text: "\u22121.8%", dir: "down" }, age: "5h", links: { x: "#x" }, hot: true,
    verified: false, spark: [25, 8, 10, 0], creator: { name: "@\u738b\u79c0\u82f1", avatar: null }, tone: "neutral" },
  { key: "w-rtl", href: "#w-rtl", symbol: "\u0642\u0645\u0631", name: "\u0639\u0645\u0644\u0629 \u0627\u0644\u0642\u0645\u0631 \u0627\u0644\u0630\u0647\u0628\u064a", logo: null, kind: "bonding",
    progress: 88, priceUsd: "0.0000071", marketCap: "$7.1K", change: { text: "+2.0%", dir: "up" }, age: "6h", links: { x: "#x", web: "#web" },
    hot: false, verified: true, spark: [0, 20, 9, 25], creator: { name: "@\u0646\u0648\u0631 \u0627\u0644\u0647\u062f\u0649", avatar: null }, tone: "cyan" },
  // Forty characters with no space and nowhere to break.
  { key: "w-nobreak", href: "#w-nobreak", symbol: "UNSTOPPABLEMEMECOIN", name: "unstoppablememecoinsupercyclewagmi202612",
    logo: null, kind: "bonding", progress: 31, priceUsd: "0.0000171", marketCap: "$17.1K", change: { text: "+11.8%", dir: "up" },
    age: "7h", links: { x: "#x", web: "#web" }, hot: false, verified: false, spark: [0, 5, 18, 25],
    creator: { name: "@unstoppablememecoindeployer2026", avatar: null }, tone: "warn" },
  // Both ends of the scale.
  { key: "w-huge", href: "#w-huge", symbol: "ASTRO", name: "Astronomical", logo: null, kind: "bonding", progress: 99.9,
    priceUsd: "123456.789", marketCap: "$1.2T", change: { text: "+9.9M%", dir: "up" }, age: "1,284h",
    links: { x: "#x", web: "#web", telegram: "#tg" }, hot: true, verified: true, spark: [0, 1, 12, 25],
    creator: { name: "@a", avatar: null }, tone: "warn" },
  // A total loss, and a creator picture that 404s.
  { key: "w-zero", href: "#w-zero", symbol: "RUGGED", name: "Rugged", logo: null, kind: "bonding", progress: 0.4,
    priceUsd: "0", marketCap: "$0", change: { text: "\u2212100.0%", dir: "down" }, age: "2d", links: {}, hot: false, verified: false,
    spark: [25, 20, 5, 0], creator: { name: "@brokenpicture", avatar: "/worst-case-avatar-404.png" }, tone: "neutral" },
];

/** The same coins as the Graduated lane draws them: no ring, name first, ticker and price. */
export const WORST_PHONE_GRADUATED: readonly PhoneCoin[] = WORST_PHONE.map((coin) => ({
  ...coin,
  kind: "graduated",
  progress: null,
}));

/**
 * The worst name and the worst meta line together, on a held row, so Sell and Buy both squeeze them.
 * The line is what decides the row's height, so a worst case without holders, volume and trade
 * counts never tested it (2026-12-10). The first coin keeps its empty line, because a launch with
 * nothing to say is its own case.
 */
const worstMeta = (coin: PhoneCoin, index: number): PhoneCoin => index === 0 ? coin : {
  ...coin,
  holders: index % 2 ? 18_412 : 10,
  holderChange: index % 2 ? BUSY_HOLDER_CHANGE : LOST_HOLDER_CHANGE,
  activity: index % 2 ? HEAVY_ACTIVITY : BUSY_ACTIVITY,
};

const WORST_ROWS: readonly RowsExampleRow[] = WORST_PHONE.map((coin, index) => ({ coin: worstMeta(coin, index), lane: "new" as const, held: true }));
const WORST_GRADUATED_ROWS: readonly RowsExampleRow[] = WORST_PHONE_GRADUATED.map((coin, index) => ({ coin: worstMeta(coin, index), lane: "graduated" as const, held: true }));

const examples: KitExample[] = [
  { id: "phone-coin-row", title: "Launches, New lane, as on the board", frame: "phone", height: 844, render: () => launches(0, "New") },
  { id: "phone-coin-row-graduating", title: "Launches, Graduating lane (no age)", frame: "phone", height: 844, render: () => launches(1, "Graduating") },
  { id: "phone-coin-row-graduated", title: "Launches, Graduated lane: line rows", frame: "phone", height: 844, render: () => launches(2, "Graduated") },
  {
    id: "phone-coin-row-copy",
    title: "Separate copy, publication and trade actions",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <div data-phone-home="">
          <RowsExample rows={[
            { coin: { ...RAD, address: "0x2", activity: FIRST_BUY_ACTIVITY }, lane: "new" },
            { coin: { ...MOON, address: "0x3", activity: FIRST_BUY_ACTIVITY, symbol: "WWWWWWWWWWWW", postQuantum: publication }, lane: "new" },
            { coin: { ...EMBER, address: "0x4", symbol: "WWWWWWWWWWWW", hot: false }, lane: "new", held: true },
            { coin: { ...MOON, key: "pending-copy", address: "0x5", name: "Pending Moon", postQuantum: publication }, lane: "new" },
            { coin: { ...MOON, key: "held-copy", address: "0x5", name: "Held Moon", postQuantum: publication }, lane: "new", held: true },
          ]} />
        </div>
      </PhoneStage>
    ),
  },
  {
    id: "phone-coin-row-states",
    title: "Rows: unpriced, long ticker, buying, held with Sell, not enough, trade bubble, a fully loaded meta line, pay coin, graduated without a price",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <StageSection>
          <RowsExample rows={STATES} />
        </StageSection>
      </PhoneStage>
    ),
  },
  {
    id: "phone-coin-row-live",
    title: "Row taking live trades",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <StageSection>
          <LiveRowExample coin={MOON} />
        </StageSection>
      </PhoneStage>
    ),
  },
  {
    // A presale is a normal lane row: the Presale pill, its fill as the lead and ring, backers, and its raise in the market cap's place.
    id: "phone-coin-row-presale",
    title: "Presales beside curves: New at 18%, Bonding at 73% and a full one with an allowlist (commit only)",
    frame: "phone",
    height: 520,
    render: () => (
      <PhoneStage>
        <div data-phone-home="">
          <RowsExample rows={[
            { coin: { ...BOARD_NEW[0]!, address: "0x1" }, lane: "new" },
            { coin: { ...BOARD_NEW[1]!, key: "kelp", address: "0x2", href: "#kelp", symbol: "KELP", name: "Kelp", progress: 18.4, priceUsd: null, marketCap: null, change: null, age: null, presale: { raised: "$1.8K", target: "$10K", backers: 23, clock: "6h left" } }, lane: "new", quickBuy: { amount: "10", coin: "SUI", enough: true, signs: false } },
            { coin: { ...BOARD_NEW[2]!, key: "tide", address: "0x3", href: "#tide", symbol: "TIDE", name: "Tidal", kind: "graduating", progress: 73.1, priceUsd: null, marketCap: null, change: null, verified: true, presale: { raised: "$29.2K", target: "$40K", backers: 388, clock: "11d left" } }, lane: "graduating", quickBuy: { amount: "10", coin: "SUI", enough: true, signs: false } },
            { coin: { ...BOARD_NEW[2]!, key: "halo", address: "0x4", href: "#halo", symbol: "HALO", name: "Halo", kind: "graduating", progress: 100, priceUsd: null, marketCap: null, change: null, presale: { raised: "$10.4K", target: "$10K", backers: 388, clock: "23h left", allowlisted: true } }, lane: "graduating", quickBuy: { amount: "10", coin: "SUI", enough: true, signs: false } },
          ]} />
        </div>
      </PhoneStage>
    ),
  },
  {
    id: "phone-coin-row-worst",
    title: "Worst case: no figures, longest name and ticker, emoji, CJK, RTL, unbreakable, $1.2T, every meta figure at once",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <StageSection>
          <RowsExample rows={WORST_ROWS} />
        </StageSection>
      </PhoneStage>
    ),
  },
  {
    id: "phone-coin-row-worst-graduated",
    title: "Worst case as line rows: longest ticker, no price, no market cap",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <StageSection>
          <RowsExample heading="Graduated" rows={WORST_GRADUATED_ROWS} />
        </StageSection>
      </PhoneStage>
    ),
  },
];

export default examples;
