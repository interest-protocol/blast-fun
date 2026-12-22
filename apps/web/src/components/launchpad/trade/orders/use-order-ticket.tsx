"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

import type { CapMove, DcaTicket, LimitTicket, OrderTicket, OrderTicketAction } from "#web/components/blast-ui/blocks/coin/OrderTicket.tsx";
import { useToast, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { TradeBalance, TradePair, TradePanel } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { usdText } from "#web/components/social/coins/swap-model.ts";
import { useSignInGate, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { SELL_PRESETS } from "#web/components/social/trade/trade-ticket.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { useLaunchpadSigners } from "../../transaction/LaunchpadSignerProvider.tsx";
import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { parseTradeAmount } from "../amount.ts";
import { useCoinTradeWallet } from "../CoinTradeSignerProvider.tsx";
import { pickedTradePreset, tradePresetAmount } from "../trade-display.ts";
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
  orderPayChoice,
  orderSpendable,
  parseCap,
  placedSub,
  spanText,
  swapGasProblem,
  swapOrderProblem,
  swappedOrderAmount,
  swapPayProblem,
  type DcaDraft,
  type LimitDraft,
  type OrderMarket,
  type OrderSide,
} from "./order-math.ts";
import { normalizeStructTag } from "@mysten/sui/utils";
import { PaymentCoinSelector } from "#web/components/social/commit/PaymentCoinSelector.tsx";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useWalletCoinBalance, walletCoinBalanceReader } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useWalletCoins } from "#web/components/social/coins/use-wallet.ts";
import { defaultPayCoin } from "#web/components/social/coins/pay-route.ts";
import { useSettledPayDefault } from "#web/components/social/coins/use-settled-pay-default.ts";
import { sameCoin, SUI_TYPE } from "./aftermath-orders.ts";
import { swapIntoQuote } from "./pay-swap.ts";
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

/** `price`: dollars per coin from the wallet read, for the swap's estimate only. */
type PayCoin = Readonly<{ type: string; symbol: string; decimals: number; iconUrl?: string | null; price?: number | null }>;

/** The shared payment picker names coins as the wallet sheet does. */
function payView(coin: PayCoin): WalletCoinView {
  return { key: coin.type, coinType: coin.type, symbol: coin.symbol, name: coin.symbol, decimals: coin.decimals, atoms: 0n, amount: 0, price: null, value: null, iconUrl: coin.iconUrl ?? null, round: true, presale: null };
}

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

function useDcaSettings() {
  const owner = useActiveWallet().wallet?.address ?? undefined;
  const [settings, setDca] = useState<DcaState>({ trades: "5", every: String(HOUR), capOn: false, cap: "" });
  const dca = settings.owner === owner ? settings : { ...settings, recipient: undefined, owner };
  return { dca, setDca, customRecipient: dca.recipient?.trim().toLowerCase() };
}

/** The form's state and what it adds up to: the two drafts, the spendable balance and the one reason it cannot go. */
function useOrderForm(mode: OrderMode, side: OrderSide, market: OrderMarket, balances: Balances, payWith: PayCoin, payBalance: bigint | null, typed: readonly [string, (amount: string) => void]) {
  // Paying with another coin: the amount is in that coin, and it becomes the quote coin before the order exists.
  const swapping = !sameCoin(payWith.type, legs(market, side).pay.type);
  const pay = payWith;
  const [amount, setAmount] = typed;
  const [limit, setLimit] = useState<LimitState>(() => ({ target: { preset: side === "buy" ? "0.75" : "2", typed: "" }, stopOn: false, stop: "", expiry: String(7 * DAY) }));
  const { dca, setDca, customRecipient } = useDcaSettings();
  // A buy reads its coin's balance from the wallet (the coin list a sheet hands in can miss a held coin); the page's figure covers the wait.
  const balance = swapping ? payBalance : side === "buy" ? payBalance ?? sideBalance(side, balances) : sideBalance(side, balances);
  // The keeper's gas is SUI: checked here when the order also pays in SUI; otherwise the wallet's dry run says so.
  const paysSui = sameCoin(market.quoteType, SUI_TYPE);
  const sui = paysSui && !swapping ? balances?.quote ?? null : null;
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
  const dcaDraft = { side, customRecipient, amount: amountAtoms, trades, everyMs: Number(dca.every), limit: dca.capOn ? parseCap(dca.cap) : null, limitOn: dca.capOn };
  const keeper = keeperSui(mode === "dca" ? trades : 1);
  const reservesGas = swapping ? sameCoin(pay.type, SUI_TYPE) : paysSui;
  const reserve = reservesGas ? keeper : null;
  const spendable = orderSpendable(side, balance, reserve);
  const problem = formProblem(mode, market, { limitDraft, dcaDraft }, { balance, spendable, sui, swapping, pay, keeper, feeBps: orderFee()?.feeBps ?? 0 });
  return { amount, setAmount, limit, setLimit, dca, setDca, balance, spendable, reserve, keeper, limitDraft, dcaDraft, problem, swapping, pay };
}

const sideBalance = (side: OrderSide, balances: Balances) => (balances === null ? null : side === "buy" ? balances.quote : balances.meme);

/**
 * The one reason the form cannot go. While swapping, the quote amount is only known once the swap
 * lands: the order's own checks run without the dollar minimum, then the paid coin's balance, then
 * what the order would get from the swap at the least (`swapOrderProblem`, the minimum included).
 */
function formProblem(mode: OrderMode, market: OrderMarket, drafts: Readonly<{ limitDraft: LimitDraft; dcaDraft: DcaDraft }>, funds: Readonly<{ balance: bigint | null; spendable: bigint | null; sui: bigint | null; swapping: boolean; pay: PayCoin; keeper: bigint; feeBps: number }>): string | null {
  const { balance, sui, swapping } = funds;
  const checked = swapping ? { ...market, quoteUsd: null } : market;
  const orderBalance = swapping ? null : balance;
  const shape = mode === "limit" ? limitProblem(checked, drafts.limitDraft, orderBalance, sui) : dcaProblem(checked, drafts.dcaDraft, orderBalance, sui);
  if (shape || !swapping) return shape;
  // The swap is sized against the paid coin's own balance: until it is read, nothing goes.
  if (balance === null) return `Reading your ${funds.pay.symbol} balance…`;
  // A typed SUI amount keeps the gas back too, not only Max and the percentages.
  return swapPayProblem(drafts.limitDraft.amount, balance, funds.spendable, funds.pay)
    ?? swapOrderProblem(mode, market, { amount: drafts.limitDraft.amount, pay: funds.pay, keeper: funds.keeper, feeBps: funds.feeBps });
}

/** One press: the wallet signs (and, the first time, signs Aftermath's terms), then the order shows under Your orders. */
function useSubmitOrder(mode: OrderMode, side: OrderSide, market: OrderMarket, form: ReturnType<typeof useOrderForm>, onSwapped: () => void) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const freshBalance = useFreshPayBalance();
  const signers = useLaunchpadSigners();
  const toast = useToast();
  const refreshOrders = useRefreshOrders();
  const submit = async () => {
    if (phase.kind === "signing" || form.problem) return;
    setPhase({ kind: "signing" });
    const signer = signers.current() ?? await signers.connect(signers.kinds[0]!).catch(() => null);
    if (!signer) {
      setPhase({ kind: "failed", message: "Your wallet is not ready. Try again." });
      return;
    }
    if (mode === "dca" && form.dcaDraft.customRecipient && form.dca.owner !== signer.address) {
      setPhase({ kind: "failed", message: "Wallet changed. Check the recipient and try again." });
      return;
    }
    await submitOrder({ mode, side, market, form, onSwapped, signer, setPhase, freshBalance, toast, refreshOrders });
  };
  return { phase, submit };
}

type SubmitOrder = Readonly<{
  mode: OrderMode;
  side: OrderSide;
  market: OrderMarket;
  form: ReturnType<typeof useOrderForm>;
  onSwapped: () => void;
  signer: LaunchpadSigner;
  setPhase: (phase: Phase) => void;
  freshBalance: ReturnType<typeof useFreshPayBalance>;
  toast: ShowToast;
  refreshOrders: ReturnType<typeof useRefreshOrders>;
}>;

/**
 * The press once the wallet is ready: the swap when paying with another coin, then the order. A plain
 * function, outside the hook, so the React Compiler never compiles its try/catch.
 */
async function submitOrder({ mode, side, market, form, onSwapped, signer, setPhase, freshBalance, toast, refreshOrders }: SubmitOrder) {
  const fee = orderFee();
  let swapped: bigint | null = null;
  const paidAtoms = atoms(form.amount, form.pay.decimals);
  // After a swap, a failed order leaves the quote coin in the wallet: say so where the toast stays until
  // dismissed. The ticket then pays with the quote coin and its amount is cleared, never read in that coin.
  const leftOver = () => {
    if (swapped === null) return;
    const held = `${compactFigure(String(swapped), market.quoteDecimals) ?? "0"}\u00a0${market.quoteSymbol}`;
    toast("Second transaction failed: order not placed", { sub: `You now have ${held} in your wallet.`, tone: "error" });
    onSwapped();
    form.setAmount("");
  };
  try {
    if (form.swapping) {
      // The balance on screen may be old: the swap is checked against the wallet as it is now.
      const balance = await freshBalance(signer.address, form.pay.type);
      const short = swapPayProblem(paidAtoms, balance, orderSpendable(side, balance, form.reserve), form.pay)
        ?? swapOrderProblem(mode, market, { amount: paidAtoms, pay: form.pay, keeper: form.keeper, feeBps: fee?.feeBps ?? 0 });
      if (short) {
        setPhase({ kind: "failed", message: `${short} Nothing was sent.` });
        return;
      }
      swapped = (await swapIntoQuote(signer, { payType: form.pay.type, payAmount: paidAtoms, quoteType: market.quoteType, fee })).received;
    }
    // Proceeds in SUI also pay the keeper's gas and the network fee: the order allocates the rest.
    const amount = swapped === null ? form.limitDraft.amount : swappedOrderAmount(market, swapped, form.keeper);
    if (amount <= 0n) {
      setPhase({ kind: "failed", message: swapGasProblem(market, swapped, form.keeper) ?? "The swap brought too little to place the order." });
      leftOver();
      return;
    }
    const placed = mode === "limit"
      ? await placeOrder(signer, { kind: "limit", request: limitRequest(market, { ...form.limitDraft, amount }, signer.address, fee) })
      : await placeOrder(signer, { kind: "dca", request: dcaRequest(market, { ...form.dcaDraft, amount }, signer.address, fee) });
    if (!placed.ok) {
      setPhase({ kind: "failed", message: "The order transaction failed on chain. Only the network fee was spent." });
      leftOver();
      return;
    }
    setPhase({ kind: "idle" });
    form.setAmount("");
    void refreshOrders(signer.address);
    // Aftermath lists a new order a few seconds after it lands; read once more then.
    setTimeout(() => void refreshOrders(signer.address), 6_000);
    toast(placedTitle(mode, side), { sub: placedSub(form.pay, paidAtoms, swapped, market, amount), transaction: { digest: placed.digest, side, status: "confirmed" } });
  } catch (error) {
    setPhase({ kind: "failed", message: orderFailure(error) });
    leftOver();
    if (error instanceof OrderUncertainError) void refreshOrders(signer.address);
  }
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
  const { get } = legs(market, side);
  const typed = useState("");
  const payChoice = usePayChoice(market, side, balances, typed[0].trim() !== "");
  const form = useOrderForm(mode, side, market, balances, payChoice.coin, payChoice.balance, typed);
  const pay = form.pay;
  // After a swap whose order failed, the quote coin is in the wallet: the next press pays with it.
  const { phase, submit } = useSubmitOrder(mode, side, market, form, payChoice.reset);
  const missing = missingField(mode, side, form);
  const action = useOrderAction(actionVerb(mode, side), form, missing, phase, submit);
  const fee = orderFee();
  const signing = phase.kind === "signing";
  const limit = mode === "limit" ? limitTicket(side, market, form.limit, form.setLimit) : null;
  return {
    id,
    amount: <OrderAmount id={id} label={amountLabel(mode, side)} form={form} decimals={pay.decimals} symbol={pay.symbol} locked={signing}
      unit={payChoice.picker ? <PaymentCoinSelector coins={[]} busy={signing} purchase={false} inField {...payChoice.picker} onPick={(coin) => { payChoice.picker?.onPick(coin); form.setAmount(""); }} /> : payUnit}
      usdEach={form.swapping || market.quoteUsd === null ? null : side === "buy" ? market.quoteUsd : market.quotePerToken * market.quoteUsd} />,
    receive: limit && <OrderReceive target={targetCap(form.limit.target, market.cap)} receive={form.swapping ? null : limitReceive(market, form.limitDraft)} later={form.swapping && form.amount !== ""} decimals={get.decimals} unit={receiveUnit} />,
    limit,
    dca: mode === "dca" ? dcaTicket(side, market, form.dca, form.setDca) : null,
    sentence: missing ?? orderSentence(mode, side, form, get.symbol, market.quoteSymbol),
    failure: phase.kind === "failed" ? phase.message : null,
    action,
    note: `Fills on its own, even with Blast closed.${fee ? ` Blast’s ${fee.feeBps / 100}% fee applies to each fill.` : ""}`,
  };
}

/** The action's state: sign in, waiting on the wallet session, signing, or the one reason it cannot go. */
function useOrderAction(verb: string, form: ReturnType<typeof useOrderForm>, missing: string | null, phase: Phase, submit: () => Promise<void>): OrderTicketAction {
  const wallet = useCoinTradeWallet();
  const gate = useSignInGate();
  const signedIn = wallet?.signedIn ?? gate.signedIn;
  const pending = wallet?.pending ?? gate.sessionPending;
  return {
    verb,
    signIn: !signedIn && !pending ? { href: gate.signInHref, onClick: gate.openSignIn } : null,
    pending,
    signing: phase.kind === "signing",
    problem: missing === null ? form.problem : null,
    ready: form.problem === null,
    onPress: () => void submit(),
  };
}

/** The empty field the order still needs, said once in the sentence's place; null once it has them all. */
function missingField(mode: OrderMode, side: OrderSide, form: Pick<ReturnType<typeof useOrderForm>, "amount" | "limitDraft">): string | null {
  const typed = Number(form.amount.replaceAll(",", "")) > 0;
  if (mode === "dca") return typed ? null : `Set a total to spread over the ${side}s.`;
  if (form.limitDraft.target !== null) return typed ? null : "Enter an amount.";
  return typed ? `Set a market cap to ${side} at.` : `Set an amount and a market cap to ${side} at.`;
}

function orderSentence(mode: OrderMode, side: OrderSide, form: ReturnType<typeof useOrderForm>, getSymbol: string, quoteSymbol: string): string {
  const swapTo = form.swapping ? quoteSymbol : null;
  return mode === "limit"
    ? limitSentence(side, form.limitDraft, form.amount, form.pay.symbol, getSymbol, swapTo)
    : dcaSentence(form.dcaDraft, form.amount, form.pay.symbol, swapTo);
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
      amount={<TextField line id={`${id}-order-amount`} value={amount} placeholder="0" inputMode="decimal" autoComplete="off"
        disabled={locked} {...decimalFieldProps(setAmount)} />}
      coin={unit}
      usd={dollarLine(amount, usdEach)}
      presets={<Presets surface="toolbar" aria-label="Amount presets" options={SELL_PRESETS.map(([value, label]) => ({ value, label }))} disabled={!spendable || locked}
        value={pickedTradePreset(amount, spendable, decimals)}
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

/** `later`: paying in another coin, the amount is known only once the swap lands, so the box shows a dash, never 0. */
function OrderReceive({ target, receive, later, decimals, unit }: Readonly<{ target: number | null; receive: bigint | null; later: boolean; decimals: number; unit: ReactNode }>) {
  const empty = later ? NO_VALUE : "0";
  return <TradePanel kind="receive" label={`You get at ${target === null ? "your target" : capText(target)}`} balance={null}
    value={receive === null ? empty : `≈ ${compactFigure(String(receive), decimals)}`} muted={receive === null} coin={unit} />;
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
    recipient: state.recipient,
    onRecipient: (recipient) => setState((current) => ({ ...current, owner: state.owner, recipient })),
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

type DcaState = Readonly<{ owner?: string; recipient?: string; trades: string; every: string; capOn: boolean; cap: string }>;

function limitSentence(side: OrderSide, draft: Readonly<{ target: number | null; stop: number | null; expiryMs: number }>, amount: string, paySymbol: string, getSymbol: string, swapTo: string | null): string {
  if (draft.target === null) return ""; // `missingField` speaks for an order without its target.
  const days = spanText(draft.expiryMs);
  if (swapTo) return `Swaps ${amount} ${paySymbol} to ${swapTo} now, then buys if MC falls to ${capText(draft.target)}, within ${days}. Two approvals; holds 0.05 SUI for gas.`;
  const stop = draft.stop === null ? "" : `, or at ${capText(draft.stop)} if it falls`;
  return side === "buy"
    ? `Spends ${amount} ${paySymbol} if MC falls to ${capText(draft.target)} at today’s ${paySymbol} price, within ${days}. Holds 0.05 SUI for gas.`
    : `Sells ${amount} ${paySymbol} for ${getSymbol} if MC rises to ${capText(draft.target)}${stop} at today’s ${getSymbol} price, within ${days}. Holds 0.05 SUI for gas.`;
}

function dcaSentence(draft: Readonly<{ side: OrderSide; trades: number; everyMs: number }>, amount: string, paySymbol: string, swapTo: string | null): string {
  const total = Number(amount.replaceAll(",", ""));
  if (swapTo) return `Swaps ${amount} ${paySymbol} to ${swapTo} now, then buys with it every ${spanText(draft.everyMs)}, ${draft.trades} times. Two approvals; plus ${Number(keeperSui(draft.trades)) / 1e9} SUI for gas.`;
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


/**
 * Which coin the order pays with. A buy pays with any coin, picked in the payment picker Market uses:
 * any coin but the order's own is swapped into it first (owner rule 2026-12-17). Before a pick, a
 * buy whose quote coin has nothing to spend starts on the routing order's first wallet coin (SUI
 * above its gas reserve, USDC, then the largest balance); a pick always wins. A sell pays with the coin.
 */
function usePayChoice(market: OrderMarket, side: OrderSide, balances: Balances, editing: boolean) {
  const own = legs(market, side).pay;
  const [picked, setPicked] = useState<WalletCoinView | null>(null);
  const wallet = useWalletCoins();
  const address = useActiveWallet().wallet?.address ?? "";
  // Short means no order at all can be placed from it: SUI keeps one order's keeper gas and the network fee.
  const ownSpendable = orderSpendable("buy", balances?.quote ?? null, sameCoin(own.type, SUI_TYPE) ? keeperSui(1) : null);
  const routedDefault = useSettledPayDefault(side === "buy" ? defaultPayCoin(own.type, ownSpendable, wallet.status === "ready" ? wallet.coins : null) : undefined, editing, address);
  const chosen = side === "buy" ? orderPayChoice(own.type, picked, routedDefault.coin) : null;
  const coin: PayCoin = chosen ? { type: normalizeStructTag(chosen.coinType), symbol: chosen.symbol, decimals: chosen.decimals, iconUrl: chosen.iconUrl, price: chosen.price } : own;
  const balance = usePayBalance(coin, side === "buy");
  const picker = side === "buy" ? { selected: chosen ?? payView(own), accepted: payView(own), onPick: (next: WalletCoinView) => setPicked(next) } : null;
  // After a swap whose order failed, the quote coin is in the wallet: the next press pays with it, as if picked.
  return { coin, balance, picker, reset: () => setPicked(payView(own)) };
}


/** Reads a coin's balance as the wallet holds it now, for the check right before a swap. */
function useFreshPayBalance() {
  const queries = useAppQueryClient();
  const { getAccessToken } = useSocialViewer();
  return (address: string, coinType: string) => walletCoinBalanceReader(queries, getAccessToken ?? (async () => null)).read(address, coinType);
}

/** The wallet’s balance of the coin a buy pays with; null while read, or for a sell. */
function usePayBalance(coin: PayCoin, enabled: boolean): bigint | null {
  const address = useActiveWallet().wallet?.address ?? null;
  const read = useWalletCoinBalance(address, coin.type, enabled);
  return enabled && read.status === "ready" ? read.atoms : null;
}


