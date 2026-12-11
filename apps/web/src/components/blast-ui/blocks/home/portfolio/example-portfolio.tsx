"use client";

import { useState } from "react";

import { HomeFrameExample } from "../desktop/example-bar.tsx";
import { BOARD_CASH } from "../desktop/example-cash-data.ts";
import type { DesktopPortfolioCoin } from "../desktop/DesktopPortfolio.tsx";
import { PhoneWalletSheet } from "../wallet/PhoneWalletSheet.tsx";
import type { PortfolioWalletProps } from "./PortfolioWallet.tsx";

type Held = Readonly<{
  symbol: string;
  name: string;
  tone: DesktopPortfolioCoin["tone"];
  value: number;
  /** What it cost; null for a coin bought outside Blast. */
  cost: number | null;
  pct: number;
}>;

/** The board's coins worth $1 or more, biggest first (Main.dc.html `PFL`), and a coin bought elsewhere. */
const BOARD_HELD: readonly Held[] = [
  { symbol: "AUG", name: "August", tone: "warn", value: 4298, cost: 3014, pct: 42.6 },
  { symbol: "STONE", name: "Stone Cut", tone: "cyan", value: 2677.6, cost: 2265.3, pct: 18.2 },
  { symbol: "WAL", name: "Walrus", tone: "cyan", value: 1204.4, cost: 1180.2, pct: 2.1 },
  { symbol: "VELA", name: "Vela", tone: "cyan", value: 982.01, cost: 923.81, pct: 6.3 },
  { symbol: "SNOW", name: "Snowball", tone: "violet", value: 945.92, cost: 849.12, pct: 11.4 },
  { symbol: "SUN", name: "Sun", tone: "warn", value: 572.19, cost: null, pct: 0 },
  { symbol: "DRIFT", name: "Drift", tone: "neutral", value: 412.98, cost: 449.38, pct: -8.1 },
  { symbol: "CLOUD", name: "Cloudline", tone: "warn", value: 378.12, cost: 390.62, pct: -3.2 },
];

/** The board's money: whole dollars from $1,000, cents below. */
function money(usd: number): string {
  const digits = usd < 1000 ? 2 : 0;
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function heldCoin(held: Held, busy: string | null): DesktopPortfolioCoin {
  const gain = held.cost === null ? null : held.value - held.cost;
  return {
    key: held.symbol,
    symbol: held.symbol,
    name: held.name,
    tone: held.tone,
    href: `#${held.symbol.toLowerCase()}`,
    value: money(held.value),
    cost: held.cost === null ? null : money(held.cost),
    // Shown under the value only when there is no cost to show there.
    amount: `${Math.round(held.value * 2100).toLocaleString("en-US")} ${held.symbol}`,
    gain: gain === null ? null : { amount: money(Math.abs(gain)), dir: gain >= 0 ? "up" : "down", pct: `${held.pct >= 0 ? "+" : "−"}${Math.abs(held.pct).toFixed(1)}%` },
    gainMissing: gain === null ? { note: "Bought outside Blast, so there is no gain to show." } : undefined,
    buy: { label: `Quick buy 2 SUI of ${held.name}`, amount: "2", coin: "SUI" },
    sellBusy: busy === held.symbol,
  };
}

const noop = () => {};

type SheetStart = Readonly<{
  /** The coins: the board's own, still loading, or none yet. */
  coins?: "board" | "loading" | "empty";
  busy?: boolean;
  /** Adds a coin no price reaches, so the total is a part and the mark beside it says so. */
  unpriced?: boolean;
}>;

/**
 * A coin nothing prices: no value, no cost, no gain. Its row says "No price" where the figure goes
 * and the dash in Gain says why, and the total above carries the mark that it leaves money out.
 */
const NO_PRICE: DesktopPortfolioCoin = {
  key: "FOG",
  symbol: "FOG",
  name: "Fogline",
  tone: "neutral",
  href: "#fog",
  value: "",
  cost: null,
  amount: "2.4M FOG",
  gain: null,
  gainMissing: { note: "No price for this coin yet, so there is no gain to show." },
  buy: { label: "Quick buy 2 SUI of Fogline", amount: "2", coin: "SUI" },
};

/** The portfolio drawer open over Home's frame. */
export function PortfolioSheetExample({ coins = "board", busy = false, unpriced = false }: SheetStart) {
  const [rows] = useState(() => coins === "loading" ? null : coins === "empty" ? [] : [
    ...BOARD_CASH,
    ...BOARD_HELD.map((each) => heldCoin(each, busy ? "STONE" : null)),
    ...(unpriced ? [NO_PRICE] : []),
  ]);
  return <HomeFrameExample coins={rows} open="portfolio" unpriced={unpriced} {...(coins === "empty" ? { total: "$2,437.28", today: null } : {})} />;
}

/** The phone board's wallet money (Mobile.dc.html `#wl-sheet`): cash, then the coins, then the rest in one line. */
const PHONE_WALLET: PortfolioWalletProps = {
  total: "$14,251.38",
  today: { text: "+0.68%", dir: "up" },
  balances: [
    { key: "sui", symbol: "SUI", pay: "SUI", amount: "140.10", usd: "$507.16" },
    { key: "usdc", symbol: "USDC", pay: "USDC", amount: "1,930.12", usd: "$1,930.12" },
    { key: "0xaug::august::AUGUST", symbol: "AUG", amount: "1,204,000.00", usd: "$4,298.00" },
    { key: "0xstone::stone::STONE", symbol: "STONE", amount: "88,120.45", usd: "$2,677.60" },
    { key: "0xvela::vela::VELA", symbol: "VELA", amount: "412,000.00", usd: "$982.01" },
    { key: "rest", symbol: "Other coins", amount: "4 coins", usd: "$2,309.21" },
  ],
};

/** The phone wallet sheet open on its money; `wallet` changes it. */
export function PortfolioWalletExample({ wallet = PHONE_WALLET }: Readonly<{ wallet?: PortfolioWalletProps }>) {
  return <PhoneWalletSheet onAction={noop} onOpenChange={noop} open wallet={wallet} />;
}

export const DOWN_DAY: PortfolioWalletProps = {
  total: "$412.98",
  today: { text: "−8.02%", dir: "down" },
  balances: [
    { key: "sui", symbol: "SUI", pay: "SUI", amount: "0.42", usd: "$1.52" },
    { key: "usdc", symbol: "USDC", pay: "USDC", amount: "0", usd: null },
    { key: "0xdrift::drift::DRIFT", symbol: "DRIFT", amount: "9,120.00", usd: "$411.46" },
    { key: "0xfog::fog::FOG", symbol: "FOG", amount: "2,400,000.00", usd: null },
  ],
};
