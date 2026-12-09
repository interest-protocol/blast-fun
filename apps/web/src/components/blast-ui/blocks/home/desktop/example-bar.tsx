"use client";

/*
 * Client wrappers for the desktop Home bar examples (header with its money, rail, the portfolio
 * drawer): they hold the open menus, popovers and settings, pass the callbacks a server-rendered
 * example cannot, and replay sample buys and moves.
 */
import { useEffect, useRef, useState } from "react";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { PAY_COIN_ICON } from "../../../coin-brand.ts";
import { HomeIcon, SearchIcon, SwapIcon } from "../../../Icons.tsx";
import { Chip } from "../../../kit/Chip.tsx";
import { KitDefs } from "../../../kit/icons-coin.tsx";
import { WalletIcon } from "../../../kit/icons.tsx";
import { FeedbackIcon, HistoryIcon, InvitesIcon, ProfileIcon, SettingsIcon, VestingIcon } from "../../../kit/icons-overlay.tsx";
import { DocsIcon, KeyboardIcon, TelegramIcon, XIcon } from "./desktop-icons.tsx";
import { DesktopHeader, type DesktopAccountItem, type DesktopBuy } from "./DesktopHeader.tsx";
import { DesktopHotkeys } from "./DesktopHotkeys.tsx";
import { DesktopBalance, type DesktopMove, type DesktopPortfolioCoin, type DesktopPortfolioProps } from "./DesktopPortfolio.tsx";
import { DesktopPreset } from "./DesktopPreset.tsx";
import { DesktopRail, type DesktopRailItem, type DesktopRailMoreItem } from "./DesktopRail.tsx";
import { DESKTOP_TAB_ORDER } from "./DesktopTabs.tsx";
import { DesktopTrending } from "./DesktopTrending.tsx";
import styles from "./example-home.module.css";
import { BOARD_TRENDING } from "./example-trending-data.ts";
import { DEFAULT_HOTKEYS, type HomeHotkeys } from "./hotkeys.ts";
import type { QuickPreset } from "../quick-preset.ts";
import type { WalletTab } from "../wallet/wallet-icons.tsx";
import { WalletPanelExample } from "../wallet/example-wallet.tsx";

/** The board's account menu, top to bottom; Log out follows the line. */
export const ACCOUNT_MENU: readonly DesktopAccountItem[] = [
  { label: "Profile", href: "#profile", icon: <ProfileIcon /> },
  { label: "History", href: "#history", icon: <HistoryIcon /> },
  { label: "Invites", href: "#invites", icon: <InvitesIcon /> },
  { label: "Vesting", href: "#vesting", icon: <VestingIcon /> },
  { label: "Settings", href: "#settings", icon: <SettingsIcon /> },
  { label: "Feedback", href: "#feedback", icon: <FeedbackIcon /> },
  { label: "Shortcuts", icon: <KeyboardIcon />, hotkey: "?", onPress: () => undefined },
];

/** The board's first frame: Mira's 37.5 SUI into Stone Cut. */
export const BOARD_BUY: DesktopBuy = {
  id: "board-0",
  who: { name: "Mira", tone: "buyer-rose" },
  amount: "37.5 SUI",
  coin: { symbol: "STONE", name: "Stone Cut", tone: "cyan" },
  href: "#stone",
};

/** More buys for the live example, as the feed would send them (at most one every 3 s). */
const LIVE_BUYS: readonly DesktopBuy[] = [
  { id: "live-1", who: { name: "Kai", tone: "buyer-gold" }, amount: "12.4 SUI", coin: { symbol: "SNOW", name: "Snowball", tone: "violet" }, href: "#snow" },
  { id: "live-2", who: { name: "Nova", tone: "buyer-pink" }, amount: "420 SUI", coin: { symbol: "QUILL", name: "Quill", tone: "warn" }, href: "#quill", big: true },
  { id: "live-3", who: { name: "Reed", tone: "buyer-green" }, amount: "250 USDC", coin: { symbol: "VELA", name: "Vela", tone: "cyan" }, href: "#vela", presale: true },
  BOARD_BUY,
];

/** The board's rail: Home (here), Swap S, Search; More holds Vesting, then X, Telegram and Docs. */
const RAIL_ITEMS: readonly DesktopRailItem[] = [
  { id: "home", label: "Home", icon: <HomeIcon />, href: "#home" },
  { id: "swap", label: "Swap", icon: <SwapIcon />, hotkey: "S", onPress: () => undefined },
  { id: "search", label: "Search", icon: <SearchIcon />, href: "#search" },
];
const RAIL_MORE: readonly (readonly DesktopRailMoreItem[])[] = [
  [{ label: "Vesting", href: "#vesting", icon: <VestingIcon /> }],
  [
    { label: "X", href: "#x", icon: <XIcon />, external: true },
    { label: "Telegram", href: "#telegram", icon: <TelegramIcon />, external: true },
    { label: "Docs", href: "#docs", icon: <DocsIcon />, external: true },
  ],
];

export function RailExample({ active = "home", moreOpen = false, signedOut = false, avatar }: Readonly<{ active?: string; moreOpen?: boolean; signedOut?: boolean; avatar?: string }>) {
  const [more, setMore] = useState(moreOpen);
  const [sound, setSound] = useState(true);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const page = useRef<HTMLDivElement>(null);
  // The frame picks the theme; the button names the one showing, as the board does.
  useEffect(() => {
    if (page.current?.closest("[data-theme]")?.getAttribute("data-theme") === "light") setTheme("light");
  }, []);
  return (
    <div className={styles.railPage} ref={page}>
      <DesktopRail launch={{ href: "#launch", hotkey: "L" }} active={active} avatar={avatar} blastMode={{ href: "#blast", hotkey: "B" }} feedbackHref="#feedback" items={RAIL_ITEMS} more={RAIL_MORE}
        moreOpen={more} notificationsHref="#notifications" onMoreOpenChange={setMore} profileHref={signedOut ? null : "#profile"}
        sound={{ on: sound, onToggle: () => setSound((on) => !on), hotkey: "M" }}
        theme={{ current: theme, onToggle: () => setTheme((now) => (now === "dark" ? "light" : "dark")) }} />
    </div>
  );
}

type Held = Readonly<{ symbol: string; name: string; tone: DesktopPortfolioCoin["tone"]; value: string; cost: string | null; gain: string; pct: string; dir: "up" | "down"; marketCap: string }>;

/** The board's coins, biggest first, and one bought outside Blast (no cost: a dash). */
const BOARD_HELD: readonly Held[] = [
  { symbol: "AUG", name: "August", tone: "warn", value: "$4,298.00", cost: "$3,014.00", gain: "$1,284.00", pct: "+42.6%", dir: "up", marketCap: "$148K" },
  { symbol: "STONE", name: "Stone Cut", tone: "cyan", value: "$2,677.60", cost: "$2,265.30", gain: "$412.30", pct: "+18.2%", dir: "up", marketCap: "$48.2K" },
  { symbol: "VELA", name: "Vela", tone: "cyan", value: "$982.01", cost: "$923.81", gain: "$58.20", pct: "+6.3%", dir: "up", marketCap: "$94K" },
  { symbol: "DRIFT", name: "Drift", tone: "neutral", value: "$412.98", cost: "$449.38", gain: "$36.40", pct: "−8.1%", dir: "down", marketCap: "$29K" },
  { symbol: "SUN", name: "Sun", tone: "warn", value: "$372.19", cost: null, gain: "", pct: "", dir: "up", marketCap: "$121K" },
];

const NO_CASH_GAIN = "Cash in your wallet, so there is no gain to measure.";
/** The wallet's own cash, first in the drawer, with Swap. */
export const BOARD_CASH: readonly DesktopPortfolioCoin[] = [
  { key: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", logo: PAY_COIN_ICON.SUI, toneKey: SUI_COIN_TYPE, value: "$507.16", amount: "140.10 SUI", gain: null, gainMissing: { note: NO_CASH_GAIN } },
  { key: USDC_COIN_TYPE, symbol: "USDC", name: "USDC", logo: PAY_COIN_ICON.USDC, toneKey: USDC_COIN_TYPE, value: "$1,930.12", amount: "1,930.12 USDC", gain: null, gainMissing: { note: NO_CASH_GAIN } },
];

/** A pending sample trade: which coin, and whether it is a buy or a sale. */
type Pending = Readonly<{ key: string; side: "buy" | "sell" }> | null;

/** Quick buy at the Preset's current amount and coin, pending while a sample buy of this coin runs. */
function quickBuy(name: string, quick: string | null, busy: boolean): NonNullable<DesktopPortfolioCoin["buy"]> {
  return quick
    ? { label: `Quick buy ${quick} of ${name}`, amount: quick.split(" ")[0], coin: quick.endsWith("USDC") ? "USDC" : "SUI", busy }
    : { label: "Quick buy: set an amount first", disabled: true };
}

/** Every held row follows the Preset and the pending trade; cash rows (no Quick buy) stay as they are. */
function withPreset(rows: readonly DesktopPortfolioCoin[], quick: string | null, pending: Pending): readonly DesktopPortfolioCoin[] {
  return rows.map((coin) => coin.buy ? {
    ...coin,
    buy: quickBuy(coin.name, quick, pending?.key === coin.key && pending.side === "buy"),
    sellBusy: pending?.key === coin.key && pending.side === "sell",
  } : coin);
}

function heldCoin(held: Held): DesktopPortfolioCoin {
  return {
    key: held.symbol,
    symbol: held.symbol,
    name: held.name,
    tone: held.tone,
    href: `#${held.symbol.toLowerCase()}`,
    marketCap: held.marketCap,
    value: held.value,
    cost: held.cost,
    amount: held.cost ? null : `1.2M ${held.symbol}`,
    gain: held.cost ? { amount: held.gain, dir: held.dir, pct: held.pct } : null,
    gainMissing: held.cost ? undefined : { note: "Bought outside Blast, so there is no gain to show." },
    buy: quickBuy(held.name, null, false),
  };
}

/** The board's total and its 24-hour move. */
export const BOARD_TOTAL = "$14,251.95";
const BOARD_TODAY: DesktopMove = { amount: "0.68%", dir: "up" };
const TODAY_MOVES = ["0.68%", "0.71%", "0.69%", "0.74%"];

type Pay = "SUI" | "USDC";
/** The board wallet's shares, as Home builds them: 25, 50, 75, 100% of 140.1 SUI and 1,930 USDC, each with the amount it sets. */
const PRESETS: Readonly<Record<Pay, readonly QuickPreset[]>> = {
  SUI: [{ label: "25%", amount: "35.025" }, { label: "50%", amount: "70.05" }, { label: "75%", amount: "105.075" }, { label: "100%", amount: "140.1" }],
  USDC: [{ label: "25%", amount: "482.5" }, { label: "50%", amount: "965" }, { label: "75%", amount: "1447.5" }, { label: "100%", amount: "1930" }],
};

export type HeaderStart = Readonly<{
  buy?: DesktopBuy | null;
  /** Who is looking: a trader with money, a trader at $0, one whose total is still loading, or a guest. */
  who?: "ready" | "empty" | "loading" | "guest";
  menuOpen?: boolean;
  /** What starts open: the portfolio drawer, the Preset popover or Shortcuts. */
  open?: "portfolio" | "preset" | "shortcuts";
  /** The drawer's rows: the board's own by default; null while they load. */
  coins?: readonly DesktopPortfolioCoin[] | null;
  total?: string;
  today?: DesktopMove | null;
  /** Replays sample buys every 3 s and moves the 24h figure every 2 s. */
  live?: boolean;
  /** The money page the drawer starts on (with `open` "portfolio"). */
  page?: WalletTab;
}>;

/** The header as Home draws it: the live buy on the left, money (balance, ⚡ Preset), then you. */
export function HeaderExample({ buy = BOARD_BUY, who = "ready", menuOpen = false, open: start, coins, total = BOARD_TOTAL, today = BOARD_TODAY, live = false, page: firstPage }: HeaderStart) {
  const [page, setPage] = useState<WalletTab | null>(firstPage ?? null);
  const [menu, setMenu] = useState(menuOpen);
  const [open, setOpen] = useState(start);
  const [pay, setPay] = useState<Pay>("SUI");
  const [amounts, setAmounts] = useState<Readonly<Record<Pay, string | null>>>({ SUI: "2", USDC: "10" });
  const [slippage, setSlippage] = useState("1");
  const [keys, setKeys] = useState<HomeHotkeys>(DEFAULT_HOTKEYS);
  const [pending, setPending] = useState<Pending>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((n) => n + 1), 3000);
    return () => clearInterval(timer);
  }, [live]);
  const shownBuy = live && tick ? LIVE_BUYS[(tick - 1) % LIVE_BUYS.length]! : buy;
  const shownToday = live && tick && today ? { ...today, amount: TODAY_MOVES[tick % TODAY_MOVES.length]!, tick } : today;
  const quick = amounts[pay];
  const signedIn = who !== "guest";
  const popover = (name: NonNullable<HeaderStart["open"]>) => ({ open: open === name, onOpenChange: (next: boolean) => setOpen(next ? name : undefined) });
  const supplied = coins === undefined ? [...BOARD_CASH, ...BOARD_HELD.map(heldCoin)] : coins;
  const rows = supplied && withPreset(supplied, quick === null ? null : `${quick} ${pay}`, pending);
  const preset = (
    <DesktopPreset amount={quick} balances={presetBalances(who)}
      onAmount={(amount) => setAmounts((now) => ({ ...now, [pay]: amount }))} onPay={setPay} onSlippage={setSlippage}
      pay={pay} payKey={keys.actions.pay} presets={PRESETS[pay]} slippage={slippage} slippages={["0.5", "1", "3", "5"]} {...popover("preset")} />
  );
  const trade = (key: string, side: "buy" | "sell") => {
    setPending({ key, side });
    setTimeout(() => setPending(null), 1500);
  };
  const money = signedIn ? <>
    <DesktopBalance loading={who === "loading"} onWallet={() => undefined}
      portfolio={who === "loading" ? null : examplePortfolio(who === "empty", { total, today: shownToday, coins: rows, hotkey: keys.actions.portfolio, trade, page, onPage: setPage, ...popover("portfolio") })} />
    {preset}
  </> : preset;
  return (
    <>
      <DesktopHeader buy={shownBuy} money={money} onSignIn={() => undefined}
        walletSwitcher={signedIn ? <AddressPill /> : undefined}
        account={signedIn ? {
          menu: ACCOUNT_MENU.map((item) => item.label === "Shortcuts" ? { ...item, onPress: () => setOpen("shortcuts") } : item),
          menuOpen: menu,
          onMenuOpenChange: setMenu,
          onLogOut: () => undefined,
        } : null} />
      <DesktopHotkeys hotkeys={{ keys, onChange: setKeys, tabOrder: DESKTOP_TAB_ORDER, ...popover("shortcuts") }} />
    </>
  );
}

function presetBalances(who: HeaderStart["who"]) {
  if (who === "guest") return null;
  return who === "empty" ? { SUI: "0", USDC: "0" } : { SUI: "140.1", USDC: "1,930" };
}

/** The drawer's props for the example: the board's money, or a read $0 that offers Deposit. */
function examplePortfolio(empty: boolean, view: Readonly<{
  total: string; today: DesktopMove | null; coins: readonly DesktopPortfolioCoin[] | null; hotkey: string;
  trade: (key: string, side: "buy" | "sell") => void; open: boolean; onOpenChange: (open: boolean) => void;
  page: WalletTab | null; onPage: (page: WalletTab | null) => void;
}>): DesktopPortfolioProps {
  const { trade, ...rest } = view;
  return {
    ...rest,
    total: empty ? "$0.00" : view.total,
    today: empty ? null : view.today,
    todayUsd: empty || !view.today ? null : "$96.40",
    empty,
    coins: empty ? [] : view.coins,
    pageBody: view.page ? <WalletPanelExample onBridge={() => view.onPage("bridge")} tab={view.page} withdraw="list" /> : null,
    onSwap: () => undefined,
    onSell: (key) => trade(key, "sell"),
    onBuy: (key) => trade(key, "buy"),
  };
}

/** A stand-in for Home's address pill (`HomeWalletSwitcher`, which reads the signed-in session). */
function AddressPill() {
  return <Chip aria-label="Wallet 0x7a3f…c91e" num><WalletIcon />0x7a3f…c91e</Chip>;
}

/** The header alone at the board's bar width. */
export function HeaderBarExample(props: HeaderStart) {
  return <div className={styles.bar}><HeaderExample {...props} /></div>;
}

/**
 * Desktop Home's frame as Home lays it out: the rail, then the header over the Trending list, at
 * whatever width the frame is. For checking the header at 1440, 1280 and 1024.
 */
export function HomeFrameExample(props: HeaderStart) {
  const [sound, setSound] = useState(true);
  return (
    <div className={styles.homePage}>
      <KitDefs />
      <DesktopRail launch={{ href: "#launch", hotkey: "L" }} active="home" blastMode={null} items={RAIL_ITEMS} more={[RAIL_MORE[1]!]}
        notificationsHref="#notifications" profileHref={null} sound={{ on: sound, onToggle: () => setSound((on) => !on), hotkey: "M" }} />
      <div className={styles.homeColumn}>
        <HeaderExample {...props} />
        <main className={styles.homeGut}>
          <div className="tr">
            <DesktopTrending label="Trending coins, 1 hour" liquidity onQuickBuy={() => undefined} onSort={() => undefined} other="24h" sort={null} timeframe="1h"
              rows={BOARD_TRENDING.map((entry, n) => ({ ...entry, rank: n + 1 }))} />
          </div>
        </main>
      </div>
    </div>
  );
}
