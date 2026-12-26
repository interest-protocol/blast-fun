import type { KitExample } from "../../../kit/catalog/example.ts";
import { ArrivingTickerExample, HintLifecycleExample, LiveTickerExample, TabsExample } from "./example-phone-live.tsx";
import { EXAMPLE_LEADERS } from "./example-phone-coins.ts";
import { ExampleTopTen, PhoneStage, StageSection } from "./example-phone-stage.tsx";
import { FailedTicker } from "./PhoneTicker.example.client.tsx";
import { PhoneTicker, type PhoneTickerBuy } from "./PhoneTicker.tsx";
import { EXAMPLE_HINTS, WORST_HINT } from "../example-ticker-hints.ts";

/** The phone board's first frame: Rho bought 37.5 SUI of Stone Cut. */
const RHO: PhoneTickerBuy = {
  id: "rho-stone",
  who: { name: "Rho", avatar: null, tone: "buyer-gold" },
  verb: "bought",
  amount: 37.5,
  pay: "SUI",
  big: false,
  coin: { symbol: "STONE", name: "Stone Cut", href: "#stone", logo: null, tone: "cyan" },
};

/** A public Blast account: their callsign and face stand in for the wallet address (`tape-names.ts`). */
const MAYA: PhoneTickerBuy = {
  ...RHO,
  id: "maya-stone",
  who: { name: "maya", avatar: "/blast-star-eyes-logo.png", tone: "buyer-violet" },
};

const examples: KitExample[] = [
  { id: "phone-ticker", title: "Ticker, latest buy", frame: "phone", height: 844, render: () => <PhoneStage><PhoneTicker buy={RHO} /></PhoneStage> },
  {
    id: "phone-ticker-long",
    title: "Ticker, long name and a big USDC buy",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneTicker buy={{ ...RHO, id: "long", who: { name: "averyveryverylongtraderhandle", avatar: null }, amount: 12840.5, pay: "USDC", big: true, coin: { ...RHO.coin, symbol: "SUPERLONGTICKER" } }} />
    ),
  },
  { id: "phone-ticker-named", title: "Ticker, a Blast account (callsign)", frame: "phone", height: 60, render: () => <PhoneTicker buy={MAYA} /> },
  {
    id: "phone-ticker-named-no-picture",
    title: "Ticker, a short callsign",
    frame: "phone",
    height: 60,
    render: () => <PhoneTicker buy={{ ...MAYA, id: "sam", who: { name: "sam", avatar: null, tone: "buyer-gold" } }} />,
  },
  {
    id: "phone-ticker-named-long",
    title: "Worst case: the longest callsign a Blast account can have",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneTicker buy={{ ...MAYA, id: "maya-long", who: { name: "maya_thunderbolt_cap", avatar: "/blast-star-eyes-logo.png", tone: "buyer-violet" }, amount: 12840.5, pay: "USDC", big: true }} />
    ),
  },
  {
    id: "phone-ticker-hints",
    title: "Ticker, market events: bonded, big launch, 90% and 50% bonded, market cap, buy rush, volume",
    frame: "phone",
    height: 7 * 52,
    render: () => <div>{EXAMPLE_HINTS.map((hint) => <PhoneTicker buy={RHO} hint={hint} key={hint.id} />)}</div>,
  },
  {
    id: "phone-ticker-hint-worst",
    title: "Worst case: a market event on a 32-character ticker (wraps, never cut)",
    frame: "phone",
    height: 96,
    render: () => <PhoneTicker buy={RHO} hint={WORST_HINT} />,
  },
  { id: "phone-ticker-hint-live", title: "Ticker, a market event takes the pill, a stronger one follows, then the trade returns (3 s each)", frame: "phone", height: 60, render: () => <HintLifecycleExample first={RHO} /> },
  {
    id: "phone-ticker-unnamed-sale",
    title: "Ticker, a sale by a wallet the feed does not name",
    frame: "phone",
    height: 60,
    render: () => <PhoneTicker buy={{ ...RHO, id: "unnamed", who: { name: "A trader", avatar: null }, verb: "sold", amount: 160, coin: { ...RHO.coin, symbol: "QCAT", name: "QCAT" } }} />,
  },
  {
    id: "phone-ticker-sale-result",
    title: "Ticker, a sale with its result",
    frame: "phone",
    height: 60,
    render: () => <PhoneTicker buy={{ ...MAYA, id: "result", verb: "sold", sellReturn: { costAtoms: "4", proceedsAtoms: "12" } }} />,
  },
  { id: "phone-ticker-live", title: "Ticker, live buys", frame: "phone", height: 60, render: () => <LiveTickerExample first={RHO} /> },
  {
    id: "phone-ticker-arrives",
    title: "Ticker, first buy arrives over the tabs",
    frame: "phone",
    height: 844,
    render: () => (
      <PhoneStage>
        <ArrivingTickerExample first={RHO} />
        <StageSection>
          <TabsExample filter={{ "aria-label": "New filters", on: false, open: false }} tab="launches" view="list" />
        </StageSection>
      </PhoneStage>
    ),
  },
  {
    id: "phone-ticker-kept",
    title: "Ticker, the last trade after its timer (dimmed, age in its label)",
    frame: "phone",
    height: 60,
    render: () => <PhoneTicker buy={{
      ...RHO, id: "kept", atMs: 0, who: { name: "0x77…7771", avatar: null }, amount: 1234.56, details: "Cetus · 12:04 UTC", fee: "Trade fee 0.04 SUI",
      coin: { ...RHO.coin, symbol: "AUG", name: "August" },
    }} fresh={false} nowMs={3 * 60_000} />,
  },
  { id: "phone-ticker-none", title: "Ticker, no trade and no board yet (an empty slot at the pill's height)", frame: "phone", height: 60, render: () => <PhoneTicker buy={null} /> },
  { id: "phone-ticker-loading", title: "Ticker, no trade yet and the Top 10 loading", frame: "phone", height: 60, render: () => <PhoneTicker buy={null} pending /> },
  { id: "phone-ticker-movers", title: "Ticker, no trade on show: Home’s Top 10, with a paid place", frame: "phone", height: 844, render: () => <PhoneStage><ExampleTopTen /></PhoneStage> },
  { id: "phone-ticker-one-mover", title: "Ticker, a Top 10 of one coin", frame: "phone", height: 844, render: () => <PhoneStage><PhoneTicker buy={null} leaders={EXAMPLE_LEADERS.slice(0, 1)} /></PhoneStage> },
  { id: "phone-ticker-start", title: "Ticker, a board with nothing on it: the one thing to do", frame: "phone", height: 844, render: () => <PhoneStage><PhoneTicker buy={null} leaders={[]} startHref="#create" /></PhoneStage> },
  { id: "phone-ticker-retry", title: "Ticker, no trade yet and the Top 10 did not load", frame: "phone", height: 60, render: () => <FailedTicker /> },
  {
    id: "phone-ticker-movers-worst",
    title: "Worst case: a 32-character ticker, a four-figure move and a move over a shorter time in the Top 10",
    frame: "phone",
    height: 844,
    render: () => <PhoneStage><PhoneTicker buy={null} leaders={[
      { key: "giga", rank: 1, symbol: "GIGACHADSUPERCYCLE2026EDITIONMAX", name: "Gigachad Super Cycle", href: "#giga", logo: null, change: { text: "+9,999%", dir: "up", period: "3h" } },
      ...EXAMPLE_LEADERS.slice(1),
    ]} /></PhoneStage>,
  },
  {
    id: "phone-ticker-worst",
    title: "Worst case: longest buyer handle, a 32-character ticker (wraps, never cut), a nine-figure buy",
    frame: "phone",
    height: 96,
    render: () => (
      <PhoneTicker buy={{
        ...RHO, id: "worst", who: { name: "averyveryverylongtraderhandle2026", avatar: null }, amount: 9999999999.5, pay: "USDC", big: true,
        coin: { ...RHO.coin, symbol: "GIGACHADSUPERCYCLE2026EDITIONMAX", name: "Gigachad Super Cycle Twenty Twenty Six Edition" },
      }} />
    ),
  },
  {
    id: "phone-ticker-worst-rtl",
    title: "Worst case: an RTL buyer and coin, a one-letter handle",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneTicker buy={{
        ...RHO, id: "worst-rtl", who: { name: "\u0646\u0648\u0631 \u0627\u0644\u0647\u062f\u0649", avatar: null }, amount: 0.1, pay: "SUI", big: false,
        coin: { ...RHO.coin, symbol: "\u0642\u0645\u0631", name: "\u0639\u0645\u0644\u0629 \u0627\u0644\u0642\u0645\u0631 \u0627\u0644\u0630\u0647\u0628\u064a" },
      }} />
    ),
  },
];

export default examples;
