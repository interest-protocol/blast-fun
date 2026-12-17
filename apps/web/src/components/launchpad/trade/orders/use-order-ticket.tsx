"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

import type { CapMove, DcaTicket, LimitTicket, OrderTicket } from "#web/components/blast-ui/blocks/coin/OrderTicket.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { TradeBalance, TradePair, TradePanel } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { usdText } from "#web/components/social/coins/swap-model.ts";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { SELL_PRESETS } from "#web/components/social/trade/trade-ticket.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { compactFigure } from "#web/lib/market-format.ts";

import { useLaunchpadSigners } from "../../transaction/LaunchpadSignerProvider.tsx";
import { parseTradeAmount } from "../amount.ts";
import { useCoinTradeWallet } from "../CoinTradeSignerProvider.tsx";
import { tradePresetAmount } from "../trade-display.ts";
import {
  capText,
  dcaProblem,
  dcaRequest,
  keeperSui,
  legs,
  limitProblem,
  limitReceive,
  limitRequest,
  moveText,
  parseCap,
  spanText,
  type OrderMarket,
  type OrderSide,
} from "./order-math.ts";
import { sameCoin, SUI_TYPE } from "./aftermath-orders.ts";
import { orderFee } from "./order-fee.ts";
import { OrderSignError, OrderUncertainError, placeOrder, useRefreshOrders } from "./use-orders.ts";

export type OrderMode = "limit" | "dca";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BUY_TARGETS = [["0.9", "−10%"], ["0.75", "−25%"], ["0.5", "−50%"]] as const;
const SELL_TARGETS = [["1.5", "+50%"], ["2", "+100%"], ["5", "+400%"]] as const;
const EXPIRIES = [[String(DAY), "1 day"], [String(7 * DAY), "7 days"], [String(30 * DAY), "30 days"]] as const;
const TRADES = [["3", "3"], ["5", "5"], ["10", "10"], ["24", "24"]] as const;
const EVERY = [[String(HOUR), "1 hour"], [String(4 * HOUR), "4 hours"], [String(DAY), "1 day"], [String(7 * DAY), "1 week"]] as const;
const options = (list: readonly (readonly [string, string])[]) => list.map(([value, label]) => ({ value, label }));

type Phase = Readonly<{ kind: "idle" } | { kind: "signing" } | { kind: "failed"; message: string }>;

/** A target market cap: a preset share of the cap now, or a typed figure. */
type Target = Readonly<{ preset: string | null; typed: string }>;

function targetCap(target: Target, cap: number): number | null {
  if (target.typed.trim()) return parseCap(target.typed);
  return target.preset === null ? null : cap * Number(target.preset);
}

const atoms = (text: string, decimals: number) => {
  const parsed = parseTradeAmount(text, decimals);
  return parsed.ok ? parsed.atomic : 0n;
};

type Balances = Readonly<{ quote: bigint; meme: bigint }> | null;
type LimitState = Readonly<{ target: Target; stopOn: boolean; stop: string; expiry: string }>;

/** The form's state and what it adds up to: the two drafts, the spendable balance and the one reason it cannot go. */
function useOrderForm(mode: OrderMode, side: OrderSide, market: OrderMarket, balances: Balances) {
  const { pay } = legs(market, side);
  const [amount, setAmount] = useState("");
  const [limit, setLimit] = useState<LimitState>(() => ({ target: { preset: side === "buy" ? "0.75" : "2", typed: "" }, stopOn: false, stop: "", expiry: String(7 * DAY) }));
  const [dca, setDca] = useState<DcaState>({ trades: "5", every: String(HOUR), capOn: false, cap: "" });
  const balance = balances === null ? null : side === "buy" ? balances.quote : balances.meme;
  // The keeper's gas is SUI: checked here when the order also pays in SUI; otherwise the wallet's dry run says so.
  const paysSui = sameCoin(market.quoteType, SUI_TYPE);
  const sui = paysSui ? balances?.quote ?? null : null;
  const amountAtoms = atoms(amount, pay.decimals);
  const trades = Number(dca.trades);
  const limitDraft = {
    side,
    amount: amountAtoms,
    target: targetCap(limit.target, market.cap),
    stop: side === "sell" && limit.stopOn ? parseCap(limit.stop) : null,
    stopOn: side === "sell" && limit.stopOn,
    expiryMs: Number(limit.expiry),
  };
  const dcaDraft = { side, amount: amountAtoms, trades, everyMs: Number(dca.every), limit: dca.capOn ? parseCap(dca.cap) : null, limitOn: dca.capOn };
  const problem = mode === "limit" ? limitProblem(market, limitDraft, balance, sui) : dcaProblem(market, dcaDraft, balance, sui);
  return { amount, setAmount, limit, setLimit, dca, setDca, balance, spendable: spendableOf(side, balance, paysSui ? keeperSui(mode === "dca" ? trades : 1) : null), limitDraft, dcaDraft, problem };
}

/** A buy in SUI keeps back the keeper's gas and about 0.03 SUI for the network fee, so Max still places. */
function spendableOf(side: OrderSide, balance: bigint | null, keeper: bigint | null): bigint | null {
  if (balance === null || side === "sell" || keeper === null) return balance;
  const reserve = keeper + 30_000_000n;
  return balance > reserve ? balance - reserve : 0n;
}

/** One press: the wallet signs (and, the first time, signs Aftermath's terms), then the order shows under Your orders. */
function useSubmitOrder(mode: OrderMode, side: OrderSide, market: OrderMarket, form: ReturnType<typeof useOrderForm>) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const signers = useLaunchpadSigners();
  const toast = useToast();
  const refreshOrders = useRefreshOrders();
  const submit = async () => {
    const signer = signers.current() ?? await signers.connect(signers.kinds[0]!).catch(() => null);
    if (!signer) {
      setPhase({ kind: "failed", message: "Your wallet is not ready. Try again." });
      return;
    }
    setPhase({ kind: "signing" });
    const fee = orderFee();
    try {
      const placed = mode === "limit"
        ? await placeOrder(signer, { kind: "limit", request: limitRequest(market, form.limitDraft, signer.address, fee) })
        : await placeOrder(signer, { kind: "dca", request: dcaRequest(market, form.dcaDraft, signer.address, fee) });
      if (!placed.ok) {
        setPhase({ kind: "failed", message: "The order transaction failed on chain. Only the network fee was spent." });
        return;
      }
      setPhase({ kind: "idle" });
      form.setAmount("");
      void refreshOrders(signer.address);
      // Aftermath lists a new order a few seconds after it lands; read once more then.
      setTimeout(() => void refreshOrders(signer.address), 6_000);
      toast(placedTitle(mode, side), { sub: "It shows under Your orders.", transaction: { digest: placed.digest, side, status: "confirmed" } });
    } catch (error) {
      setPhase({ kind: "failed", message: orderFailure(error) });
      if (error instanceof OrderUncertainError) void refreshOrders(signer.address);
    }
  };
  return { phase, submit };
}

const placedTitle = (mode: OrderMode, side: OrderSide) => (mode === "limit" ? `Limit ${side} placed` : side === "buy" ? "DCA started" : "DCA out started");
const actionVerb = (mode: OrderMode, side: OrderSide) => (mode === "limit" ? `Place limit ${side}` : side === "buy" ? "Start DCA" : "Start DCA out");
const amountLabel = (mode: OrderMode, side: OrderSide) => (mode === "dca" ? (side === "buy" ? "Total to spend" : "Total to sell") : side === "buy" ? "You pay" : "You sell");

const capMove = (cap: number, target: number | null): CapMove =>
  target === null || !(target > 0) ? null : { text: moveText(cap, target), direction: target < cap ? "down" : "up" };

/**
 * The Limit and DCA tickets under Buy and Sell (owner decision 2026-12-17): the props for the
 * `OrderTicket` block. Triggers read in market cap, like the rest of the coin page. One press signs
 * (the first order also signs Aftermath's terms once, free); the wallet pays the network fee and the
 * order's keeper gas.
 */
export function useOrderTicket({ id, mode, side, market, balances, payUnit, receiveUnit }: Readonly<{
  id: string;
  mode: OrderMode;
  side: OrderSide;
  market: OrderMarket;
  /** The wallet's quote coin (`quote`) and coin (`meme`) balances, null while read. */
  balances: Balances;
  payUnit: ReactNode;
  receiveUnit: ReactNode;
}>): ComponentProps<typeof OrderTicket> {
  const { pay, get } = legs(market, side);
  const form = useOrderForm(mode, side, market, balances);
  const { phase, submit } = useSubmitOrder(mode, side, market, form);
  const wallet = useCoinTradeWallet();
  const gate = useSignInGate();
  const fee = orderFee();
  const signing = phase.kind === "signing";
  const signedIn = wallet?.signedIn ?? gate.signedIn;
  const pending = wallet?.pending ?? gate.sessionPending;
  const limit = mode === "limit" ? limitTicket(side, market, form.limit, form.setLimit) : null;
  return {
    id,
    amount: <OrderAmount id={id} label={amountLabel(mode, side)} form={form} decimals={pay.decimals} symbol={pay.symbol} unit={payUnit} locked={signing}
      usdEach={market.quoteUsd === null ? null : side === "buy" ? market.quoteUsd : market.quotePerToken * market.quoteUsd} />,
    receive: limit && <OrderReceive target={targetCap(form.limit.target, market.cap)} receive={limitReceive(market, form.limitDraft)} decimals={get.decimals} unit={receiveUnit} />,
    limit,
    dca: mode === "dca" ? dcaTicket(side, market, form.dca, form.setDca) : null,
    sentence: mode === "limit"
      ? limitSentence(side, form.limitDraft, form.amount, pay.symbol, get.symbol)
      : dcaSentence(form.dcaDraft, form.amount, pay.symbol),
    failure: phase.kind === "failed" ? phase.message : null,
    action: {
      verb: actionVerb(mode, side),
      signIn: !signedIn && !pending ? { href: gate.signInHref, onClick: gate.openSignIn } : null,
      pending,
      signing,
      problem: form.amount.trim() === "" ? null : form.problem,
      ready: form.problem === null,
      onPress: () => void submit(),
    },
    note: `Fills on its own, even with Blast closed.${fee ? ` Blast’s ${fee.feeBps / 100}% fee applies to each fill.` : ""}`,
  };
}

function OrderAmount({ id, label, form, decimals, symbol, unit, locked, usdEach }: Readonly<{
  id: string; label: string; form: ReturnType<typeof useOrderForm>; decimals: number; symbol: string; unit: ReactNode; locked: boolean;
  /** Dollars per paid coin, for the dollar line; null leaves the line blank. */
  usdEach: number | null;
}>) {
  const { amount, setAmount, balance, spendable } = form;
  return <TradePair>
    <TradePanel kind="pay" label={label} labelFor={`${id}-order-amount`} value={amount}
      balance={balance === null ? null : <TradeBalance figure={compactFigure(String(balance), decimals) ?? "0"} unit={symbol} />}
      amount={<TextField id={`${id}-order-amount`} value={amount} placeholder="0" inputMode="decimal" autoComplete="off"
        disabled={locked} {...decimalFieldProps(setAmount)} />}
      coin={unit}
      usd={dollarLine(amount, usdEach)}
      presets={<Presets surface="toolbar" aria-label="Amount presets" options={SELL_PRESETS.map(([value, label]) => ({ value, label }))} disabled={!spendable || locked}
        onPick={(preset) => spendable !== null && setAmount(tradePresetAmount(preset, spendable, decimals))} />} />
  </TradePair>;
}

/** "≈ $12.00" for a typed amount, as the market ticket shows it; nothing for no amount or no price. */
function dollarLine(typed: string, each: number | null): string | null {
  const value = Number(typed.replaceAll(",", ""));
  if (each === null || !(value > 0)) return null;
  const dollars = value * each;
  return dollars < 0.01 ? "< $0.01" : `≈ ${usdText(dollars.toFixed(2))}`;
}

function OrderReceive({ target, receive, decimals, unit }: Readonly<{ target: number | null; receive: bigint | null; decimals: number; unit: ReactNode }>) {
  return <TradePanel kind="receive" label={`You get at ${target === null ? "your target" : capText(target)}`} balance={null}
    value={receive === null ? "0" : `≈ ${compactFigure(String(receive), decimals)}`} muted={receive === null} coin={unit} />;
}

function limitTicket(side: OrderSide, market: OrderMarket, state: LimitState, setState: (update: (state: LimitState) => LimitState) => void): LimitTicket {
  const target = targetCap(state.target, market.cap);
  return {
    label: side === "buy" ? "Buy when MC falls to" : "Sell when MC rises to",
    now: capText(market.cap),
    target: {
      value: state.target.typed || (target === null ? "" : Math.round(target).toLocaleString("en-US")),
      onChange: (typed) => setState((current) => ({ ...current, target: { preset: null, typed } })),
      move: capMove(market.cap, target),
    },
    presets: options(side === "buy" ? BUY_TARGETS : SELL_TARGETS),
    preset: state.target.typed ? undefined : state.target.preset ?? undefined,
    onPreset: (preset) => setState((current) => ({ ...current, target: { preset, typed: "" } })),
    stop: side === "sell" ? {
      on: state.stopOn,
      onToggle: (stopOn) => setState((current) => ({ ...current, stopOn, stop: current.stop || String(Math.round(market.cap * 0.7)) })),
      value: state.stop,
      onChange: (stop) => setState((current) => ({ ...current, stop })),
      move: capMove(market.cap, parseCap(state.stop)),
    } : null,
    expiries: options(EXPIRIES),
    expiry: state.expiry,
    onExpiry: (expiry) => setState((current) => ({ ...current, expiry })),
  };
}

function dcaTicket(side: OrderSide, market: OrderMarket, state: DcaState, setState: (update: (state: DcaState) => DcaState) => void): DcaTicket {
  return {
    countLabel: side === "buy" ? "Buys" : "Sells",
    counts: options(TRADES),
    count: state.trades,
    onCount: (trades) => setState((current) => ({ ...current, trades })),
    intervals: EVERY.map(([value, label]) => ({ value, label })),
    interval: state.every,
    onInterval: (every) => setState((current) => ({ ...current, every })),
    limitLabel: side === "buy" ? "Skip buys above an MC" : "Skip sells below an MC",
    limit: {
      on: state.capOn,
      onToggle: (capOn) => setState((current) => ({ ...current, capOn, cap: current.cap || String(Math.round(market.cap * (side === "buy" ? 2 : 0.5))) })),
      value: state.cap,
      onChange: (cap) => setState((current) => ({ ...current, cap })),
      move: capMove(market.cap, parseCap(state.cap)),
    },
  };
}

type DcaState = Readonly<{ trades: string; every: string; capOn: boolean; cap: string }>;

function limitSentence(side: OrderSide, draft: Readonly<{ target: number | null; stop: number | null; expiryMs: number }>, amount: string, paySymbol: string, getSymbol: string): string {
  if (!amount.trim() || draft.target === null) return side === "buy" ? "Set an amount and a market cap to buy at." : "Set an amount and a market cap to sell at.";
  const days = spanText(draft.expiryMs);
  const stop = draft.stop === null ? "" : `, or at ${capText(draft.stop)} if it falls`;
  return side === "buy"
    ? `Spends ${amount} ${paySymbol} if MC falls to ${capText(draft.target)} at today’s ${paySymbol} price, within ${days}. Holds 0.05 SUI for gas.`
    : `Sells ${amount} ${paySymbol} for ${getSymbol} if MC rises to ${capText(draft.target)}${stop} at today’s ${getSymbol} price, within ${days}. Holds 0.05 SUI for gas.`;
}

function dcaSentence(draft: Readonly<{ side: OrderSide; trades: number; everyMs: number }>, amount: string, paySymbol: string): string {
  const total = Number(amount.replaceAll(",", ""));
  if (!amount.trim() || !(total > 0)) return draft.side === "buy" ? "Set a total to spread over the buys." : "Set a total to spread over the sells.";
  const each = total / draft.trades;
  const per = each >= 1 ? each.toLocaleString("en-US", { maximumFractionDigits: 2 }) : each.toPrecision(3);
  const last = spanText(draft.everyMs * (draft.trades - 1));
  const gas = Number(keeperSui(draft.trades)) / 1e9;
  return `${per} ${paySymbol} every ${spanText(draft.everyMs)}, ${draft.trades} times. First ${draft.side} now, last in about ${last}. Plus ${gas} SUI for the keeper’s gas.`;
}

function orderFailure(error: unknown): string {
  if (error instanceof OrderUncertainError || error instanceof OrderSignError) return error.message;
  const text = error instanceof Error ? error.message : "";
  if (/reject|denied|cancel/i.test(text)) return "You declined in your wallet. Nothing was sent.";
  return "The order could not be placed. Nothing was sent. Try again.";
}

