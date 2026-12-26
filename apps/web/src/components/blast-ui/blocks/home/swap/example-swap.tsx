"use client";

/*
 * The frozen desktop board's Swap dialog, for the Swap block examples only: the board's coins,
 * holdings, prices and figures (Main.dc.html, 10 SUI paid from a 140.1 SUI balance).
 */
import { useState } from "react";

import { KitDefs, PAY_COIN_ICON } from "../../../kit/icons-coin.tsx";
import type { TileTone } from "../../../kit/Tile.tsx";
import type { QuoteFacts } from "../../coin/quote-rows.tsx";
import { SwapDialog, type SwapCoin, type SwapDialogView, type SwapPickRow, type SwapPicker } from "./SwapDialog.tsx";

function coin(symbol: string, name: string, tone?: TileTone, verified?: boolean): SwapCoin {
  return { key: symbol, symbol, name, logo: null, tone, verified };
}

export const SWAP_COINS = {
  SUI: { key: "SUI", symbol: "SUI", name: "Sui", logo: PAY_COIN_ICON.SUI },
  USDC: { key: "USDC", symbol: "USDC", name: "USD Coin", logo: PAY_COIN_ICON.USDC },
  STONE: coin("STONE", "Stone Cut", "cyan", true),
  SNOW: coin("SNOW", "Snowball", "violet"),
  AUG: coin("AUG", "August", "warn"),
  VELA: coin("VELA", "Vela", "cyan", true),
  SUN: coin("SUN", "Sun", "warn"),
  DRIFT: coin("DRIFT", "Drift", "neutral"),
  CLOUD: { ...coin("CLOUD", "Cloudline", "warn"), warning: "This is not the CLOUD listed on Blast" },
  PRISM: coin("PRISM", "Prism"),
  MOON: coin("MOON", "Paper Moon"),
  MINT: coin("MINT", "Mint"),
  ZEST: coin("ZEST", "Zest", "neutral"),
  KELP: coin("KELP", "Kelp"),
  NIGHT: coin("NIGHT", "Night Shift", "violet"),
  RAD: coin("RAD", "Radial"),
  QUILL: coin("QUILL", "Quill"),
} satisfies Record<string, SwapCoin>;

type Symbol = keyof typeof SWAP_COINS;

/** What you hold: worth and amount. */
const HELD: Partial<Record<Symbol, [string, string]>> = {
  STONE: ["$2,677.68", "55.6M STONE"],
  SNOW: ["$945.92", "18.2M SNOW"],
  AUG: ["$4,298.42", "29.0M AUG"],
  USDC: ["$1,930.12", "1,930 USDC"],
  VELA: ["$982.01", "10.4M VELA"],
  SUN: ["$572.19", "4.7M SUN"],
  SUI: ["$448.32", "140.1 SUI"],
  DRIFT: ["$412.98", "14.2M DRIFT"],
  CLOUD: ["$378.13", "15.2M CLOUD"],
};

/** Market cap and the day's change of what you do not hold. */
const MARKET: Partial<Record<Symbol, [string, string]>> = {
  PRISM: ["$40.6K", "+16.1%"],
  MOON: ["$9.4K", "+15.2%"],
  MINT: ["$38.3K", "+14.8%"],
  ZEST: ["$4.1K", "+13.7%"],
  KELP: ["$39.6K", "+13.1%"],
  NIGHT: ["$86K", "+12.5%"],
  RAD: ["$12.6K", "+10.7%"],
  QUILL: ["$17.1K", "+6.5%"],
};

function row(symbol: Symbol, current: Symbol | null): SwapPickRow {
  const c = SWAP_COINS[symbol];
  const held = HELD[symbol];
  const market = MARKET[symbol] ?? ["", ""];
  return held
    ? { coin: c, top: held[0], sub: held[1], dir: "flat", label: `${symbol}, ${c.name}, you hold ${held[0]}`, current: symbol === current }
    : { coin: c, top: market[0], sub: market[1], dir: "up", label: `${symbol}, ${c.name}, market cap ${market[0]}`, current: symbol === current };
}

/** A line that rises or falls, so the Hot cards show both colours. */
const hotLine = (dir: "up" | "down") =>
  Array.from({ length: 24 }, (_, n) => 100 + (dir === "up" ? 1.6 : -1.4) * n + Math.sin(n / 2) * 2.2);

/** The picker's Hot cards: the same trending coins its rows would list. */
const HOT = (["PRISM", "MOON", "MINT", "ZEST", "KELP", "NIGHT", "RAD", "QUILL"] as const).map((symbol, n) => {
  const coin = SWAP_COINS[symbol];
  const [value, change] = MARKET[symbol] ?? ["", ""];
  const dir = change.startsWith("−") ? ("down" as const) : ("up" as const);
  return {
    key: coin.key, name: coin.name, symbol, logo: coin.logo, tone: coin.tone, toneKey: coin.key,
    // The first card is verified and the second is the coin already on this side, so the card
    // draws both marks a picker row draws.
    verified: n === 0, current: n === 1 ? true : undefined,
    spark: hotLine(n % 4 === 3 ? "down" : "up"), sparkTrend: dir,
    value, change: change ? { text: change, dir } : null,
    label: `${coin.name}, ${symbol}, market cap ${value}, ${change}${n === 0 ? ", verified" : ""}`,
  };
});

function picker(side: "pay" | "get", current: Symbol | null, query = ""): SwapPicker {
  const chips = (["SUI", "USDC"] as const).map((s) => ({ coin: SWAP_COINS[s], current: s === current }));
  if (query === "st") return { side, query, chips, groups: [{ id: "results", title: "Results", rows: (["AUG", "STONE", "ZEST"] as const).map((s) => row(s, current)) }], empty: false };
  if (query) return { side, query, chips, groups: [], empty: true };
  return {
    side,
    query,
    chips,
    empty: false,
    hot: HOT,
    groups: [
      { id: "recent", title: "Recent", rows: (["STONE", "SNOW"] as const).map((s) => row(s, current)) },
      { id: "yours", title: "Yours", rows: (["AUG", "STONE", "USDC", "VELA", "SNOW", "SUN", "SUI", "DRIFT", "CLOUD"] as const).map((s) => row(s, current)) },
      { id: "trending", title: "Trending", rows: (["PRISM", "MOON", "MINT", "ZEST", "KELP", "NIGHT", "RAD", "QUILL"] as const).map((s) => row(s, current)) },
      { id: "new", title: "New", rows: (["MINT", "ZEST", "NIGHT"] as const).map((s) => row(s, current)) },
      { id: "graduated", title: "Graduated", rows: (["PRISM", "MOON", "QUILL"] as const).map((s) => row(s, current)) },
    ],
  };
}

const PAY = { coin: SWAP_COINS.SUI, amount: "10", balance: "140.1", usd: "$32.00" };

const QUOTE: QuoteFacts = {
  minimum: { text: "655,290 STONE", exact: "655,290.184402 STONE" }, blastFee: "0.3%", network: "Paid by Blast",
  rate: "1 SUI = 66,190.9 STONE", impact: { value: "0.41%", tone: null }, slippage: "0.5%", route: "Cetus",
};

/** Opened from Swap: 10 SUI, no coin picked yet. */
export const EMPTY_VIEW: SwapDialogView = {
  title: "Swap",
  payLabel: "You pay",
  price: null,
  picker: null,
  pay: PAY,
  get: { coin: null, amount: "0", usd: "$0.00", quickPicks: [SWAP_COINS.USDC, SWAP_COINS.PRISM, SWAP_COINS.DRIFT, SWAP_COINS.MOON] },
  flip: { off: true },
  locked: false,
  picked: () => null,
  empty: false,
  slippage: { value: "0.5", invalid: false, readOnly: false },
  detailsOpen: false,
  rows: { facts: { minimum: null, blastFee: null, network: "Paid by Blast", rate: null, impact: null, slippage: "0.5%", route: null } },
  error: null,
  notice: null,
  action: { verb: "Swap", block: { reason: "Select a coin", field: "get" } },
};

/** STONE picked: the quote, the line and Buy. */
export const BUY_VIEW: SwapDialogView = {
  ...EMPTY_VIEW,
  title: "Buy STONE",
  price: { text: "$0.0000482", change: { text: "+2.9%", dir: "up" } },
  get: { coin: SWAP_COINS.STONE, amount: "661,909", usd: "$31.90", quickPicks: [] },
  flip: { off: false },
  rows: { facts: QUOTE },
  action: { verb: "Buy STONE" },
};

export const SWAP_VIEWS = {
  empty: EMPTY_VIEW,
  buy: BUY_VIEW,
  pickPay: { ...EMPTY_VIEW, title: "Pay with", picker: picker("pay", "SUI") },
  pickGet: { ...BUY_VIEW, title: "Select coin", picker: picker("get", "STONE") },
  search: { ...EMPTY_VIEW, title: "Pay with", picker: picker("pay", "SUI", "st") },
  searchNone: { ...EMPTY_VIEW, title: "Pay with", picker: picker("pay", "SUI", "zzz") },
  short: {
    ...BUY_VIEW,
    pay: { ...PAY, amount: "200", usd: "$640.00" },
    get: { ...BUY_VIEW.get, amount: "13,238,174", usd: "$638.08" },
    action: { verb: "Buy STONE", block: { reason: "Not enough SUI", tone: "wrong", field: "pay", short: true } },
  },
  longQuote: {
    ...BUY_VIEW,
    get: { ...BUY_VIEW.get, amount: "13,238,174.481920517" },
    rows: { facts: { ...QUOTE, minimum: { text: "13,105,792.7 STONE", exact: "13,105,792.737101311 STONE" } } },
  },
  invalidSlippage: {
    ...BUY_VIEW,
    slippage: { value: "99999999", invalid: true, readOnly: false },
    action: { verb: "Buy STONE", block: { reason: "Set slippage to 0.01–5%", tone: "wrong", field: "slippage" } },
  },
  busy: { ...BUY_VIEW, flip: { off: true }, locked: true, action: { verb: "Buy STONE", working: "Buying…" } },
  reading: { ...BUY_VIEW, get: { ...BUY_VIEW.get, amount: "0", usd: "$0.00" }, rows: EMPTY_VIEW.rows, waiting: true, action: { verb: "Buy STONE", waiting: true } },
  review: { ...BUY_VIEW, rows: { facts: { ...QUOTE, impact: { value: "11.2%", tone: "down" } }, priceChanged: true }, action: { verb: "Price changed. Confirm buy" } },
  failed: { ...BUY_VIEW, error: "The swap would fail on chain. Nothing was sent." },
  done: {
    ...BUY_VIEW,
    pay: { ...PAY, amount: "", usd: "$0.00" },
    get: { ...BUY_VIEW.get, amount: "0", usd: "$0.00" },
    locked: true,
    flip: { off: true },
    action: { verb: "Buy STONE", done: "Bought" },
  },
} satisfies Record<string, SwapDialogView>;

/** The dialog, open on one board state (named, since a server example cannot hand a client file its data); the controls answer as no-ops so the frame stays put. */
export function SwapExample({ state }: Readonly<{ state: keyof typeof SWAP_VIEWS }>) {
  const view = SWAP_VIEWS[state];
  const [open, setOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const none = () => undefined;
  return (
    <>
      {/* The shared sparkline gradients a real screen mounts once (DesktopHome does), so the fixture fills its lines too. */}
      <KitDefs />
      <SwapDialog onAmount={none} onBack={none} onChoose={none} onFlip={none} onOpenChange={setOpen} onPick={none} onPreset={none}
        onPress={none} onQuery={none} onQueryEnter={none} onSlippage={none} onDetailsOpen={setDetailsOpen} open={open} view={{ ...view, detailsOpen }} />
    </>
  );
}
