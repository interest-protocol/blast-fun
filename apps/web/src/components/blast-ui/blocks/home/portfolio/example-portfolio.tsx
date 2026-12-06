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

/** What this sheet says about an unpriced holding, as the live screen says it. */
const PARTIAL = "Some assets have no price and aren’t included in these values.";

type Group = "ecosystem" | "memes" | "stables";

type Held = Readonly<{
  symbol: string;
  name: string;
  tone: DesktopPortfolioCoin["tone"];
  value: number;
  /** What it cost; null for a coin whose cost the read does not know yet. */
  cost: number | null;
  pct: number;
  marketCap: string;
  group: Group;
}>;

/** The board's coins worth $1 or more, biggest first (Main.dc.html `PFL`), and a coin with no cost yet. */
const BOARD_HELD: readonly Held[] = [
  { symbol: "AUG", name: "August", tone: "warn", value: 4298, cost: 3014, pct: 42.6, marketCap: "$148K", group: "memes" },
  { symbol: "STONE", name: "Stone Cut", tone: "cyan", value: 2677.6, cost: 2265.3, pct: 18.2, marketCap: "$48.2K", group: "memes" },
  { symbol: "WAL", name: "Walrus", tone: "cyan", value: 1204.4, cost: 1180.2, pct: 2.1, marketCap: "$1.4B", group: "ecosystem" },
  { symbol: "VELA", name: "Vela", tone: "cyan", value: 982.01, cost: 923.81, pct: 6.3, marketCap: "$94K", group: "memes" },
  { symbol: "SNOW", name: "Snowball", tone: "violet", value: 945.92, cost: 849.12, pct: 11.4, marketCap: "$52.1K", group: "memes" },
  { symbol: "USDsui", name: "USDsui", tone: "neutral", value: 600, cost: 600, pct: 0, marketCap: "$88M", group: "stables" },
  { symbol: "SUN", name: "Sun", tone: "warn", value: 572.19, cost: null, pct: 0, marketCap: "$121K", group: "memes" },
  { symbol: "DRIFT", name: "Drift", tone: "neutral", value: 412.98, cost: 449.38, pct: -8.1, marketCap: "$29K", group: "memes" },
  { symbol: "CLOUD", name: "Cloudline", tone: "warn", value: 378.12, cost: 390.62, pct: -3.2, marketCap: "$24.9K", group: "memes" },
];

const NO_CASH_GAIN = "Cash in your wallet, so there is no gain to measure.";
/** The curated marks the live rows use for cash (`core-coins.ts`), which are square, as a tile needs. */
const CASH_LOGO = {
  sui: "https://statics.noodles.fi/logo/9617893563456752127",
  usdc: "https://statics.noodles.fi/logo/12910532333836854800.png",
} as const;

/** The wallet's own cash, as the sheet lists it over the coins: no cost, no gain, nothing to tap. */
const BOARD_CASH: readonly DesktopPortfolioCoin[] = [
  { key: "sui", symbol: "SUI", name: "Sui", logo: CASH_LOGO.sui, value: "$507.16", amount: "140.10 SUI", gain: null, gainMissing: { note: NO_CASH_GAIN } },
  { key: "usdc", symbol: "USDC", name: "USD Coin", logo: CASH_LOGO.usdc, value: "$1,930.12", amount: "1,930.12 USDC", gain: null, gainMissing: { note: NO_CASH_GAIN } },
];

const CASH_GROUP: Readonly<Record<string, Group>> = { sui: "ecosystem", usdc: "stables" };

/** The board's money: whole dollars from $1,000, cents below. */
function money(usd: number): string {
  const digits = usd < 1000 ? 2 : 0;
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

type Selling = Readonly<{ symbol: string; pct: PortfolioSellPct | null }>;

function heldCoin(held: Held, selling: Selling | null, busy: string | null): DesktopPortfolioCoin {
  const gain = held.cost === null ? null : held.value - held.cost;
  const get = selling?.pct ? held.value * selling.pct / 100 : 0;
  return {
    key: held.symbol,
    symbol: held.symbol,
    name: held.name,
    tone: held.tone,
    href: `#${held.symbol.toLowerCase()}`,
    marketCap: held.marketCap,
    value: money(held.value),
    cost: held.cost === null ? null : money(held.cost),
    // Shown under the value only when there is no cost to show there.
    amount: `${Math.round(held.value * 2100).toLocaleString("en-US")} ${held.symbol}`,
    gain: gain === null ? null : { amount: money(Math.abs(gain)), dir: gain >= 0 ? "up" : "down", pct: `${held.pct >= 0 ? "+" : "−"}${Math.abs(held.pct).toFixed(1)}%` },
    gainMissing: gain === null ? { note: "What you paid for this isn’t known yet, so there is no gain." } : undefined,
    buy: { label: `Quick buy 2 SUI of ${held.name}`, amount: "2", coin: "SUI" },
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
  /** The coins: the board's own, still loading, or none yet. */
  coins?: "board" | "loading" | "empty";
  /** A coin's sell row open from the start, with a preset picked or not. */
  sell?: Selling | null;
  /** That sale already signing. */
  busy?: boolean;
  /** Some holdings have no price, so the total is a subtotal and says " · Partial". */
  partial?: boolean;
}>;

/** The dock with the portfolio sheet open; Sell, the presets and "Sell $X" work as on the board. */
export function PortfolioSheetExample({ coins = "board", sell: start = null, busy: startBusy = false, partial = false }: SheetStart) {
  const [selling, setSelling] = useState<Selling | null>(start);
  const [busy, setBusy] = useState<string | null>(startBusy && start ? start.symbol : null);
  const [open, setOpen] = useState(true);
  const [group, setGroup] = useState("all");
  const rows = coins === "loading" ? null : coins === "empty" ? [] : [
    ...BOARD_CASH,
    ...BOARD_HELD.map((each) => heldCoin(each, selling?.symbol === each.symbol ? selling : null, busy)),
  ];
  const groupOf = (row: DesktopPortfolioCoin) => CASH_GROUP[row.key] ?? BOARD_HELD.find((each) => each.symbol === row.key)?.group ?? "memes";
  const shown = rows === null || group === "all" ? rows : rows.filter((row) => groupOf(row) === group);
  const chips = (["ecosystem", "memes", "stables"] as const).map((id) => ({
    id,
    label: id === "ecosystem" ? "Ecosystem" : id === "memes" ? "Memes" : "Stables",
    count: (rows ?? []).filter((row) => groupOf(row) === id).length,
  }));
  return (
    <div className={styles.dockPage}>
      <DesktopDock
        account={{
          portfolio: {
            total: coins === "empty" ? "$2,437.28" : "$14,251.95",
            today: coins === "empty" ? null : TODAY,
            partial: partial ? PARTIAL : undefined,
            coins: shown,
            tabs: rows && rows.length > 0 ? { items: [{ id: "all", label: "All", count: rows.length }, ...chips], value: group, onValue: setGroup } : undefined,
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

/** The phone board's wallet money (Mobile.dc.html `#wl-sheet`): cash, then the coins, then the rest in one line. */
const PHONE_WALLET: PortfolioWalletProps = {
  total: "$14,251.38",
  today: { text: "+$96", dir: "up" },
  balances: [
    { key: "sui", symbol: "SUI", pay: "SUI", amount: "140.10", usd: "$507.16" },
    { key: "usdc", symbol: "USDC", pay: "USDC", amount: "1,930.12", usd: "$1,930.12" },
    { key: "0xaug::august::AUGUST", symbol: "AUG", amount: "1,204,000.00", usd: "$4,298.00" },
    { key: "0xstone::stone::STONE", symbol: "STONE", amount: "88,120.45", usd: "$2,677.60" },
    { key: "0xvela::vela::VELA", symbol: "VELA", amount: "412,000.00", usd: "$982.01" },
    { key: "rest", symbol: "Other coins", amount: "4 coins", usd: "$2,309.21" },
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
  partial: PARTIAL,
  balances: [
    { key: "sui", symbol: "SUI", pay: "SUI", amount: "0.42", usd: "$1.52" },
    { key: "usdc", symbol: "USDC", pay: "USDC", amount: "0", usd: null },
    { key: "0xdrift::drift::DRIFT", symbol: "DRIFT", amount: "9,120.00", usd: "$411.46" },
    { key: "0xfog::fog::FOG", symbol: "FOG", amount: "2,400,000.00", usd: null },
  ],
  profileHref: "#portfolio",
};
