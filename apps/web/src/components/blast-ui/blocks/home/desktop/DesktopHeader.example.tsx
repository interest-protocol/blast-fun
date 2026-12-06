import type { KitExample } from "../../../kit/catalog/example.ts";
import { HeaderExample } from "./example-bar.tsx";

const examples: KitExample[] = [
  {
    // The board's first frame: Mira's buy shows still; the next buy slides in.
    id: "desktop-header",
    title: "Header (board)",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample />,
  },
  {
    id: "desktop-header-menu",
    title: "Header, account menu open",
    frame: "desktop",
    height: 420,
    render: () => <HeaderExample menuOpen />,
  },
  {
    id: "desktop-header-live",
    title: "Header, live buys (a new one every 3 s; over 100 SUI flashes gold)",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample live />,
  },
  {
    id: "desktop-header-presale",
    title: "Header, a presale commit",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderExample
        buy={{ id: "pre-1", who: { name: "Reed", tone: "buyer-green" }, amount: "250 USDC", coin: { symbol: "VELA", name: "Vela", tone: "cyan" }, href: "#vela", presale: true }} />
    ),
  },
  {
    id: "desktop-header-signed-out",
    title: "Header, signed out (Sign in is ours, not on the board)",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample signedOut />,
  },
  {
    id: "desktop-header-no-buy",
    title: "Header, before the first buy",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample buy={null} />,
  },
  {
    id: "desktop-header-worst",
    title: "Worst case: longest buyer handle, longest ticker, a nine-figure buy",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderExample
        buy={{
          id: "worst-1",
          who: { name: "averyveryverylongtraderhandle2026", tone: "buyer-gold" },
          amount: "9,999,999,999.5 USDC",
          coin: { symbol: "GIGACHADSUPERCYCLE2026", name: "Gigachad Super Cycle Twenty Twenty Six Edition", tone: "warn" },
          href: "#gigachad",
          big: true,
        }} />
    ),
  },
];

export default examples;
