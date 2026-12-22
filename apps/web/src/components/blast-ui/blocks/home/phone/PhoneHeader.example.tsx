import { Fragment } from "react";

import type { KitExample } from "../../../kit/catalog/example.ts";
import { ExampleTicker } from "./example-phone-stage.tsx";
import { PhoneTicker } from "./PhoneTicker.tsx";
import { PhoneHeader } from "./PhoneHeader.tsx";

const trade = {
  who: { name: "maya_thunderbolt_cap", avatar: null, tone: "buyer-gold" },
  amount: 12840.5, pay: "USDC", big: true,
  coin: { symbol: "STONE", name: "Stone Cut", href: "#stone", logo: null },
} as const;

const examples: KitExample[] = [
  {
    // The phone board's first frame: $14,251, up $96.40 today.
    id: "phone-header",
    title: "Header, signed in",
    frame: "phone",
    height: 108,
    render: () => (
      <PhoneHeader tickerBelow accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />} wallet={{ value: "$14,251", today: { text: "+<1%", dir: "up" } }} />
    ),
  },
  {
    id: "phone-header-portfolio",
    title: "Portfolio value and 24h change, partial prices, missing change, unavailable and hidden",
    frame: "phone",
    height: 360,
    render: () => (
      <>
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "<$1", today: { text: "−<1%", dir: "down" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "$20", today: { text: "+1%", dir: "up" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "$227", hasUnpricedAssets: true, today: { text: "−1%", dir: "down" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "$227", hasUnpricedAssets: true, today: null }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: null, today: null }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "••••", today: null }} />
      </>
    ),
  },
  {
    id: "phone-header-down",
    title: "Header, a red day",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />} wallet={{ value: "$1.2M", today: { text: "−1%", dir: "down" } }} />
    ),
  },
  {
    id: "phone-header-worst",
    title: "Worst case: a nine-figure wallet, a nine-figure day, no day read yet, the longest full pairs",
    frame: "phone",
    height: 460,
    render: () => (
      <>
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "$1.28B", today: { text: "\u221277%", dir: "down" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "$999K", today: { text: "+12K%", dir: "up" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />} wallet={{ value: "$0", today: null }} />
        {/* The longest pairs shown in full, off Home and on it. */}
        {[false, true].map((tickerBelow) => <Fragment key={String(tickerBelow)}>
          <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />} tickerBelow={tickerBelow}
            wallet={{ value: "$888,888", today: { text: "\u221277%", dir: "down" } }} />
          <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />} tickerBelow={tickerBelow}
            wallet={{ value: "$88,888", hasUnpricedAssets: true, today: { text: "+<1%", dir: "up" } }} />
        </Fragment>)}
      </>
    ),
  },
  {
    id: "phone-header-switcher",
    title: "Header with a pending balance, a buy, a sell and a nine-figure total",
    frame: "phone",
    height: 240,
    render: () => (
      <>
        {/* Trades and long names must leave the balance in place. */}
        <PhoneHeader accountState="loading" homeHref="#home" wallet={null} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<PhoneTicker buy={{ ...trade, id: "buy", verb: "bought" }} />}
          wallet={{ value: "$171", today: null }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<PhoneTicker buy={{ ...trade, id: "sell", verb: "sold", sellReturn: { costAtoms: "4", proceedsAtoms: "12" } }} />}
          wallet={{ value: "$14,251", today: { text: "+<1%", dir: "up" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" ticker={<ExampleTicker />}
          wallet={{ value: "$1.28B", today: { text: "\u221277%", dir: "down" } }} />
      </>
    ),
  },
  {
    // No board frame draws a signed-out header: Sign in takes the pill's place, in its style.
    id: "phone-header-signed-out",
    title: "Header, signed out",
    frame: "phone",
    height: 60,
    render: () => <PhoneHeader accountState="guest" homeHref="#home" wallet={null} />,
  },
];

export default examples;
