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
    id: "desktop-header-down",
    title: "Header, a down day, a presale commit",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderExample
        buy={{ id: "pre-1", who: { name: "Reed", tone: "buyer-green" }, amount: "250 USDC", coin: { symbol: "VELA", name: "Vela", tone: "cyan" }, href: "#vela", presale: true }}
        wallet={{ total: "$9,804.12", today: { amount: "$212.77", dir: "down" } }} />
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
];

export default examples;
