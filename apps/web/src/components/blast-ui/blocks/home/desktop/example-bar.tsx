"use client";

/*
 * Client wrappers for the desktop Home bar examples (header, rail, dock): they hold the open
 * menus, popovers and settings and pass the callbacks a server-rendered example cannot, and
 * replay sample buys and moves.
 */
import { useEffect, useRef, useState } from "react";

import { HomeIcon, SearchIcon, SwapIcon } from "../../../Icons.tsx";
import { FeedbackIcon, HistoryIcon, InvitesIcon, ProfileIcon, SettingsIcon, VestingIcon } from "../../../kit/icons-overlay.tsx";
import { DocsIcon } from "./desktop-icons.tsx";
import { DesktopDock, type DesktopHolding } from "./DesktopDock.tsx";
import { DesktopHeader, type DesktopAccountItem, type DesktopBuy, type DesktopWallet } from "./DesktopHeader.tsx";
import { DesktopRail, type DesktopRailItem, type DesktopRailMoreItem } from "./DesktopRail.tsx";
import { DESKTOP_TAB_ORDER } from "./DesktopTabs.tsx";
import styles from "./example-home.module.css";
import { DEFAULT_HOTKEYS, type HomeHotkeys } from "./hotkeys.ts";

/** The board's account menu, top to bottom; Log out follows the line. */
export const ACCOUNT_MENU: readonly DesktopAccountItem[] = [
  { label: "Profile", href: "#profile", icon: <ProfileIcon /> },
  { label: "History", href: "#history", icon: <HistoryIcon /> },
  { label: "Invites", href: "#invites", icon: <InvitesIcon /> },
  { label: "Vesting", href: "#vesting", icon: <VestingIcon /> },
  { label: "Settings", href: "#settings", icon: <SettingsIcon /> },
  { label: "Feedback", href: "#feedback", icon: <FeedbackIcon /> },
];

/** The board's first frame: Mira's 37.5 SUI into Stone Cut. */
export const BOARD_BUY: DesktopBuy = {
  id: "board-0",
  who: { name: "Mira", tone: "buyer-rose" },
  amount: "37.5 SUI",
  coin: { symbol: "STONE", name: "Stone Cut", tone: "cyan" },
  href: "#stone",
};

export const BOARD_WALLET: DesktopWallet = { total: "$14,251.95", today: { amount: "$96.40", dir: "up" } };

/** More buys for the live example, as the feed would send them (at most one every 3 s). */
const LIVE_BUYS: readonly DesktopBuy[] = [
  { id: "live-1", who: { name: "Kai", tone: "buyer-gold" }, amount: "12.4 SUI", coin: { symbol: "SNOW", name: "Snowball", tone: "violet" }, href: "#snow" },
  { id: "live-2", who: { name: "Nova", tone: "buyer-pink" }, amount: "420 SUI", coin: { symbol: "QUILL", name: "Quill", tone: "warn" }, href: "#quill", big: true },
  { id: "live-3", who: { name: "Reed", tone: "buyer-green" }, amount: "250 USDC", coin: { symbol: "VELA", name: "Vela", tone: "cyan" }, href: "#vela", presale: true },
  BOARD_BUY,
];

type HeaderStart = Readonly<{
  buy?: DesktopBuy | null;
  wallet?: DesktopWallet;
  signedOut?: boolean;
  menuOpen?: boolean;
  /** Replays the sample buys, one every 3 s. */
  live?: boolean;
}>;

export function HeaderExample({ buy = BOARD_BUY, wallet = BOARD_WALLET, signedOut = false, menuOpen = false, live = false }: HeaderStart) {
  const [menu, setMenu] = useState(menuOpen);
  const [walletOpen, setWalletOpen] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((n) => n + 1), 3000);
    return () => clearInterval(timer);
  }, [live]);
  const shown = live && tick ? LIVE_BUYS[(tick - 1) % LIVE_BUYS.length]! : buy;
  return (
    <div className={styles.bar}>
      <DesktopHeader buy={shown} homeHref="#home" launch={{ href: "#launch", hotkey: "L" }} onSignIn={() => undefined}
        account={signedOut ? null : {
          wallet,
          walletOpen,
          onWallet: () => setWalletOpen((open) => !open),
          menu: ACCOUNT_MENU,
          menuOpen: menu,
          onMenuOpenChange: setMenu,
          onLogOut: () => undefined,
        }} />
    </div>
  );
}

/** The board's rail: Home (here), Swap S, Search; More holds Vesting and Docs. */
const RAIL_ITEMS: readonly DesktopRailItem[] = [
  { id: "home", label: "Home", icon: <HomeIcon />, href: "#home" },
  { id: "swap", label: "Swap", icon: <SwapIcon />, hotkey: "S", onPress: () => undefined },
  { id: "search", label: "Search", icon: <SearchIcon />, href: "#search" },
];
const RAIL_MORE: readonly (readonly DesktopRailMoreItem[])[] = [
  [{ label: "Vesting", href: "#vesting", icon: <VestingIcon /> }],
  [{ label: "Docs", href: "#docs", icon: <DocsIcon />, external: true }],
];

export function RailExample({ active = "home", moreOpen = false, signedOut = false }: Readonly<{ active?: string; moreOpen?: boolean; signedOut?: boolean }>) {
  const [more, setMore] = useState(moreOpen);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const page = useRef<HTMLDivElement>(null);
  // The frame picks the theme; the button names the one showing, as the board does.
  useEffect(() => {
    if (page.current?.closest("[data-theme]")?.getAttribute("data-theme") === "light") setTheme("light");
  }, []);
  return (
    <div className={styles.railPage} ref={page}>
      <DesktopRail active={active} blastMode={{ href: "#blast", hotkey: "B" }} feedbackHref="#feedback" items={RAIL_ITEMS} more={RAIL_MORE}
        moreOpen={more} notificationsHref="#notifications" onMoreOpenChange={setMore} profileHref={signedOut ? null : "#profile"}
        theme={{ current: theme, onToggle: () => setTheme((now) => (now === "dark" ? "light" : "dark")) }} />
    </div>
  );
}

/** The board's first frame: AUG, STONE and VELA, then four more; 140.1 SUI and 1,930 USDC. */
export const BOARD_HOLDINGS: readonly DesktopHolding[] = [
  { symbol: "AUG", tone: "warn", change: { text: "+42.6%", dir: "up" }, href: "#aug" },
  { symbol: "STONE", tone: "cyan", change: { text: "+18.2%", dir: "up" }, href: "#stone" },
  { symbol: "VELA", tone: "cyan", change: { text: "+6.3%", dir: "up" }, href: "#vela" },
  ...["SNOW", "QUILL", "MOSS", "TIDE"].map((symbol): DesktopHolding => ({ symbol, change: { text: "+1.0%", dir: "up" }, href: `#${symbol.toLowerCase()}` })),
];

type Pay = "SUI" | "USDC";
const PRESETS: Readonly<Record<Pay, readonly string[]>> = { SUI: ["1", "2", "5", "10"], USDC: ["5", "10", "25", "50"] };
const MOVES = ["+42.6%", "+44.1%", "+43.8%", "+41.2%"];

type DockStart = Readonly<{
  holdings?: readonly DesktopHolding[];
  signedOut?: boolean;
  open?: "quick-buy" | "sound" | "hotkeys";
  keys?: HomeHotkeys;
  sound?: Readonly<{ on: boolean; volume: number }>;
  /** Moves the first coin every 2 s, so its figure flashes. */
  live?: boolean;
}>;

export function DockExample({ holdings = BOARD_HOLDINGS, signedOut = false, open: start, keys: startKeys = DEFAULT_HOTKEYS, sound: startSound = { on: true, volume: 70 }, live = false }: DockStart) {
  const [pay, setPay] = useState<Pay>("SUI");
  const [amounts, setAmounts] = useState<Readonly<Record<Pay, string | null>>>({ SUI: "2", USDC: "10" });
  const [slippage, setSlippage] = useState("1");
  const [sound, setSound] = useState(startSound);
  const [keys, setKeys] = useState(startKeys);
  const [open, setOpen] = useState(start);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(timer);
  }, [live]);
  const shown = live && tick
    ? holdings.map((coin, index) => index ? coin : { ...coin, change: { text: MOVES[tick % MOVES.length]!, before: MOVES[(tick - 1) % MOVES.length]!, tick, dir: "up" as const } })
    : holdings;
  const popover = (name: NonNullable<DockStart["open"]>) => ({ open: open === name, onOpenChange: (next: boolean) => setOpen(next ? name : undefined) });
  return (
    <div className={styles.dockPage}>
      <DesktopDock account={signedOut ? null : { holdings: shown, portfolioHref: "#portfolio", balances: { SUI: "140.1", USDC: "1,930" } }}
        hotkeys={{ keys, onChange: setKeys, tabOrder: DESKTOP_TAB_ORDER, ...popover("hotkeys") }} links={{ x: "#x", telegram: "#telegram" }}
        onPay={setPay} onSwap={() => undefined} pay={pay}
        quickBuy={{
          amount: amounts[pay], presets: PRESETS[pay], onAmount: (amount) => setAmounts((now) => ({ ...now, [pay]: amount })),
          slippage, slippages: ["0.5", "1", "3"], onSlippage: setSlippage, ...popover("quick-buy"),
        }}
        sound={{ ...sound, onChange: (on, volume) => setSound({ on, volume }), ...popover("sound") }} />
    </div>
  );
}
