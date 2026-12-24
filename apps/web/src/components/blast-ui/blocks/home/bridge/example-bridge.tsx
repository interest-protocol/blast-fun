"use client";

import { useState } from "react";

import { PAY_COIN_ICON } from "../../../kit/icons-coin.tsx";
import { PhoneWalletFlowSheet } from "../wallet/PhoneWalletFlowSheet.tsx";
import { WalletDialog } from "../wallet/WalletDialog.tsx";
import { BRIDGE_LOGO, chainTile, coinTile, walletTile } from "./bridge-brands.ts";
import { focusBridgeField } from "./bridge-fields.ts";
import {
  BridgeView,
  type BridgeCoin,
  type BridgeFormStep,
  type BridgeMainAction,
  type BridgePanelView,
  type BridgePickStep,
  type BridgeRecentRow,
  type BridgeStatusStep,
  type BridgeViewActions,
  type BridgeWalletsStep,
} from "./BridgeView.tsx";

/** The board's ETH and BTC marks (Main.dc.html `COIN`), for the catalog only; the app shows Mayan's token logos. */
const ETH_LOGO =
  "data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%2032%2032%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Ccircle%20cx%3D%2216%22%20cy%3D%2216%22%20r%3D%2216%22%20fill%3D%22%23627EEA%22%2F%3E%3Cg%20fill%3D%22%23FFF%22%3E%3Cpath%20fill-opacity%3D%22.602%22%20d%3D%22M16.498%204v8.87l7.497%203.35z%22%2F%3E%3Cpath%20d%3D%22M16.498%204L9%2016.22l7.498-3.35z%22%2F%3E%3Cpath%20fill-opacity%3D%22.602%22%20d%3D%22M16.498%2021.968v6.027L24%2017.616z%22%2F%3E%3Cpath%20d%3D%22M16.498%2027.995v-6.028L9%2017.616z%22%2F%3E%3Cpath%20fill-opacity%3D%22.2%22%20d%3D%22M16.498%2020.573l7.497-4.353-7.497-3.348z%22%2F%3E%3Cpath%20fill-opacity%3D%22.602%22%20d%3D%22M9%2016.22l7.498%204.353v-7.701z%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E";
const BTC_LOGO =
  "data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%2032%2032%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Ccircle%20cx%3D%2216%22%20cy%3D%2216%22%20r%3D%2216%22%20fill%3D%22%23F7931A%22%2F%3E%3Cpath%20fill%3D%22%23FFF%22%20d%3D%22M23.189%2014.02c.314-2.096-1.283-3.223-3.465-3.975l.708-2.84-1.728-.43-.69%202.765c-.454-.114-.92-.22-1.385-.326l.695-2.783L15.596%206l-.708%202.839c-.376-.086-.746-.17-1.104-.26l.002-.009-2.384-.595-.46%201.846s1.283.294%201.256.312c.7.175.826.638.805%201.006l-.806%203.235c.048.012.11.03.18.057l-.183-.045-1.13%204.532c-.086.212-.303.531-.793.41.018.025-1.256-.313-1.256-.313l-.858%201.978%202.25.561c.418.105.828.215%201.231.318l-.715%202.872%201.727.43.708-2.84c.472.127.93.245%201.378.357l-.706%202.828%201.728.43.715-2.866c2.948.558%205.164.333%206.097-2.333.752-2.146-.037-3.385-1.588-4.192%201.13-.26%201.98-1.003%202.207-2.538zm-3.95%205.538c-.533%202.147-4.148.986-5.32.695l.95-3.805c1.172.293%204.929.872%204.37%203.11zm.535-5.569c-.487%201.953-3.495.96-4.47.717l.86-3.45c.975.243%204.118.696%203.61%202.733z%22%2F%3E%3C%2Fsvg%3E";

/** The board's demo prices, balances and wallets (Main.dc.html `TPX`, `XB`, `BW`, `WALS`, `WADDR`). */
const PX: Readonly<Record<string, number>> = { ETH: 3000, SOL: 140, POL: 0.2, AVAX: 22, HYPE: 28, MON: 0.05, USDC: 1, USDT: 1, WBTC: 90000, BONK: 0.00002, JUP: 0.5, SUI: 3.2 };
const NAME: Readonly<Record<string, string>> = { ETH: "Ether", USDC: "USD Coin", USDT: "Tether", WBTC: "Wrapped BTC", SOL: "Solana", POL: "Polygon", AVAX: "Avalanche", HYPE: "Hyperliquid", MON: "Monad", BONK: "Bonk", JUP: "Jupiter", SUI: "Sui" };
const LOGO: Readonly<Record<string, string>> = { ETH: ETH_LOGO, WBTC: BTC_LOGO, SUI: PAY_COIN_ICON.SUI, USDC: PAY_COIN_ICON.USDC };
const EXT_HELD: Readonly<Record<string, number>> = { ETH: 0.42, SOL: 12.4, POL: 820, AVAX: 31, HYPE: 14, MON: 9000, USDC: 450, USDT: 120, WBTC: 0.004, BONK: 18e6, JUP: 240 };
const BLAST_HELD: Readonly<Record<string, number>> = { SUI: 140.1, USDC: 1930.12 };
const GAS: Readonly<Record<string, number>> = { ETH: 0.0004, SOL: 0.01, POL: 1, AVAX: 0.05, HYPE: 0.02, MON: 5 };
const CHAINS = [
  ["base", "Base", "ETH", "evm"], ["ethereum", "Ethereum", "ETH", "evm"], ["arbitrum", "Arbitrum", "ETH", "evm"], ["optimism", "Optimism", "ETH", "evm"],
  ["polygon", "Polygon", "POL", "evm"], ["solana", "Solana", "SOL", "sol"], ["avalanche", "Avalanche", "AVAX", "evm"], ["linea", "Linea", "ETH", "evm"],
  ["unichain", "Unichain", "ETH", "evm"], ["hyperevm", "HyperEVM", "HYPE", "evm"], ["monad", "Monad", "MON", "evm"],
] as const;
type Family = "evm" | "sol";
const WALLETS: Readonly<Record<Family, readonly string[]>> = { evm: ["MetaMask", "Rabby", "Coinbase Wallet", "Phantom"], sol: ["Phantom", "Solflare", "Backpack"] };
/** Made-up wallets: long enough to shorten, held by nobody. */
const WALLET_ADDRESS: Readonly<Record<Family, string>> = { evm: `0x71C7${"0".repeat(32)}976F`, sol: `7xKX${"1".repeat(36)}gAsU` };

/** The board's own Bridge state (`brCh`, `brDir`, `brTk`, `brSc`, `brW`, `brAmt`, …), one field each. */
export type BridgeDemo = Readonly<{
  chain: string;
  dir: "in" | "out";
  ext: string;
  sui: "SUI" | "USDC";
  wallet: Readonly<{ name: string; family: Family; net: string }> | null;
  amount: string;
  /** An amount was typed since the panel opened, in either direction. */
  typed: boolean;
  quoting: boolean;
  repriced: boolean;
  msg: string;
  stage: "" | "sign" | "send";
  pick: "ext" | "sui" | null;
  query: string;
  wallets: boolean;
  approving: string | null;
  details: boolean;
  /** A route whose fee is set at redemption, so the figure above the button is not a floor. */
  mayChange: boolean;
  job: BridgeDemoJob | null;
  show: boolean;
}>;

type BridgeDemoJob = Readonly<{ fromCh: string; toCh: string; logo: string; sent: string; got: string; fee: string; secs: number; left: number; done: boolean }>;

const BRIDGE_DEMO: BridgeDemo = {
  chain: "base", dir: "in", ext: "USDC", sui: "SUI", wallet: null, amount: "", typed: false, quoting: false, repriced: false, msg: "", stage: "",
  pick: null, query: "", wallets: false, approving: null, details: false, mayChange: false, job: null, show: false,
};

const fmt = (n: number, dp: number) => n.toLocaleString("en-US", { maximumFractionDigits: dp, minimumFractionDigits: 0 });
const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function kfmt(n: number) {
  const a = Math.abs(n);
  if (a >= 1e9) return fmt(n / 1e9, 2) + "B";
  if (a >= 1e6) return fmt(n / 1e6, 2) + "M";
  if (a >= 1e4) return fmt(n / 1e3, 1) + "K";
  return fmt(n, a >= 100 ? 2 : a >= 1 ? 3 : 5);
}
const shortUsd = (n: number) => (n >= 1e4 ? "$" + kfmt(n) : usd(n));
const short = (a: string) => (a.length > 12 ? a.slice(0, 6) + "…" + a.slice(-4) : a);
const cut = (v: number, dp: number) => String(Math.floor(v * 10 ** dp + 1e-9) / 10 ** dp);
const mmss = (n: number) => Math.floor(n / 60) + ":" + ("0" + (n % 60)).slice(-2);

function coin(symbol: string, chain: Exclude<keyof typeof BRIDGE_LOGO, "usdc">, chainName: string): BridgeCoin {
  return { symbol, chain: chainName, img: LOGO[symbol] ?? null, tile: coinTile(symbol), chainLogo: BRIDGE_LOGO[chain] };
}

/** The board's numbers for a demo state (Main.dc.html, after "Bridge, rethought"). */
function demoFacts(s: BridgeDemo) {
  const index = Math.max(0, CHAINS.findIndex(([key]) => key === s.chain));
  const [ck, chainName, native, family] = CHAINS[index];
  const into = s.dir === "in";
  const extList = demoExtCoins(into, native, family);
  const et = extList.includes(s.ext) ? s.ext : "USDC";
  const wallet = s.wallet?.family === family ? s.wallet : null;
  const [payT, getT] = into ? [et, s.sui] : [s.sui, et];
  const extHeld = wallet ? EXT_HELD[et] : null;
  const [payBal, gas] = into ? [extHeld, GAS[et] ?? 0] : [BLAST_HELD[s.sui], 0];
  const amount = parseFloat(s.amount) || 0;
  const usdIn = amount * PX[payT];
  const feeUsd = demoFee(ck, into, usdIn);
  const small = amount > 0 && usdIn < Math.max(2, feeUsd * 2);
  const payMax = Math.max(0, (payBal ?? 0) - gas);
  const quoting = s.quoting && amount > 0 && !small;
  return {
    index, ck, chainName, family, into, extList, et, wallet, payT, getT, payBal, payMax, amount, usdIn, feeUsd, small, quoting,
    wrong: !!wallet && family === "evm" && wallet.net !== ck,
    minUsd: Math.max(2, feeUsd * 2),
    over: payBal != null && amount > payMax + 1e-12,
    outN: Math.max(0, (usdIn - feeUsd) / PX[getT]) * (s.repriced ? 0.997 : 1),
    quoted: amount > 0 && !small && !quoting,
    eta: demoEta(ck),
    walletLine: wallet ? wallet.name + " · " + short(WALLET_ADDRESS[family]) : "",
    walletAt: wallet ? WALLET_ADDRESS[family] : null,
  };
}
type DemoFacts = ReturnType<typeof demoFacts>;

function demoExtCoins(into: boolean, native: string, family: Family): readonly string[] {
  if (!into) return [native, "USDC"];
  return family === "sol" ? ["SOL", "USDC", "USDT", "BONK", "JUP"] : [native, "USDC", "USDT", "WBTC"];
}

const demoFee = (chain: string, into: boolean, usdIn: number) => (into ? (chain === "ethereum" ? 1.2 : 0.03) : 0.4) + usdIn * 0.0003;
const demoEta = (chain: string) => (chain === "ethereum" ? 70 : chain === "solana" ? 25 : 35);

/** The board's Bridge view for a demo state: the same numbers, lines and labels. `press` runs the main button's step. */
function bridgeDemoView(s: BridgeDemo, press: () => void): BridgePanelView {
  const f = demoFacts(s);
  const job = s.job;
  const announce = job?.done ? "Arrived: " + job.got + "." : "";
  if (s.show && job) return { ...statusView(job), announce };
  if (s.pick) return { ...pickView(s, f), announce };
  if (s.wallets) return { ...walletsView(s, f), announce };
  return { ...formView(s, f, press), announce };
}

function statusView(job: BridgeDemoJob): Omit<BridgeStatusStep, "announce"> {
  const done = job.done;
  const wallet = (chain: string) => {
    const address = chain === "Sui" ? "0x" + "ab".repeat(32) : WALLET_ADDRESS[chain === "Solana" ? "sol" : "evm"];
    return { address, text: short(address) };
  };
  return {
    step: "status", state: done ? "done" : "move", title: done ? "Arrived" : "On the way",
    sub: done ? "In your " + (job.toCh === "Sui" ? "Blast wallet" : job.toCh + " wallet") : "Bridging · ~" + mmss(job.left) + " left",
    progress: done ? 1 : Math.max(0.06, 1 - job.left / job.secs),
    route: {
      wallets: { from: wallet(job.fromCh), to: wallet(job.toCh) },
      from: job.fromCh, to: job.toCh, sent: job.sent, got: done ? job.got : "≈ " + job.got,
      fromLogo: job.fromCh === "Sui" ? BRIDGE_LOGO.sui : job.logo,
      toLogo: job.toCh === "Sui" ? BRIDGE_LOGO.sui : job.logo,
    },
    href: "https://explorer.mayan.finance/",
    receipt: { fee: job.fee, took: done ? mmss(job.secs) : "" },
    button: done ? "Done" : "Bridge more",
  };
}

function pickView(s: BridgeDemo, f: DemoFacts): Omit<BridgePickStep, "announce"> {
  const ext = s.pick === "ext";
  const list = ext ? f.extList : ["SUI", "USDC"];
  const [pickChain, pickName] = ext ? [f.ck, f.chainName] : ["sui", "Sui"] as const;
  const q = s.query.trim().toLowerCase();
  const rows = list.filter((t) => !q || t.toLowerCase().includes(q) || (NAME[t] ?? t).toLowerCase().includes(q));
  const current = ext ? f.et : s.sui;
  const sideTitle = f.into ? "Get on Sui" : "Send from Blast";
  return {
    step: "pick",
    title: ext ? (f.into ? "From" : "To") : sideTitle,
    chains: ext ? {
      options: CHAINS.map(([key, name]) => ({ key, name, logo: BRIDGE_LOGO[key], tile: chainTile(key), on: key === f.ck })),
    } : null,
    search: ext ? { query: s.query, placeholder: "Search coin on " + f.chainName } : null,
    listLabel: "Coins on " + pickName,
    rows: rows.map((t) => {
      const held = ext ? (f.wallet ? EXT_HELD[t] : null) : BLAST_HELD[t];
      const has = held != null;
      return {
        key: t, coin: coin(t, pickChain, pickName), name: NAME[t] ?? t, current: t === current,
        usd: has ? shortUsd(held * PX[t]) : "", amount: has ? kfmt(held) + " " + t : "",
        label: t + " on " + pickName + (has ? ", " + kfmt(held) + " held" : ""),
      };
    }),
    none: rows.length ? null : "No coin matches on " + f.chainName + ". Try the ticker.",
  };
}

function walletsView(s: BridgeDemo, f: DemoFacts): Omit<BridgeWalletsStep, "announce"> {
  const sub = (name: string, i: number) => (s.approving === name ? "Approve in " + name : i === 0 ? "Detected" : "");
  return {
    step: "wallets", title: "Connect " + f.chainName + " wallet",
    rows: WALLETS[f.family].map((name, i) => ({ key: name, name, tile: walletTile(name), busy: s.approving === name, sub: sub(name, i) })),
    note: f.into ? "This wallet sends. Coins land in your Blast wallet." : "This wallet receives on " + f.chainName + ".",
  };
}

function formLine(s: BridgeDemo, f: DemoFacts, minT: string, err: string): string {
  if (s.msg || err) return s.msg || err;
  if (s.repriced && f.quoted) return "Rate moved. You now get at least " + minT + ".";
  if (!f.quoted || !f.wallet || f.wrong) return "";
  /* The facts rows above the button carry the minimum and the fee now, so a quiet form says nothing. */
  return "";
}

const focusAmount = () => focusBridgeField("amount");

/** The main button of each demo state. */
function formAction(s: BridgeDemo, f: DemoFacts, press: () => void): BridgeMainAction {
  const action = { verb: "Bridge", onPress: press };
  if (s.stage === "sign") return { ...action, working: `Confirm in ${f.wallet?.name ?? "your wallet"}…` };
  if (s.stage === "send") return { ...action, working: "Sending…" };
  if (!f.wallet) return { ...action, verb: `Connect ${f.chainName} wallet` };
  if (f.wrong) return { ...action, verb: `Switch to ${f.chainName}` };
  if (!f.amount) return { ...action, block: { reason: "Enter an amount", goTo: focusAmount } };
  if (f.over) return { ...action, block: { reason: `Not enough ${f.payT}`, tone: "wrong", goTo: focusAmount } };
  if (f.small) return { ...action, block: { reason: "Change the amount or the coin", tone: "wrong", goTo: focusAmount } };
  if (f.quoting) return { ...action, waiting: "Getting a price" };
  return s.repriced ? { ...action, verb: "Bridge at new rate" } : action;
}

function formError(f: DemoFacts): string {
  if (f.small) return "Minimum is " + kfmt(f.minUsd / PX[f.payT]) + " " + f.payT + ".";
  // The button says it, unless the wallet has to switch network first.
  return f.over && f.wrong ? "Not enough " + f.payT + "." : "";
}

function recentRows(job: BridgeDemoJob | null): BridgeRecentRow[] {
  const past: BridgeRecentRow = { key: "past", logo: BRIDGE_LOGO.solana, route: "Solana → Sui", state: "done", text: "+74.2 SUI", label: "Solana to Sui, 50 USDC, arrived 74.2 SUI, 2 days ago" };
  if (!job) return [past];
  const tail = job.done ? ", arrived " + job.got : ", on the way";
  return [{ key: "job", logo: job.logo, route: job.fromCh + " → " + job.toCh, state: job.done ? "done" : "move", text: job.done ? "+" + job.got : "On the way · " + mmss(job.left),
    label: job.fromCh + " to " + job.toCh + ", " + job.sent + tail }, past];
}

function payField(s: BridgeDemo, f: DemoFacts, payC: BridgeCoin): BridgeFormStep["pay"] {
  const has = f.payBal != null;
  return {
    coin: payC, label: (f.into ? "From " : "Send ") + payC.symbol + " on " + payC.chain + ". Change",
    balance: has ? kfmt(f.payBal ?? 0) : "", max: has && f.payMax > 0,
    amount: s.amount, invalid: f.over || f.small, usd: "≈ " + usd(f.usdIn), wallet: f.into ? f.walletLine : "Blast wallet",
    walletAddress: f.into ? f.walletAt : null, locked: s.stage !== "",
  };
}

function getField(f: DemoFacts, getC: BridgeCoin): BridgeFormStep["get"] {
  const quotedAmount = f.quoted ? kfmt(f.outN) : "0";
  return {
    coin: getC, label: "Get " + getC.symbol + " on " + getC.chain + ". Change", amount: f.quoting ? "…" : quotedAmount, zero: !f.quoted,
    usd: "≈ " + usd(f.quoted ? f.outN * PX[f.getT] : 0), wallet: f.into ? "Blast wallet" : f.walletLine,
    walletAddress: f.into ? null : f.walletAt,
  };
}

function detailsRows(s: BridgeDemo, f: DemoFacts, minT: string): BridgeFormStep["details"] {
  if (!f.quoted) return null;
  const price = f.getT === "USDC" ? kfmt(1 / PX[f.payT]) + " " + f.payT : usd(PX[f.getT]);
  return {
    rate: "1 " + f.getT + " = " + price, open: s.details,
    minimum: minT, mayChange: s.mayChange, fee: usd(f.feeUsd), slippage: "Auto", refund: f.into ? "Refund on " + f.chainName : "USDC back on Sui",
  };
}

function formView(s: BridgeDemo, f: DemoFacts, press: () => void): Omit<BridgeFormStep, "announce"> {
  const busy = s.stage !== "";
  const sui = coin(s.sui, "sui", "Sui");
  const ext = coin(f.et, f.ck, f.chainName);
  const [payC, getC] = f.into ? [ext, sui] : [sui, ext];
  const minT = kfmt(f.outN * 0.99) + " " + f.getT;
  const err = formError(f);
  const live = !!f.wallet && !f.wrong;
  // Named, so `bare` is read off the very rows it collapses, as `formStep` reads it off its own.
  const route = f.quoted || f.quoting ? { name: "Fast", eta: "~" + f.eta + "s" } : null;
  const quoting = live && f.quoting;
  const lineText = busy ? "" : formLine(s, f, minT, err);
  const details = detailsRows(s, f, minT);
  return {
    step: "form",
    pay: payField(s, f, payC),
    get: getField(f, getC),
    flip: { label: f.into ? "Switch to Sui to " + f.chainName : "Switch to " + f.chainName + " to Sui", off: busy },
    coinsLocked: busy,
    route,
    bare: !s.typed && s.amount.trim() === "" && route === null && details === null && !quoting,
    quoting,
    // The fixture bridges in both directions; only the inbound one states a fee.
    fees: f.into,
    line: { text: lineText, err: !!(err || s.msg) },
    action: formAction(s, f, press),
    cancel: s.stage === "sign",
    details,
    recent: recentRows(s.job),
  };
}

/** A bridge the demo started, as `brStart` records it. */
function bridgeDemoJob(s: BridgeDemo, left: number, done: boolean): BridgeDemoJob {
  const f = demoFacts(s);
  const [fromCh, toCh] = f.into ? [f.chainName, "Sui"] : ["Sui", f.chainName];
  return {
    fromCh, toCh, logo: BRIDGE_LOGO[f.ck], sent: kfmt(f.amount) + " " + f.payT,
    got: kfmt(Math.max(0, (f.usdIn - f.feeUsd) / PX[f.getT])) + " " + f.getT, fee: usd(f.feeUsd), secs: Math.min(f.eta, 12), left, done,
  };
}

/** The main button's step: connect, switch, then ask the wallet. */
function pressBridgeDemo(s: BridgeDemo, set: (next: BridgeDemo) => void): void {
  const f = demoFacts(s);
  if (!f.wallet) set({ ...s, wallets: true });
  else if (f.wrong) set({ ...s, wallet: { ...f.wallet, net: f.ck } });
  else if (f.quoted && !f.over) set({ ...s, stage: "sign" });
}

/** The demo's controls, as the board's handlers change its state (no timers: a step stays put for the catalog). */
function bridgeDemoActions(s: BridgeDemo, set: (next: BridgeDemo) => void): BridgeViewActions {
  const f = demoFacts(s);
  const edit = (patch: Partial<BridgeDemo>) => { if (!s.stage) set({ ...s, ...patch }); };
  const picked = (key: string): Partial<BridgeDemo> => ({ ...(s.pick === "ext" ? { ext: key } : { sui: key === "USDC" ? "USDC" : "SUI" }), pick: null, query: "" });
  return {
    onBack: () => set({ ...s, pick: null, query: "", wallets: false, approving: null }),
    onChain: (key) => set({ ...s, chain: key, query: "" }),
    onQuery: (query) => set({ ...s, query }),
    onPick: (key) => edit(picked(key)),
    onWallet: (name) => set({ ...s, wallets: false, approving: null, wallet: { name, family: f.family, net: f.ck } }),
    onAmount: (text) => edit({ typed: true, amount: text.replace(/[^0-9.]/g, "") }),
    onMax: () => edit({ amount: cut(f.payMax, f.payT === "USDC" || f.payT === "USDT" ? 2 : 6) }),
    onPickPay: () => edit({ pick: f.into ? "ext" : "sui", query: "" }),
    onPickGet: () => edit({ pick: f.into ? "sui" : "ext", query: "" }),
    onFlip: () => edit({ dir: f.into ? "out" : "in", typed: s.typed || s.amount !== "", amount: "", repriced: false, msg: "" }),
    onCancel: () => set({ ...s, stage: "", msg: "You cancelled in " + (f.wallet?.name ?? "") + ". Nothing was sent." }),
    onDetails: () => set({ ...s, details: !s.details }),
    onRecent: (key) => { if (key === "job" && s.job) set({ ...s, show: true }); },
    onStatusButton: () => set(s.job?.done ? { ...s, job: null, show: false } : { ...s, show: false }),
  };
}

const noop = () => {};

/** The Bridge tab in the desktop wallet dialog, the phone flow sheet or bare (the drawer page), driven by the demo state. */
export function BridgeDemoExample({ frame, start, job }: Readonly<{
  frame: "desktop" | "phone" | "bare";
  start: Partial<Omit<BridgeDemo, "job">>;
  /** A bridge already sent with the start's amount: seconds left, or arrived. */
  job?: Readonly<{ left: number; done: boolean }>;
}>) {
  const [state, setState] = useState<BridgeDemo>(() => {
    const first = { ...BRIDGE_DEMO, ...start };
    return job ? { ...first, amount: "", job: bridgeDemoJob(first, job.left, job.done) } : first;
  });
  const body = <BridgeView on={bridgeDemoActions(state, setState)} view={bridgeDemoView(state, () => pressBridgeDemo(state, setState))} />;
  if (frame === "bare") return body;
  return frame === "desktop"
    ? <WalletDialog onOpenChange={noop} onTab={noop} open tab="bridge">{body}</WalletDialog>
    : <PhoneWalletFlowSheet onOpenChange={noop} open tab="bridge">{body}</PhoneWalletFlowSheet>;
}
