import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_GRADUATED, BOARD_NEW } from "./example-phone-coins.ts";
import { WORST_PHONE } from "./PhoneCoinRow.example.tsx";
import { TabsExample } from "./example-phone-live.tsx";
import { LaunchesExample, LiveRowExample, RowsExample, type RowsExampleRow } from "./example-phone-lists.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";
import { PICTURE_CARD_HELD, PICTURE_CARD_STATES } from "../desktop/example-coins.ts";

const MOON = BOARD_NEW[0]!;
const EMBER = BOARD_NEW[5]!;
const RAD = BOARD_NEW[4]!;
const AUG = BOARD_GRADUATED[0]!;

const grid = (lane: number, name: string) => (
  <PhoneStage>
    <StageSection>
      <TabsExample filter={{ "aria-label": `${name} filters`, on: false, open: false }} tab="launches" view="grid" />
      <LaunchesExample lane={lane} loading view="grid" />
    </StageSection>
  </PhoneStage>
);

const STATES: readonly RowsExampleRow[] = [
  { coin: { ...MOON, key: "fresh", symbol: "FRESH", name: "Fresh Launch", priceUsd: null, marketCap: null, change: null, progress: 0, age: "now", young: true, spark: undefined, creator: undefined }, lane: "new" },
  { coin: { ...EMBER, key: "long", symbol: "SUPERLONGTICKER", name: "A Very Long Coin Name Indeed", creator: { name: "@averyveryverylongcreatorhandle", avatar: null } }, lane: "new" },
  { coin: { ...RAD, key: "busy" }, lane: "new", busy: true },
  { coin: { ...MOON, key: "short" }, lane: "new", quickBuy: { amount: "500", coin: "SUI", enough: false, signs: true } },
  { coin: { ...EMBER, key: "pop" }, lane: "new", pop: { id: 1, side: "buy", usd: 250 } },
  { coin: { ...BOARD_NEW[12]!, key: "sui", symbol: "SUI", name: "Sui" }, lane: "new", quickBuy: null },
  { coin: { ...AUG, key: "gradv", verified: true }, lane: "graduated" },
];

const PICTURES: readonly RowsExampleRow[] = PICTURE_CARD_STATES.map((coin) => ({ coin, lane: coin.kind === "graduated" ? "graduated" : "new", held: PICTURE_CARD_HELD.has(coin.key) }));

const examples: KitExample[] = [
  {
    id: "phone-coin-card-pictures",
    title: "Picture cards: hot, gold, graduated, falling, no trades, held, long name, broken picture",
    frame: "phone",
    height: 1400,
    render: () => (
      <PhoneStage>
        <StageSection>
          <RowsExample rows={PICTURES} view="grid" />
        </StageSection>
      </PhoneStage>
    ),
  },
  { id: "phone-coin-card", title: "Launches as a grid, New lane, as on the board", frame: "phone", height: 844, render: () => grid(0, "New") },
  { id: "phone-coin-card-graduated", title: "Launches as a grid, Graduated lane", frame: "phone", height: 844, render: () => grid(2, "Graduated") },
  {
    id: "phone-coin-card-states",
    title: "Cards: unpriced, long name and handle, buying, not enough, trade bubble, pay coin, verified",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <StageSection>
          <RowsExample rows={STATES} view="grid" />
        </StageSection>
      </PhoneStage>
    ),
  },
  {
    id: "phone-coin-card-live",
    title: "Card taking live trades",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <StageSection>
          <LiveRowExample coin={MOON} view="grid" />
        </StageSection>
      </PhoneStage>
    ),
  },
  {
    id: "phone-coin-card-worst",
    title: "Worst case: no market cap, longest name and handle, emoji, CJK, RTL, a picture that 404s",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <StageSection>
          <RowsExample rows={WORST_PHONE.map((coin) => ({ coin, lane: "new" as const }))} view="grid" />
        </StageSection>
      </PhoneStage>
    ),
  },
];

export default examples;
