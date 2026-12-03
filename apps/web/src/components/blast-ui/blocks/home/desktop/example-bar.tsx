"use client";

/*
 * Client wrappers for the desktop Home bar examples (header, rail, dock): they hold the open
 * menus and pass the callbacks a server-rendered example cannot, and replay sample buys.
 */
import { useEffect, useState } from "react";

import { FeedbackIcon, HistoryIcon, InvitesIcon, ProfileIcon, SettingsIcon, VestingIcon } from "../../../kit/icons-overlay.tsx";
import { DesktopHeader, type DesktopAccountItem, type DesktopBuy, type DesktopWallet } from "./DesktopHeader.tsx";
import styles from "./example-home.module.css";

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
