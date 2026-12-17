import type { KitExample } from "../../../kit/catalog/example.ts";
import { ArrivingTickerExample, HintLifecycleExample, LiveTickerExample, TabsExample } from "./example-phone-live.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";
import { PhoneTicker, type PhoneTickerBuy, type PhoneTickerMover } from "./PhoneTicker.tsx";
import { EXAMPLE_HINTS, WORST_HINT } from "../example-ticker-hints.ts";

/** The phone board's first frame: Rho bought 37.5 SUI of Stone Cut. */
const RHO: PhoneTickerBuy = {
  id: "rho-stone",
  who: { name: "Rho", avatar: null, tone: "warn" },
  verb: "bought",
  amount: 37.5,
  pay: "SUI",
  big: false,
  coin: { symbol: "STONE", name: "Stone Cut", href: "#stone", logo: null, tone: "cyan" },
};

/** What the slot shows while no trade has landed: the board's own order, each coin's own move. */
const MOVERS: PhoneTickerMover[] = [
  { key: "seed", symbol: "SEED", href: "#seed", logo: null, tone: "cyan", change: { text: "+21.8%", dir: "up" } },
  { key: "mq", symbol: "MQ", href: "#mq", logo: null, tone: "warn", change: { text: "+10.6%", dir: "up" } },
  { key: "qntm", symbol: "QNTM", href: "#qntm", logo: null, change: { text: "−2.7%", dir: "down" } },
  { key: "wire", symbol: "WIRE", href: "#wire", logo: null, change: null },
];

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
  { id: "phone-ticker-named", title: "Ticker, a Blast account (callsign and picture)", frame: "phone", height: 60, render: () => <PhoneTicker buy={MAYA} /> },
  {
    id: "phone-ticker-named-no-picture",
    title: "Ticker, a Blast account with no picture: their initial on their own tint",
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
  { id: "phone-ticker-movers", title: "Ticker, no trade yet: the coins moving now", frame: "phone", height: 844, render: () => <PhoneStage><PhoneTicker buy={null} movers={MOVERS} startHref="#create" /></PhoneStage> },
  { id: "phone-ticker-one-mover", title: "Ticker, no trade yet and one coin moving", frame: "phone", height: 844, render: () => <PhoneStage><PhoneTicker buy={null} movers={[MOVERS[0]!]} startHref="#create" /></PhoneStage> },
  { id: "phone-ticker-start", title: "Ticker, a board with nothing on it: the one thing to do", frame: "phone", height: 844, render: () => <PhoneStage><PhoneTicker buy={null} movers={[]} startHref="#create" /></PhoneStage> },
  {
    id: "phone-ticker-movers-worst",
    title: "Worst case: a 32-character ticker and a four-figure move with no trade yet",
    frame: "phone",
    height: 844,
    render: () => <PhoneStage><PhoneTicker buy={null} movers={[{ key: "giga", symbol: "GIGACHADSUPERCYCLE2026EDITIONMAX", href: "#giga", logo: null, change: { text: "+9,999%", dir: "up" } }, ...MOVERS]} startHref="#create" /></PhoneStage>,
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
