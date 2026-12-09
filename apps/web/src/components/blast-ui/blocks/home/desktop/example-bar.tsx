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
import { DesktopCorner } from "./DesktopCorner.tsx";
import { DesktopDock } from "./DesktopDock.tsx";
import { DesktopHeader, type DesktopAccountItem, type DesktopBuy } from "./DesktopHeader.tsx";
import type { DesktopMove, DesktopPortfolioCoin } from "./DesktopPortfolio.tsx";
import { DesktopRail, type DesktopRailItem, type DesktopRailMoreItem } from "./DesktopRail.tsx";
import { DESKTOP_TAB_ORDER } from "./desktop-tabs.ts";
import styles from "./example-home.module.css";
import { DEFAULT_HOTKEYS, type HomeHotkeys } from "./hotkeys.ts";
import type { QuickPreset } from "../quick-preset.ts";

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

/** More buys for the live example, as the feed would send them (at most one every 3 s). */
const LIVE_BUYS: readonly DesktopBuy[] = [
  { id: "live-1", who: { name: "Kai", tone: "buyer-gold" }, amount: "12.4 SUI", coin: { symbol: "SNOW", name: "Snowball", tone: "violet" }, href: "#snow" },
  { id: "live-2", who: { name: "Nova", tone: "buyer-pink" }, amount: "420 SUI", coin: { symbol: "QUILL", name: "Quill", tone: "warn" }, href: "#quill", big: true },
  { id: "live-3", who: { name: "Reed", tone: "buyer-green" }, amount: "250 USDC", coin: { symbol: "VELA", name: "Vela", tone: "cyan" }, href: "#vela", presale: true },
  BOARD_BUY,
];

type HeaderStart = Readonly<{
  buy?: DesktopBuy | null;
  signedOut?: boolean;
  menuOpen?: boolean;
  /** Replays the sample buys, one every 3 s. */
  live?: boolean;
}>;

export function HeaderExample({ buy = BOARD_BUY, signedOut = false, menuOpen = false, live = false }: HeaderStart) {
  const [menu, setMenu] = useState(menuOpen);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((n) => n + 1), 3000);
    return () => clearInterval(timer);
  }, [live]);
  const shown = live && tick ? LIVE_BUYS[(tick - 1) % LIVE_BUYS.length]! : buy;
  return (
    <div className={styles.bar}>
      <DesktopHeader buy={shown} onSignIn={() => undefined}
        account={signedOut ? null : {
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

export function RailExample({ active = "home", moreOpen = false, signedOut = false, avatar }: Readonly<{ active?: string; moreOpen?: boolean; signedOut?: boolean; avatar?: string }>) {
  const [more, setMore] = useState(moreOpen);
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
        theme={{ current: theme, onToggle: () => setTheme((now) => (now === "dark" ? "light" : "dark")) }} />
    </div>
  );
}

type Held = Readonly<{ symbol: string; name: string; tone: DesktopPortfolioCoin["tone"]; value: string; cost: string; gain: string; pct: string; dir: "up" | "down"; marketCap: string }>;

/** The board's coins worth $1 or more, biggest first, as its portfolio sheet shows them. */
const BOARD_HELD: readonly Held[] = [
  { symbol: "AUG", name: "August", tone: "warn", value: "$4,298", cost: "$3,014", gain: "$1,284", pct: "+42.6%", dir: "up", marketCap: "$148K" },
  { symbol: "STONE", name: "Stone Cut", tone: "cyan", value: "$2,678", cost: "$2,265", gain: "$412.30", pct: "+18.2%", dir: "up", marketCap: "$48.2K" },
  { symbol: "VELA", name: "Vela", tone: "cyan", value: "$982.01", cost: "$923.81", gain: "$58.20", pct: "+6.3%", dir: "up", marketCap: "$94K" },
  { symbol: "SNOW", name: "Snowball", tone: "violet", value: "$945.92", cost: "$849.12", gain: "$96.80", pct: "+11.4%", dir: "up", marketCap: "$52.1K" },
  { symbol: "SUN", name: "Sun", tone: "warn", value: "$572.19", cost: "$564.29", gain: "$7.90", pct: "+1.4%", dir: "up", marketCap: "$121K" },
  { symbol: "DRIFT", name: "Drift", tone: "neutral", value: "$412.98", cost: "$449.38", gain: "$36.40", pct: "−8.1%", dir: "down", marketCap: "$29K" },
  { symbol: "CLOUD", name: "Cloudline", tone: "warn", value: "$378.12", cost: "$390.62", gain: "$12.50", pct: "−3.2%", dir: "down", marketCap: "$24.9K" },
];

function heldCoin(held: Held, quick: string | null, busy: boolean): DesktopPortfolioCoin {
  return {
    key: held.symbol,
    symbol: held.symbol,
    name: held.name,
    tone: held.tone,
    href: `#${held.symbol.toLowerCase()}`,
    marketCap: held.marketCap,
    value: held.value,
    cost: held.cost,
    gain: { amount: held.gain, dir: held.dir, pct: held.pct },
    buy: quick
      ? { label: `Quick buy ${quick} of ${held.name}`, amount: quick.split(" ")[0], coin: quick.endsWith("USDC") ? "USDC" : "SUI", busy }
      : { label: "Quick buy: set an amount first", disabled: true },
  };
}

/** The board's total and today's change. */
export const BOARD_TOTAL = "$14,251.95";
const BOARD_TODAY: DesktopMove = { amount: "$96.40", dir: "up" };
const TODAY_MOVES = ["$96.40", "$101.18", "$98.75", "$104.02"];

type Pay = "SUI" | "USDC";
/** The board wallet's shares, as Home builds them: 25, 50, 75, 100% of 140.1 SUI and 1,930 USDC, each with the amount it sets. */
const PRESETS: Readonly<Record<Pay, readonly QuickPreset[]>> = {
  SUI: [{ label: "25%", amount: "35.025" }, { label: "50%", amount: "70.05" }, { label: "75%", amount: "105.075" }, { label: "100%", amount: "140.1" }],
  USDC: [{ label: "25%", amount: "482.5" }, { label: "50%", amount: "965" }, { label: "75%", amount: "1447.5" }, { label: "100%", amount: "1930" }],
};
type DockStart = Readonly<{
  /** The coins in the sheet (the board's seven by default). */
  held?: readonly Held[];
  total?: string;
  compactTotal?: string;
  today?: DesktopMove | null;
  /** Opens the portfolio sheet. */
  sheet?: boolean;
  signedOut?: boolean;
  open?: "quick-buy" | "sound" | "hotkeys";
  keys?: HomeHotkeys;
  /** Leave `volume` out for the case the app is in today: nothing to set but the switch. */
  sound?: Readonly<{ on: boolean; volume?: number }>;
  /** Moves today's change every 2 s, so it flashes. */
  live?: boolean;
}>;

export function DockExample({ held = BOARD_HELD, total = BOARD_TOTAL, compactTotal, today = BOARD_TODAY, sheet = false, signedOut = false, open: start, keys: startKeys = DEFAULT_HOTKEYS, sound: startSound = { on: true, volume: 70 }, live = false }: DockStart) {
  const [pay, setPay] = useState<Pay>("SUI");
  const [amounts, setAmounts] = useState<Readonly<Record<Pay, string | null>>>({ SUI: "2", USDC: "10" });
  const [slippage, setSlippage] = useState("1");
  const [sound, setSound] = useState(startSound);
  // A frame with no volume keeps none: that case is the button acting as the switch.
  const changeSound = (on: boolean, volume: number | undefined) => {
    const level = volume ?? sound.volume;
    setSound(level === undefined ? { on } : { on, volume: level });
  };
  const [keys, setKeys] = useState(startKeys);
  const [open, setOpen] = useState(start);
  const [sheetOpen, setSheetOpen] = useState(sheet);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(timer);
  }, [live]);
  const shownToday = live && tick ? { amount: TODAY_MOVES[tick % TODAY_MOVES.length]!, dir: "up" as const, tick } : today;
  const quick = amounts[pay];
  const popover = (name: NonNullable<DockStart["open"]>) => ({ open: open === name, onOpenChange: (next: boolean) => setOpen(next ? name : undefined) });
  return (
    <div className={styles.dockPage}>
      <DesktopDock
        account={signedOut ? null : {
          portfolio: {
            total, ...(compactTotal ? { compactTotal } : {}), today: shownToday, coins: held.map((each) => heldCoin(each, quick === null ? null : `${quick} ${pay}`, busy === each.symbol)),
            onDeposit: () => undefined, onWithdraw: () => undefined, onBridge: () => undefined,
            onSell: () => undefined, onBuy: (key) => {
              setBusy(key);
              setTimeout(() => setBusy(null), 1500);
            }, open: sheetOpen, onOpenChange: setSheetOpen,
          },
          balances: { SUI: "140.1", USDC: "1,930" },
        }}
        hotkeys={{ keys, onChange: setKeys, tabOrder: DESKTOP_TAB_ORDER, ...popover("hotkeys") }}
        onPay={setPay} onSwap={() => undefined} pay={pay}
        quickBuy={{
          amount: amounts[pay], presets: PRESETS[pay], onAmount: (amount) => setAmounts((now) => ({ ...now, [pay]: amount })),
          slippage, slippages: ["0.5", "1", "3", "5"], onSlippage: setSlippage, ...popover("quick-buy"),
        }}
      />
      <DesktopCorner helpKey={keys.actions.help} links={{ docs: "#docs", x: "#x", telegram: "#telegram" }} onHotkeys={() => setOpen("hotkeys")}
        sound={{ ...sound, onChange: changeSound, ...popover("sound") }} soundKey={keys.actions.sound}
        status={<span aria-label="Services online" className={styles.cornerDot} role="img" title="Services online" />} />
    </div>
  );
}
