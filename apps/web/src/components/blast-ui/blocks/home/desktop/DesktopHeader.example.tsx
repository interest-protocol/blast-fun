import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { KitExample } from "../../../kit/catalog/example.ts";
import { HeaderBarExample as HeaderExample, HomeFrameExample } from "./example-bar.tsx";
import { DesktopHeader, DesktopMoney } from "./DesktopHeader.tsx";
import { EXAMPLE_HINTS, WORST_HINT } from "../example-ticker-hints.ts";

const examples: KitExample[] = [
  {
    // The board's first frame: Mira's buy shows still; the next buy slides in.
    id: "desktop-header",
    title: "Header: portfolio and token balances, address and you",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample />,
  },
  {
    id: "desktop-header-portfolio-down",
    title: "Portfolio, small balance and a loss",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample total="$1.52" today={{ dir: "down", amount: "0.42%" }} />,
  },
  {
    id: "desktop-header-portfolio-large",
    title: "Portfolio, large balance and gain",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample total="$1,234,567,890.12" today={{ dir: "up", amount: "1,234.56%" }} />,
  },
  {
    id: "desktop-header-portfolio-flat",
    title: "Portfolio, no change over 24 hours",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample total="$125.42" today={{ dir: "flat", amount: "0%" }} />,
  },
  {
    id: "desktop-header-portfolio-partial",
    title: "Portfolio, priced assets and 24-hour change",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample unpriced total="$226.77" today={{ dir: "down", amount: "1%" }} />,
  },
  {
    id: "desktop-header-portfolio-unpriced",
    title: "Portfolio, no prices available",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample unpriced total={null} today={null} />,
  },
  {
    id: "desktop-header-portfolio-unknown",
    title: "Portfolio, performance unavailable",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample total="$12,345.67" today={null} />,
  },
  {
    id: "desktop-header-portfolio-hidden",
    title: "Portfolio, hidden balance",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample total={HIDDEN_AMOUNT} today={null} coins={[]} />,
  },
  {
    id: "desktop-header-checking-wallet",
    title: "Account menu while a linked wallet is being verified",
    frame: "desktop",
    height: 520,
    render: () => <HeaderExample menuOpen wallets="checking" />,
  },
  {
    id: "desktop-header-menu",
    title: "Account menu with two wallets shown directly",
    frame: "desktop",
    height: 520,
    render: () => <HeaderExample menuOpen />,
  },
  {
    id: "desktop-header-wallets",
    title: "Account menu with four wallets collapsed",
    frame: "desktop",
    height: 420,
    render: () => <HeaderExample menuOpen wallets="collapsed" />,
  },
  {
    id: "desktop-header-wallets-expanded",
    title: "Account menu with four wallets expanded",
    frame: "desktop",
    height: 620,
    render: () => <HeaderExample menuOpen wallets="expanded" />,
  },
  {
    id: "desktop-header-unavailable",
    title: "Header with no portfolio valuation",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample who="unavailable" />,
  },
  {
    id: "desktop-header-empty",
    title: "Header, zero portfolio and zero balances",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample who="empty" />,
  },
  {
    id: "desktop-header-loading",
    title: "Header with balance and account controls waiting for the active wallet",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample who="loading" />,
  },
  {
    id: "desktop-header-preset",
    title: "Header, Quick Buy Settings open",
    frame: "desktop",
    height: 480,
    render: () => <HeaderExample open="preset" />,
  },
  {
    id: "desktop-header-shortcuts",
    title: "Hotkeys (from the rail, Search or ?): press a key chip, then a key; Escape cancels",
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
    title: "Home frame, Quick Buy Settings open",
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
    id: "desktop-header-hints",
    title: "Header, market events in the pill: bonded, big launch, 90% and 50% bonded, market cap, buy rush, volume",
    frame: "desktop",
    height: 7 * 64,
    render: () => <div>{EXAMPLE_HINTS.map((hint) => <HeaderExample hint={hint} key={hint.id} />)}</div>,
  },
  {
    id: "desktop-header-hint-worst",
    title: "Worst case: a market event on the longest ticker",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample hint={WORST_HINT} />,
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
    id: "desktop-header-named",
    title: "Header, a Blast account: their callsign and picture, not a wallet address",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderExample
        buy={{ id: "maya-1", who: { name: "maya", avatar: "/blast-star-eyes-logo.png", tone: "buyer-violet" }, amount: "120.5 SUI", coin: { symbol: "ORBIT", name: "Orbit", tone: "violet" }, href: "#orbit" }} />
    ),
  },
  {
    id: "desktop-header-named-no-picture",
    title: "Header, a Blast account with no picture, and the longest callsign",
    frame: "desktop",
    height: 64,
    render: () => (
      <HeaderExample
        buy={{ id: "maya-2", who: { name: "maya_thunderbolt_cap", avatar: null, tone: "buyer-violet" }, amount: "9,999.5 USDC", coin: { symbol: "ORBIT", name: "Orbit", tone: "violet" }, href: "#orbit", big: true }} />
    ),
  },
  {
    id: "desktop-header-signed-out",
    title: "Header, signed out",
    frame: "desktop",
    height: 64,
    render: () => <HeaderExample who="guest" />,
  },
  {
    id: "desktop-header-account-loading",
    title: "Header, account loading: Launch already stands in its place",
    frame: "desktop",
    height: 64,
    render: () => <DesktopHeader account={null} accountState="loading" buy={null} money={<DesktopMoney />} />,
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
