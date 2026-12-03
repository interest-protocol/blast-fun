"use client";

/*
 * Client wrappers for the portfolio examples: the dock with its sheet open, where Sell opens a
 * coin's row, a preset fills the money line and "Sell $X" goes busy, then closes the row, as the
 * board does; and the phone wallet sheet with its money.
 */
import { useState } from "react";

import { DesktopDock } from "../desktop/DesktopDock.tsx";
import type { DesktopMove, DesktopPortfolioCoin } from "../desktop/DesktopPortfolio.tsx";
import styles from "../desktop/example-home.module.css";
import { DESKTOP_TAB_ORDER } from "../desktop/DesktopTabs.tsx";
import { DEFAULT_HOTKEYS } from "../desktop/hotkeys.ts";
import { PhoneWalletSheet } from "../wallet/PhoneWalletSheet.tsx";
import type { PortfolioSellPct } from "./PortfolioSell.tsx";
import type { PortfolioWalletProps } from "./PortfolioWallet.tsx";

type Held = Readonly<{ symbol: string; name: string; tone: DesktopPortfolioCoin["tone"]; value: number; cost: number; pct: number; marketCap: string }>;

/** The board's coins worth $1 or more, biggest first (Main.dc.html `PFL`). */
const BOARD_HELD: readonly Held[] = [
  { symbol: "AUG", name: "August", tone: "warn", value: 4298, cost: 3014, pct: 42.6, marketCap: "$148K" },
  { symbol: "STONE", name: "Stone Cut", tone: "cyan", value: 2677.6, cost: 2265.3, pct: 18.2, marketCap: "$48.2K" },
  { symbol: "VELA", name: "Vela", tone: "cyan", value: 982.01, cost: 923.81, pct: 6.3, marketCap: "$94K" },
  { symbol: "SNOW", name: "Snowball", tone: "violet", value: 945.92, cost: 849.12, pct: 11.4, marketCap: "$52.1K" },
  { symbol: "SUN", name: "Sun", tone: "warn", value: 572.19, cost: 564.29, pct: 1.4, marketCap: "$121K" },
  { symbol: "DRIFT", name: "Drift", tone: "neutral", value: 412.98, cost: 449.38, pct: -8.1, marketCap: "$29K" },
  { symbol: "CLOUD", name: "Cloudline", tone: "warn", value: 378.12, cost: 390.62, pct: -3.2, marketCap: "$24.9K" },
];

/** The board's money: whole dollars from $1,000, cents below. */
function money(usd: number): string {
  const digits = usd < 1000 ? 2 : 0;
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

type Selling = Readonly<{ symbol: string; pct: PortfolioSellPct | null }>;

function heldCoin(held: Held, selling: Selling | null, busy: string | null): DesktopPortfolioCoin {
  const gain = held.value - held.cost;
  const get = selling?.pct ? held.value * selling.pct / 100 : 0;
  return {
    key: held.symbol,
    symbol: held.symbol,
    name: held.name,
    tone: held.tone,
    href: `#${held.symbol.toLowerCase()}`,
    marketCap: held.marketCap,
    value: money(held.value),
    cost: money(held.cost),
    gain: { amount: money(Math.abs(gain)), dir: gain >= 0 ? "up" : "down", pct: `${held.pct >= 0 ? "+" : "−"}${Math.abs(held.pct).toFixed(1)}%` },
    buy: { label: `Quick buy 2 SUI of ${held.name}` },
    selling: selling ? {
      pct: selling.pct,
      line: selling.pct ? `You sell ${selling.pct}% of your ${held.symbol} for about ${money(get)} in SUI. Price can move 1% before it lands.` : null,
      go: `Sell ${money(get)}`,
      busy: busy === held.symbol,
    } : null,
  };
}

const TODAY: DesktopMove = { amount: "$96.40", dir: "up" };
const noop = () => {};

type SheetStart = Readonly<{
  /** The coins: the board's seven, still loading, or none yet. */
  coins?: "board" | "loading" | "empty";
  /** A coin's sell row open from the start, with a preset picked or not. */
  sell?: Selling | null;
  /** That sale already signing. */
  busy?: boolean;
}>;

/** The dock with the portfolio sheet open; Sell, the presets and "Sell $X" work as on the board. */
export function PortfolioSheetExample({ coins = "board", sell: start = null, busy: startBusy = false }: SheetStart) {
  const [selling, setSelling] = useState<Selling | null>(start);
  const [busy, setBusy] = useState<string | null>(startBusy && start ? start.symbol : null);
  const [open, setOpen] = useState(true);
  const held = coins === "loading" ? null : coins === "empty" ? [] : BOARD_HELD;
  return (
    <div className={styles.dockPage}>
      <DesktopDock
        account={{
          portfolio: {
            total: coins === "empty" ? "$2,437.28" : "$14,251.95",
            today: coins === "empty" ? null : TODAY,
            coins: held?.map((each) => heldCoin(each, selling?.symbol === each.symbol ? selling : null, busy)) ?? null,
            profileHref: "#profile", onDeposit: noop, onWithdraw: noop, onBridge: noop,
            onSell: (key) => setSelling((now) => (now?.symbol === key ? null : { symbol: key, pct: null })),
            onSellPct: (key, pct) => setSelling({ symbol: key, pct }),
            onSellGo: (key) => {
              setBusy(key);
              setTimeout(() => {
                setBusy(null);
                setSelling(null);
              }, 1500);
            },
            onBuy: noop, open, onOpenChange: setOpen,
          },
          balances: { SUI: "140.1", USDC: "1,930" },
        }}
        hotkeys={{ keys: DEFAULT_HOTKEYS, onChange: noop, tabOrder: DESKTOP_TAB_ORDER, open: false, onOpenChange: noop }} links={{ x: "#x", telegram: "#telegram" }}
        onPay={noop} onSwap={noop} pay="SUI"
        quickBuy={{ amount: "2", presets: ["1", "2", "5", "10"], onAmount: noop, slippage: "1", slippages: ["0.5", "1", "3", "5"], onSlippage: noop, open: false, onOpenChange: noop }}
        sound={{ on: true, volume: 70, onChange: noop, open: false, onOpenChange: noop }} />
    </div>
  );
}

/** The phone board's wallet money (Mobile.dc.html `#wl-sheet`). */
const PHONE_WALLET: PortfolioWalletProps = {
  total: "$14,251.38",
  today: { text: "+$96", dir: "up" },
  balances: [
    { symbol: "SUI", amount: "140.10", usd: "$507.16" },
    { symbol: "USDC", amount: "1,930.12", usd: "$1,930.12" },
  ],
  profileHref: "#portfolio",
};

/** The phone wallet sheet open on its money; `wallet` changes it. */
export function PortfolioWalletExample({ wallet = PHONE_WALLET }: Readonly<{ wallet?: PortfolioWalletProps }>) {
  return <PhoneWalletSheet onAction={noop} onOpenChange={noop} open wallet={wallet} />;
}

export const DOWN_DAY: PortfolioWalletProps = {
  total: "$412.98",
  today: { text: "−$36", dir: "down" },
  balances: [
    { symbol: "SUI", amount: "0.42", usd: "$1.52" },
    { symbol: "USDC", amount: "0", usd: null },
  ],
  profileHref: "#portfolio",
};
