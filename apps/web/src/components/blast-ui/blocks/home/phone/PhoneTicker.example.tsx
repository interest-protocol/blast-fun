import type { KitExample } from "../../../kit/catalog/example.ts";
import { LiveTickerExample } from "./example-phone-live.tsx";
import { PhoneStage } from "./example-phone-stage.tsx";
import { PhoneTicker, type PhoneTickerBuy } from "./PhoneTicker.tsx";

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
  { id: "phone-ticker-live", title: "Ticker, live buys", frame: "phone", height: 60, render: () => <LiveTickerExample first={RHO} /> },
  { id: "phone-ticker-none", title: "Ticker, no buy yet (draws nothing)", frame: "phone", height: 60, render: () => <PhoneTicker buy={null} /> },
];

export default examples;
