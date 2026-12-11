import { buyerTone } from "../../../kit/AvatarBall.tsx";
import type { KitExample } from "../../../kit/catalog/example.ts";
import { HeaderBarExample as HeaderExample, HomeFrameExample } from "./example-bar.tsx";

const examples: KitExample[] = [
  {
    // The board's first frame: Mira's buy shows still; the next buy slides in.
    id: "desktop-header",
    title: "Header: balance and ⚡ Preset, then address and you",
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
    id: "desktop-header-empty",
    title: "Header, a trader at $0: the balance is a pink Deposit",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample who="empty" />,
  },
  {
    id: "desktop-header-loading",
    title: "Header, total still loading (the stand-in holds the pill's width)",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample who="loading" />,
  },
  {
    id: "desktop-header-preset",
    title: "Header, ⚡ Preset open",
    frame: "desktop",
    height: 480,
    render: () => <HeaderExample open="preset" />,
  },
  {
    id: "desktop-header-shortcuts",
    title: "Hotkeys (from the account menu or ?): press a key chip, then a key; Escape cancels",
    frame: "desktop",
    height: 900,
    render: () => <HeaderExample open="shortcuts" />,
  },
  {
    id: "desktop-home-frame",
    title: "Home frame: rail, header and Trending at the frame's width",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample />,
  },
  {
    id: "desktop-home-frame-empty",
    title: "Home frame, a trader at $0",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample who="empty" />,
  },
  {
    id: "desktop-home-frame-guest",
    title: "Home frame, signed out",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample who="guest" />,
  },
  {
    id: "desktop-home-frame-portfolio",
    title: "Home frame, portfolio drawer open",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample open="portfolio" />,
  },
  {
    id: "desktop-home-frame-portfolio-deposit",
    title: "Home frame, portfolio drawer on its Deposit page",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample initialPage="deposit" open="portfolio" />,
  },
  {
    id: "desktop-home-frame-portfolio-withdraw",
    title: "Home frame, portfolio drawer on its Withdraw page",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample initialPage="withdraw" open="portfolio" />,
  },
  {
    id: "desktop-home-frame-portfolio-bridge",
    title: "Home frame, portfolio drawer on its Bridge page",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample initialPage="bridge" open="portfolio" />,
  },
  {
    id: "desktop-home-frame-preset",
    title: "Home frame, ⚡ Preset open",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample open="preset" />,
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
    id: "desktop-header-followed",
    title: "Header, somebody you follow: their name and picture, not a wallet address",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderExample
        buy={{ id: "maya-1", who: { name: "Maya", avatar: "/blast-star-eyes-logo.png", tone: buyerTone("maya") }, amount: "120.5 SUI", coin: { symbol: "ORBIT", name: "Orbit", tone: "violet" }, href: "#orbit" }} />
    ),
  },
  {
    id: "desktop-header-followed-no-picture",
    title: "Header, a followed person with no picture, and the longest display name",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderExample
        buy={{ id: "maya-2", who: { name: "Maya Thunderbolt Capital Partners", avatar: null, tone: buyerTone("maya") }, amount: "9,999.5 USDC", coin: { symbol: "ORBIT", name: "Orbit", tone: "violet" }, href: "#orbit", big: true }} />
    ),
  },
  {
    id: "desktop-header-signed-out",
    title: "Header, signed out: the ⚡ Preset beside Sign in",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample who="guest" />,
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
