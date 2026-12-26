"use client";

import { useState } from "react";

import { sampleWallet } from "../../../example-coins.ts";
import { BridgeDemoExample } from "../bridge/example-bridge.tsx";
import { SellAllExample } from "../portfolio/example-sell-all.tsx";
import { SellAllFor } from "../portfolio/SellAll.tsx";
import type { PortfolioWalletProps } from "../portfolio/PortfolioWallet.tsx";
import { SellAllSheet } from "../portfolio/SellAllSheet.tsx";
import { PhoneWalletFlowSheet } from "./PhoneWalletFlowSheet.tsx";
import { PhoneWalletSheet } from "./PhoneWalletSheet.tsx";
import type { WalletTab } from "./wallet-icons.tsx";
import type { WalletPage } from "./wallet-tab.ts";
import { WalletDeposit } from "./WalletDeposit.tsx";
import { WalletDialog } from "./WalletDialog.tsx";
import type { HeldCoinMark, HeldCoinRow } from "./HeldCoinList.tsx";
import { WalletWithdraw, type WalletWithdrawView, type WithdrawFrom } from "./WalletWithdraw.tsx";

const ADDRESS = sampleWallet(0x7a3f);
const FRIEND = sampleWallet(0x5c3e);

/**
 * The boards' stand-in QR (Main.dc.html `wsQr`), ported line for line so the catalog draws the same modules:
 * three finders, the timing lines, a clear middle for the coin mark and a hash of the address elsewhere.
 * The app draws the address's real QR (`qrMatrix`).
 */
const QR_SIZE = 29;

/** -1 outside the finder at (ox, oy); else 1 for its dark rings, 0 for its light ring. */
function finder(x: number, y: number, ox: number, oy: number): number {
  const dx = x - ox;
  const dy = y - oy;
  if (dx < 0 || dy < 0 || dx > 6 || dy > 6) return -1;
  const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
  return ring === 3 || ring <= 1 ? 1 : 0;
}

/** Whether (x, y) is kept light: a finder's gap or the coin mark's middle. */
function clear(x: number, y: number): boolean {
  const edge = QR_SIZE - 8;
  const gap = (x <= 7 && y <= 7) || (x >= edge && y <= 7) || (x <= 7 && y >= edge);
  return gap || (x >= 11 && x <= 17 && y >= 11 && y <= 17);
}

function boardQr(address: string): string {
  let d = "";
  let hash = 2166136261;
  for (let y = 0; y < QR_SIZE; y++) {
    for (let x = 0; x < QR_SIZE; x++) {
      const f = Math.max(finder(x, y, 0, 0), finder(x, y, QR_SIZE - 7, 0), finder(x, y, 0, QR_SIZE - 7));
      let on = f === 1;
      if (f < 0 && !clear(x, y)) {
        if (x === 6 || y === 6) on = (x + y) % 2 === 0;
        else {
          hash = Math.imul(hash ^ (address.charCodeAt((x * QR_SIZE + y) % address.length) + x * 7 + y * 13), 16777619) >>> 0;
          on = ((hash >>> 11) & 1) === 1;
        }
      }
      if (on) d += `M${x} ${y}h1v1h-1z`;
    }
  }
  return d;
}

const QR = { d: boardQr(ADDRESS), size: QR_SIZE };

const tile = (symbol: string, tone: HeldCoinMark["tone"]): HeldCoinMark => ({ symbol, pay: null, src: null, toneKey: symbol, tone });
const pay = (symbol: "SUI" | "USDC"): HeldCoinMark => ({ symbol, pay: symbol, src: null, toneKey: symbol });

/** The desktop board's held coins in the order `heldCoins` sends them: cash, then by value. */
const ROWS: readonly HeldCoinRow[] = [
  [pay("SUI"), "Sui", "$448.32", "140.1"],
  [pay("USDC"), "USD Coin", "$1,930.12", "1,930.12"],
  [tile("AUG", "warn"), "August", "$4,298.42", "29.04M"],
  [tile("STONE", "cyan"), "Stone Cut", "$2,677.68", "55.55M"],
  [tile("VELA", "cyan"), "Vela", "$982.01", "10.45M"],
  [tile("SNOW", "violet"), "Snowball", "$945.92", "18.16M"],
  [tile("SUN", "warn"), "Sun", "$572.19", "4.73M"],
  [tile("DRIFT", "neutral"), "Drift", "$412.98", "14.24M"],
  [tile("CLOUD", "warn"), "Cloudline", "$378.13", "15.19M"],
].map(([mark, name, usd, amount]) => {
  const m = mark as HeldCoinMark;
  return { key: m.symbol, mark: m, name: name as string, usd: usd as string, amount: `${amount as string} ${m.symbol}`, aria: `${m.symbol}, ${amount as string}, worth ${usd as string}. Withdraw` };
});

const noop = () => {};

export type WithdrawDemo = "list" | "none" | "empty" | "loading" | "form" | "ready" | "name" | "over" | "address" | "lookup" | "checking" | "retry" | "counting" | "sending" | "failed" | "done";

type FormView = Extract<WalletWithdrawView, { step: "form" }>;
type FormDemo = Exclude<WithdrawDemo, "list" | "none" | "empty" | "loading" | "done">;

const SEND_LINE = { text: "Send 2 SUI ($6.40) to", address: FRIEND, err: false };
const NO_LINE = { text: "", address: null, err: false };
const FORM_LINE: Readonly<Record<FormDemo, FormView["line"]>> = {
  form: NO_LINE,
  address: NO_LINE,
  lookup: NO_LINE,
  over: NO_LINE,
  counting: SEND_LINE,
  sending: SEND_LINE,
  checking: SEND_LINE,
  retry: SEND_LINE,
  failed: { text: "Your wallet said no. Nothing was sent.", address: null, err: true },
  ready: SEND_LINE,
  name: { ...SEND_LINE, text: "Send 2 SUI ($6.40) to pal.sui" },
};
/** What stands in the button's way in each state; the others are ready to send. */
const FORM_ACTION: Readonly<Partial<Record<FormDemo, Partial<FormView["action"]>>>> = {
  form: { block: { reason: "Enter an amount", goTo: noop } },
  over: { block: { reason: "Not enough SUI", tone: "wrong", goTo: noop } },
  address: { block: { reason: "Use a 0x address or name.sui", tone: "wrong", goTo: noop } },
  lookup: { waiting: "Looking up pal.sui" },
  checking: { waiting: "Checking your settings" },
  retry: { block: { reason: "Settings couldn’t load. Try again", fix: noop } },
  counting: { working: "Sending in 3" },
  sending: { working: "Sending…" },
};
const FORM_TO: Readonly<Partial<Record<FormDemo, string>>> = { form: "", address: "0x12", lookup: "pal.sui", name: "pal.sui" };

function formView(demo: FormDemo): WalletWithdrawView {
  const empty = demo === "form";
  const over = demo === "over";
  const counting = demo === "counting";
  return {
    step: "form",
    mark: pay("SUI"),
    available: "Available 140.1\u00a0SUI",
    amount: empty ? "" : over ? "200" : "2",
    onAmount: noop,
    amountBad: over,
    usd: empty ? "≈ $0.00" : over ? "≈ $640.00" : "≈ $6.40",
    preset: null,
    onPreset: noop,
    to: FORM_TO[demo] ?? FRIEND,
    onTo: noop,
    toBad: demo === "address",
    fee: "sponsored",
    line: FORM_LINE[demo],
    action: { verb: "Withdraw 2 SUI", onPress: noop, ...FORM_ACTION[demo] },
    counting,
    onUndo: noop,
    onChange: noop,
    announce: counting ? "Sending 2 SUI in 3 seconds. Undo to cancel." : "",
  };
}

/** One Withdraw state with the boards' demo coins (SUI at $3.20). */
function withdrawView(demo: WithdrawDemo): WalletWithdrawView {
  if (demo === "done") {
    return { step: "done", sub: "2 SUI to pal.sui", amount: "2 SUI · $6.40", to: "pal.sui", fee: "sponsored", digest: "9xQ1111111111111111111111111111111111111111", onDone: noop, announce: "Sent 2 SUI." };
  }
  if (demo !== "list" && demo !== "none" && demo !== "empty" && demo !== "loading") return formView(demo);
  return {
    step: "list",
    query: demo === "none" ? "zz" : "",
    onQuery: noop,
    rows: demo === "loading" ? null : demo === "none" || demo === "empty" ? [] : ROWS,
    onPick: noop,
    note: demo === "none" ? "No coin matches. Try the ticker." : demo === "empty" ? "No coins yet" : null,
  };
}

/** The sample wallet's panel for a tab: the dialog's, the phone flow's and the desktop drawer page's, which alone names the wallet it sends `from`. */
export function WalletPanelExample({ tab, withdraw, from, onBridge }: Readonly<{ tab: WalletTab; withdraw: WithdrawDemo; from?: WithdrawFrom; onBridge: () => void }>) {
  const [query, setQuery] = useState("");
  if (tab === "deposit") return <WalletDeposit address={ADDRESS} onBridge={onBridge} qr={QR} />;
  if (tab === "withdraw") {
    const view = withdrawView(withdraw);
    if (view.step !== "list" || withdraw !== "list") return <WalletWithdraw from={from} onDeposit={withdraw === "empty" ? noop : undefined} view={view} />;
    const term = query.trim().toLowerCase();
    const rows = ROWS.filter((row) => `${row.name} ${row.mark.symbol}`.toLowerCase().includes(term));
    return <WalletWithdraw view={{
      ...view, query, rows, onQuery: setQuery, note: rows.length ? null : "No coin matches. Try the ticker.",
    }} />;
  }
  return <BridgeDemoExample frame="bare" start={{}} />;
}

/** The desktop wallet dialog over an empty page, on `tab`. */
export function WalletDialogExample({ tab: first, withdraw = "list" }: Readonly<{ tab: WalletTab; withdraw?: WithdrawDemo }>) {
  const [tab, setTab] = useState(first);
  return (
    <WalletDialog onOpenChange={noop} onTab={setTab} open tab={tab}>
      <WalletPanelExample onBridge={() => setTab("bridge")} tab={tab} withdraw={withdraw} />
    </WalletDialog>
  );
}

/** The phone board's wallet money (Mobile.dc.html `wlBals`). */
const PHONE_WALLET: PortfolioWalletProps = {
  total: "$14,251.38",
  today: { text: "+$96", dir: "up" },
  balances: [
    { key: "sui", symbol: "SUI", pay: "SUI", amount: "140.10", usd: "$507.16" },
    { key: "usdc", symbol: "USDC", pay: "USDC", amount: "1,930.12", usd: "$1,930.12" },
    { key: "0xaug::august::AUGUST", symbol: "AUG", amount: "1,204,000.00", usd: "$4,298.00" },
  ],
};

/**
 * A real trader's wallet (Jose's, 2026-12-11): more coins than the sheet can show, tickers and
 * balances far longer than the board's two, one coin with a move and one with no price at all.
 * This is the case the sheet has to survive — it must open at the top, scroll its list, and keep
 * every row the same height.
 */
const PHONE_WALLET_FULL: PortfolioWalletProps = {
  total: null,
  today: null,
  activeWallet: { label: "Main", address: sampleWallet(0x0169) },
  balances: [
    { key: "sui", symbol: "SUI", pay: "SUI", amount: "0.61", usd: "$0.35" },
    { key: "usdc", symbol: "USDC", pay: "USDC", amount: "3.37", usd: "$3.37" },
    { key: "0xjoey::joey::JOEY", symbol: "JOEY", amount: "6,030,597.85", usd: "$153.82" },
    { key: "0xnogas::nogas::NOGAS", symbol: "NOGAS", amount: "187,706.07", usd: "$10.78" },
    { key: "0xblasty::blasty::BLASTY", symbol: "BLASTY", amount: "217,669.54", usd: "$1.74", gain: { pct: "−28.5%", dir: "down" } },
    { key: "0xoooo::oooo::OOOO", symbol: "oooo", amount: "96,308.83", usd: "$0.57", gain: { pct: "−9.6%", dir: "down" } },
    { key: "0xsmack::smack::SMACKCITY", symbol: "SMACKCITY", amount: "41,002.10", usd: "$0.23", gain: { pct: "−10.2%", dir: "down" } },
    { key: "0xnpc::npc::NPCSUI", symbol: "NPCsui", amount: "100,000.00", usd: "$0.07" },
    { key: "0xghost::ghost::GHOST", symbol: "GHOST", amount: "12,004,991.00", usd: null },
    { key: "0xwire::wire::WIRE", symbol: "WIRE", amount: "8,221.40", usd: "$0.06", gain: { pct: "+142.0%", dir: "up" } },
  ],
};

/** The phone wallet sheet with a full wallet: the list scrolls, the sheet does not. */
export function PhoneWalletFullExample() {
  return <PhoneWalletSheet onAction={noop} onSwap={noop} onOpenChange={noop} open wallet={PHONE_WALLET_FULL} />;
}

/** A wallet with one coin: the sheet hugs it instead of leaving dead space under the actions. */
export function PhoneWalletSmallExample() {
  return <PhoneWalletSheet onAction={noop} onSwap={noop} onOpenChange={noop} open wallet={{ total: "$0.35", today: null, balances: [{ key: "sui", symbol: "SUI", pay: "SUI", amount: "0.61", usd: "$0.35" }] }} />;
}

/** The phone wallet sheet; an action opens its flow sheet, Back returns. */
export function PhoneWalletExample({ flow }: Readonly<{ flow?: WalletPage }>) {
  const [page, setPage] = useState<WalletPage | null>(flow ?? null);
  const tab = page === "sell-all" ? null : page;
  const back = () => setPage(null);
  return (
    <>
      <PhoneWalletSheet onAction={setPage} onSwap={noop} onOpenChange={noop} open={page === null} wallet={{ ...PHONE_WALLET, sellAll: { value: <SellAllFor value="~$10,266" /> } }} />
      <PhoneWalletFlowSheet done={tab === "deposit"} onOpenChange={(open) => { if (!open) back(); }} open={tab !== null} tab={tab ?? "deposit"}>
        {tab === null ? null : <WalletPanelExample onBridge={() => setPage("bridge")} tab={tab} withdraw="list" />}
      </PhoneWalletFlowSheet>
      <SellAllSheet onBack={back} open={page === "sell-all"}><SellAllExample onBack={back} phone /></SellAllSheet>
    </>
  );
}

/** The phone flow sheet on `tab`, with a Withdraw state. */
export function PhoneWalletFlowExample({ tab, withdraw = "list" }: Readonly<{ tab: WalletTab; withdraw?: WithdrawDemo }>) {
  return (
    <PhoneWalletFlowSheet done={tab === "deposit"} onOpenChange={noop} open tab={tab}>
      <WalletPanelExample onBridge={noop} tab={tab} withdraw={withdraw} />
    </PhoneWalletFlowSheet>
  );
}
