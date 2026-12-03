import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_GRADUATED, BOARD_NEW } from "./example-phone-coins.ts";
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

const STATES: readonly RowsExampleRow[] = [
  { coin: { ...MOON, key: "fresh", symbol: "FRESH", name: "Fresh Launch", priceUsd: null, marketCap: null, change: null, progress: 0, age: "now", links: {} }, lane: "new" },
  { coin: { ...EMBER, key: "long", symbol: "SUPERLONGTICKER", name: "A Very Long Coin Name Indeed", hot: true }, lane: "new" },
  { coin: { ...RAD, key: "busy" }, lane: "new", busy: true },
  { coin: { ...MOON, key: "short" }, lane: "new", quickBuy: { amount: "500", coin: "SUI", enough: false } },
  { coin: { ...EMBER, key: "pop" }, lane: "new", pop: { id: 1, side: "buy", usd: 250 } },
  { coin: { ...BOARD_NEW[12]!, key: "sui", symbol: "SUI", name: "Sui" }, lane: "graduating", quickBuy: null },
  { coin: { ...AUG, key: "gradv", verified: true, spark: undefined, change: null }, lane: "graduated" },
];

const examples: KitExample[] = [
  { id: "phone-coin-row", title: "Launches, New lane, as on the board", frame: "phone", height: 844, render: () => launches(0, "New") },
  { id: "phone-coin-row-graduating", title: "Launches, Graduating lane (no age)", frame: "phone", height: 844, render: () => launches(1, "Graduating") },
  { id: "phone-coin-row-graduated", title: "Launches, Graduated lane: line rows", frame: "phone", height: 844, render: () => launches(2, "Graduated") },
  {
    id: "phone-coin-row-states",
    title: "Rows: unpriced, long ticker, buying, not enough, trade bubble, pay coin, graduated without a line",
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
];

export default examples;
