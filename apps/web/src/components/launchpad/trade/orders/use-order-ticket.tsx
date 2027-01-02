"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

import type { DcaTicket, LimitTicket, OrderChoice, OrderTicket, OrderTicketAction, SpanField, TargetField } from "#web/components/blast-ui/blocks/coin/OrderTicket.tsx";
import { useToast, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { TradeBalance } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import type { TicketPay } from "#web/components/blast-ui/blocks/coin/TicketForm.tsx";
import type { TicketFee } from "#web/components/blast-ui/blocks/coin/ticket-fees.ts";
import { dollarCoin, usdText } from "#web/components/social/coins/swap-model.ts";
import { useCaptureViewerScope, useSignInGate, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { isWalletRejection } from "#web/lib/sui-signing.ts";
import { balanceFigure, compactFigure } from "#web/lib/market-format.ts";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";

import type { SignerSource } from "../../transaction/controller.ts";
import { useLaunchpadSigners } from "../../transaction/LaunchpadSignerProvider.tsx";
import type { LaunchpadSigner } from "../../transaction/signer.ts";
import { parseTradeAmount, type ParsedAmount } from "../amount.ts";
import { useCoinTradeWallet } from "../CoinTradeSignerProvider.tsx";
import { lookForOpenTrades, openSide, refuseRepeat, sendOpenTrade } from "../open-trade.ts";
import { useOpenTrade, useTradeQuestions, type Agreed } from "../use-open-trade.ts";
import {
  capAway,
  evenSplit,
  capTexts,
  DCA_MAX_TRADES,
  dcaBlock,
  dcaFunded,
  dcaMost,
  dcaRequest,
  everySpan,
  keeperSui,
  leastAgreed,
  legs,
  human,
  limitBlock,
  limitFunded,
  limitReceive,
  limitRequest,
  LONGEST_SPAN_MS,
  orderPayChoice,
  orderSpendable,
  parseCap,
  orderNetworkFee,
  percentAway,
  spentCoinUsd,
  placedSub,
  recipientBlock,
  spanText,
  swappedOrderAmount,
  swapFloor,
  swappedSpend,
  swapShortBlock,
  typedAmountBlock,
  wholeNumber,
  type DcaDraft,
  type LimitDraft,
  type OrderBlock,
  type OrderFunds,
  type OrderMarket,
  type OrderSide,
} from "./order-math.ts";
import { useIsFetching } from "@tanstack/react-query";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { PaymentCoinSelector } from "#web/components/social/commit/PaymentCoinSelector.tsx";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { useActiveWallet, useActiveWalletQuery } from "#web/components/social/use-active-wallet.ts";
import { refreshWalletCoinBalance, useWalletCoinBalance, walletCoinBalanceReader } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useWalletCoins } from "#web/components/social/coins/use-wallet.ts";
import { defaultPayCoin } from "#web/components/social/coins/pay-route.ts";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { boundsOf, readOpenTrade } from "#web/components/social/trade/sent-trade-check.ts";
import { checkingLast, lastMayLand } from "#web/components/social/trade/trade-settlement.ts";
import { BALANCE_FAILED, parseAtoms, sellPresetAtoms, typedPreset } from "#web/components/social/trade/trade-ticket.ts";
import { inStep, NotSent, SIGNING_MS } from "#web/components/social/trade/trade-turns.ts";
import type { AmountPick } from "#web/components/blast-ui/preset-prefs.ts";
import { useSettledPayDefault } from "#web/components/social/coins/use-settled-pay-default.ts";
import { sameCoin, SUI_TYPE, type OrderSteps } from "./aftermath-orders.ts";
import { PaySwapError, PaySwapLessError, PaySwapShortError, PaySwapUnsureError, swapIntoQuote } from "./pay-swap.ts";
import { orderFee } from "./order-fee.ts";
import { checkOrderPrice, type SignedCap } from "./order-price.ts";
import { placeOrder } from "./place-order.ts";
import { OrderSignError, OrderUncertainError, useRefreshOrders } from "./use-orders.ts";
import styles from "./orders.module.css";

export type OrderMode = "limit" | "dca";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** One-tap percents from the cap now. */
const percents = (sign: "−" | "+", list: readonly number[]): readonly OrderChoice[] => list.map((percent) => ({ value: String(percent), label: `${sign}${percent}%` }));
const LIMIT_PICKS = { buy: percents("−", [10, 25, 50]), sell: percents("+", [50, 100, 400]) } as const;
const STOP_PICKS = percents("−", [10, 30, 50]);
const DCA_LIMIT_PICKS = { buy: percents("+", [25, 50, 100]), sell: percents("−", [10, 25, 50]) } as const;
const TRADES = [["3", "3"], ["5", "5"], ["10", "10"], ["24", "24"]] as const;
const UNITS = [[String(MINUTE), "min"], [String(HOUR), "hour"], [String(DAY), "day"], [String(7 * DAY), "week"]] as const;
const options = (list: readonly (readonly [string, string])[]) => list.map(([value, label]) => ({ value, label }));

/** `step`: what the wallet is asked for now, a swap first when paying with another coin. */
type Phase = Readonly<{ kind: "idle" } | { kind: "signing"; step: "swap" | "order" } | { kind: "failed"; message: string; short?: SwapShort; /** A no in the wallet, before anything was sent. */ declined?: boolean; /** What the swap before the order brings now, when that is less than the press agreed to. */ brings?: bigint }>;
const IDLE: Phase = { kind: "idle" };

/** A swap refused for bringing too little for a limit order: who was to pay with what, and whether an amount would do at the price it was quoted. */
type SwapShort = Readonly<{ payer: string; places: (amount: bigint) => boolean }>;

/** `price`: dollars per coin from the wallet read, for the swap's estimate only. */
type PayCoin = Readonly<{ type: string; symbol: string; decimals: number; iconUrl?: string | null; price?: number | null }>;

/** The shared payment picker names coins as the wallet sheet does. */
function payView(coin: PayCoin): WalletCoinView {
  return { key: coin.type, coinType: coin.type, symbol: coin.symbol, name: coin.symbol, decimals: coin.decimals, atoms: 0n, amount: 0, price: null, value: null, iconUrl: coin.iconUrl ?? null, round: true, presale: null };
}

/** The trigger as it was typed: a market cap, or a percent away from the cap now, which follows the cap until it is placed. */
type Target = Readonly<{ by: "cap" | "percent"; text: string }>;
/** Which way from the cap now a typed percent counts. */
type Way = "below" | "above";

const targetCap = (target: Target, way: Way, cap: number): number | null =>
  target.by === "cap" ? parseCap(target.text) : capAway(cap, way === "below" ? "buy" : "sell", target.text);
/** A limit buy waits for a drop, a limit sell for a rise; a DCA's limit is the other way round. */
const limitWay = (side: OrderSide): Way => (side === "buy" ? "below" : "above");
const dcaLimitWay = (side: OrderSide): Way => (side === "buy" ? "above" : "below");

/** `count` units, a unit in milliseconds. */
type Span = Readonly<{ count: string; unit: string }>;
const spanMs = ({ count, unit }: Span) => wholeNumber(count) * Number(unit);

type Balances = Readonly<{ quote: bigint | null; meme: bigint | null; sui?: bigint | null }>;
type LimitState = Readonly<{ target: Target; stopOn: boolean; stop: Target; expiry: Span }>;
type DcaState = Readonly<{ owner?: string; recipient?: string; trades: string; every: Span; capOn: boolean; cap: Target }>;

function useDcaSettings(side: OrderSide) {
  const owner = useActiveWallet().wallet?.address ?? undefined;
  const [settings, setDca] = useState<DcaState>({ trades: "5", every: { count: "1", unit: String(HOUR) }, capOn: false, cap: { by: "percent", text: side === "buy" ? "100" : "50" } });
  // What was set before the wallet was read is for the wallet that is read first; a recipient never goes on to another one.
  const kept = settings.owner === undefined || settings.owner === owner;
  const dca = kept ? { ...settings, owner } : { ...settings, recipient: undefined, owner };
  if (owner !== undefined && settings.owner !== owner) setDca(dca);
  return { dca, setDca, customRecipient: dca.recipient?.trim().toLowerCase() };
}

/** What is typed so far; nothing while it does not read as an amount. */
const typedAtoms = (parsed: ParsedAmount) => (parsed.ok ? parsed.atomic : 0n);

/** The form's state and what it adds up to: the two drafts, the spendable balance and the one reason it cannot go. */
function useOrderForm(mode: OrderMode, side: OrderSide, market: OrderMarket, balances: Balances, pay: PayCoin, payBalance: PayBalance, typed: readonly [string, (amount: string) => void]) {
  // Paying with another coin: the amount is in that coin, and it becomes the quote coin before the order exists.
  const swapping = !sameCoin(pay.type, legs(market, side).pay.type);
  const [amount, setAmount] = typed;
  const [limit, setLimit] = useState<LimitState>(() => ({ target: { by: "percent", text: side === "buy" ? "25" : "100" }, stopOn: false, stop: { by: "percent", text: "30" }, expiry: { count: "7", unit: String(DAY) } }));
  const { dca, setDca, customRecipient } = useDcaSettings(side);
  const balance = spentBalance(side, swapping, payBalance.atoms, balances);
  const parsed = parseTradeAmount(amount, pay.decimals);
  const amountAtoms = typedAtoms(parsed);
  const trades = wholeNumber(dca.trades);
  const limitDraft = limitDraftOf(limit, side, market, amountAtoms);
  const dcaDraft = {
    side, customRecipient, amount: amountAtoms, trades, everyMs: spanMs(dca.every),
    limit: dca.capOn ? targetCap(dca.cap, dcaLimitWay(side), market.cap) : null, limitPercent: dca.cap.by === "percent" ? dca.cap.text : undefined, limitOn: dca.capOn,
  };
  const keeper = keeperSui(mode === "dca" ? trades : 1);
  const reserve = sameCoin(pay.type, SUI_TYPE) ? keeper : null;
  const funds: OrderFunds = {
    pay, swapping, balance, spendable: orderSpendable(side, balance, reserve), keeper, feeBps: orderFee()?.feeBps ?? 0,
    // Paid in SUI, the amount already keeps the gas back.
    sui: reserve !== null ? null : balances.sui ?? null,
  };
  const block = typedAmountBlock(amount, parsed, pay.decimals) ?? orderBlock(mode, market, { limitDraft, dcaDraft }, funds);
  // The swap is sized against the paid coin's own balance: until it is read, nothing goes.
  const unread = block === null && swapping && balance === null;
  /** What a share of the balance fills in. Only a DCA of the coin it spends is held to an even split. */
  const share = (pick: AmountPick) => {
    const atoms = sellPresetAtoms(pick, { atoms: funds.spendable ?? BigInt(0), decimals: pay.decimals });
    return atomsGrouped(mode === "dca" && !swapping ? evenSplit(atoms, trades) : atoms, pay.decimals);
  };
  return { amount, amountAtoms, setAmount, share, payer: `${dca.owner} ${pay.type}`, limit, setLimit, dca, setDca, reserve, limitDraft, dcaDraft, funds, block, unread, rereadBalance: payBalance.retry };
}

function limitDraftOf(limit: LimitState, side: OrderSide, market: OrderMarket, amount: bigint): LimitDraft {
  const stopOn = side === "sell" && limit.stopOn;
  return { side, amount, target: targetCap(limit.target, limitWay(side), market.cap), stop: stopOn ? targetCap(limit.stop, "below", market.cap) : null, stopOn, expiryMs: spanMs(limit.expiry) };
}

/** The balance of the coin the order is paid with; null while it is read. */
function spentBalance(side: OrderSide, swapping: boolean, payBalance: bigint | null, balances: Balances): bigint | null {
  // Read from the wallet, as Market does: the coin list a page hands in can miss a held coin. The page's figure covers the wait.
  return payBalance ?? (swapping ? null : sideBalance(side, balances));
}

const sideBalance = (side: OrderSide, balances: Balances) => (side === "buy" ? balances.quote : balances.meme);

function orderBlock(mode: OrderMode, market: OrderMarket, drafts: Readonly<{ limitDraft: LimitDraft; dcaDraft: DcaDraft }>, funds: OrderFunds): OrderBlock | null {
  if (market.late) return { reason: "Waiting for the price", field: "amount" };
  return mode === "limit" ? limitBlock(market, drafts.limitDraft, funds) : dcaBlock(market, drafts.dcaDraft, funds);
}

/** Whether `amount` of the order's own coin places the order as it is set. */
const orderFunded = (mode: OrderMode, market: OrderMarket, { limitDraft, dcaDraft }: OrderForm, amount: bigint) =>
  mode === "limit" ? limitFunded(market, limitDraft.side, amount) : dcaFunded(market, dcaDraft, amount);

/** What of `amount` the order can take: a swap may bring more than was quoted. */
const orderTakes = (mode: OrderMode, market: OrderMarket, { dcaDraft }: OrderForm, amount: bigint) => {
  const most = mode === "dca" ? dcaMost(market, dcaDraft) : amount;
  return amount < most ? amount : most;
};

/** The market caps the order signs. A DCA without one takes whatever price it meets. */
function signedCaps(mode: OrderMode, { limit, limitDraft, dca, dcaDraft }: OrderForm): SignedCap[] {
  const set = mode === "dca" ? [{ cap: dcaDraft.limit, by: dca.cap.by }] : [{ cap: limitDraft.target, by: limit.target.by }, { cap: limitDraft.stop, by: limit.stop.by }];
  return set.flatMap(({ cap, by }) => (cap === null ? [] : [{ cap, inDollars: by === "cap" }]));
}

/** The order the wallet is asked for stays on the ticket, with its tab and side, until the wallet answers. */
export type Placing = Readonly<{
  /** The market the order was read at, while it is placed; null once that is over. */
  hold: (market: OrderMarket | null) => void;
  /** The trader's visit to the ticket now. It ends for good when they leave it, so a press takes it once and never goes on after it. */
  visit: () => AbortSignal;
}>;

const NOT_READY = "Your wallet is not ready. Try again.";

/** Why the order on screen, read from the wallet at `owner`, may not be signed: each of `now`, the account's wallet and the ones that sign, must be it. */
function walletProblem(owner: string | undefined, now: readonly (string | null | undefined)[]): string | null {
  if (!owner || now.some((address) => !address)) return NOT_READY;
  return now.every((address) => normalizeSuiAddress(address!) === normalizeSuiAddress(owner)) ? null : "Your wallet changed. Check the order, then press again.";
}

/** The trader said no in the wallet. */
class WalletDeclinedError extends Error {
  constructor() {
    super("You declined in your wallet. Nothing was sent.");
  }
}

/** The ticket closed before the order went out: nothing more is asked of the trader, and nothing is sent, until they press again. */
class OrderLeftError extends Error {
  constructor() {
    super("The order was closed. Nothing was sent.");
  }
}

/** The trader stopped it: news, and never an error. */
const ownChoice = (error: unknown) => error instanceof WalletDeclinedError || error instanceof OrderLeftError;

/** Throws when `signer` is not the wallet the order on screen was read from, or no longer the one in use. */
type CheckWallet = (signer: LaunchpadSigner) => void;

/** The wallet that signs. `check` runs now, and right before and after each signature: the reads and builds in between take seconds, and the wallet can stay open for minutes. */
async function connectWallet(signers: SignerSource, check: CheckWallet): Promise<LaunchpadSigner> {
  // The wallet's own code loads at the first press.
  const kind = signers.kinds[0]!;
  const signer = signers.current() ?? await inStep(() => signers.connect(kind), SIGNING_MS).catch((error: unknown) => {
    throw kind === "wallet" && isWalletRejection(error) ? new WalletDeclinedError() : new OrderSignError(NOT_READY);
  });
  check(signer);
  // Only what the wallet itself answers is a no: a server or a node uses the same words for a failure.
  const ask = async <Signed,>(sign: () => Promise<Signed>): Promise<Signed> => {
    check(signer);
    const signed = await inStep(sign, SIGNING_MS).catch((error: unknown) => {
      throw isWalletRejection(error) ? new WalletDeclinedError() : error;
    });
    check(signer);
    return signed;
  };
  return {
    ...signer,
    signTransaction: (bytes) => ask(() => signer.signTransaction(bytes)),
    signPersonalMessage: signer.signPersonalMessage && ((message) => ask(() => signer.signPersonalMessage!(message))),
  };
}

/**
 * One press: the wallet signs (and, the first time, signs Aftermath's terms), then the order shows in the You
 * tab. The button runs `submit` as it was when the press began, at the price then on screen, and not at all once
 * the order is another one (`terms`).
 */
function useSubmitOrder({ phase, ...order }: Readonly<{ phase: Phase }> & Pick<SubmitOrder, "mode" | "side" | "market" | "form" | "pay" | "onSwapped" | "placing" | "setPhase" | "clearAmount" | "launchId">) {
  const { form } = order;
  const freshBalance = useFreshPayBalance();
  const signers = useLaunchpadSigners();
  const toast = useToast();
  const refreshOrders = useRefreshOrders();
  const queries = useAppQueryClient();
  const { queryKey: activeWallet } = useActiveWalletQuery();
  const owner = useActiveWallet().wallet?.address ?? undefined;
  return async (agreed: Agreed) => {
    if (phase.kind === "signing" || form.block || form.unread) return;
    const checkWallet = (signer: LaunchpadSigner) => {
      const problem = walletProblem(owner, [queries.getQueryData(activeWallet)?.address, signers.current()?.address, signer.address]);
      if (problem) throw new OrderSignError(problem);
    };
    // Both the orders and the balances moved, or may have.
    const reread = () => {
      if (owner) void refreshOrders(owner);
      void invalidateAfter(queries, { kind: "balances" });
    };
    await submitOrder({ ...order, agreed, signers, freshBalance, toast, reread, checkWallet });
  };
}

type SubmitOrder = Readonly<{
  mode: OrderMode;
  side: OrderSide;
  market: OrderMarket;
  form: OrderForm;
  pay: PayCoin;
  onSwapped: () => void;
  signers: SignerSource;
  setPhase: (phase: Phase) => void;
  clearAmount: () => void;
  freshBalance: ReturnType<typeof useFreshPayBalance>;
  toast: ShowToast;
  /** Reads the wallet's orders and balances again. */
  reread: () => void;
  placing: Placing;
  checkWallet: CheckWallet;
  /** What the press agreed to: the least the swap may bring, and the open trades it was asked about. */
  agreed: Agreed;
  /** The curve the coin is on, whose market form asks about an order too. */
  launchId: string | undefined;
}>;

/** Runs each, whatever another one does: what the trader is shown cannot change what was sent. */
function show(...steps: readonly (() => void)[]) {
  for (const step of steps) {
    try {
      step();
    } catch { /* The next one is still shown. */ }
  }
}

/**
 * The press: the wallet, the swap when paying with another coin, then the order, and only then what came of it. A plain
 * function, outside the hook, so the React Compiler never compiles its try/catch.
 */
async function submitOrder({ mode, side, market, form, pay, onSwapped, signers, setPhase, clearAmount, freshBalance, toast, reread, placing, checkWallet, launchId, agreed }: SubmitOrder) {
  const visit = placing.visit();
  /** Before anything is asked of the wallet, after its answer, and before anything is sent. */
  const check = (signer: LaunchpadSigner) => {
    if (placing.visit().aborted) throw new OrderLeftError();
    checkWallet(signer);
    // Opened again since, or used with another wallet meanwhile: still not the ticket that was pressed.
    if (visit.aborted) throw new OrderLeftError();
  };
  const fee = orderFee();
  const { swapping, keeper } = form.funds;
  let swapped: bigint | null = null;
  let swapDigest: string | null = null;
  const paidAtoms = form.limitDraft.amount;
  /**
   * What came of a press that placed nothing, on the ticket, and in a toast once the trader has left it.
   * After a swap the quote coin is in the wallet: a toast that stays until dismissed says so.
   * `unsure`: the order or the swap may have landed after all, so nothing is said to be left over.
   * `declined`: the trader's own no, which is news to nobody and never an error.
   */
  const fail = (message: string, { unsure = false, ...why }: Readonly<{ unsure?: boolean; declined?: boolean; short?: SwapShort; brings?: bigint }> = {}) => {
    const { declined = false } = why;
    const held = swapped !== null && !unsure ? `${balanceFigure(swapped, market.quoteDecimals)}\u00a0${market.quoteSymbol}` : null;
    show(() => setPhase({ kind: "failed", message, ...why }), () => {
      if (held) {
        const kept = { sub: `You now have ${held} in your wallet.`, link: "View swap", transaction: { digest: swapDigest, status: "confirmed" } } as const;
        if (declined) toast("Order not placed", { ...kept, tone: "neutral", life: Infinity });
        else toast("Second transaction failed: order not placed", { ...kept, tone: "error" });
      } else if (placing.visit().aborted) toast(message, { tone: declined ? "neutral" : "error" });
    });
    if (swapped === null && !unsure) return;
    // The coin is spent, or may be: the next order starts from an empty amount, paid with what the wallet holds now.
    if (swapped !== null) show(onSwapped);
    show(clearAmount, reread);
  };
  const succeed = (digest: string, allocated: bigint) => show(
    () => setPhase(IDLE),
    clearAmount,
    // Another wallet is chosen for one order, never carried into the next.
    () => form.setDca((current) => ({ ...current, recipient: undefined })),
    reread,
    // Aftermath lists a new order a few seconds after it lands; read once more then.
    () => setTimeout(reread, 6_000),
    () => toast(placedTitle(mode, side), { sub: placedSub(pay, paidAtoms, swapped, market, allocated, keeper), transaction: { digest, status: "confirmed" } }),
  );
  /** The last checks before each signature and before each send: the ticket, the wallet, and what another form or tab sent meanwhile. */
  const stepsOf = (signer: LaunchpadSigner): OrderSteps => {
    const { address } = signer;
    const checkOpen = async () => {
      check(signer);
      await refuseRepeat({ coin: market.coinType, address }, side, agreed.beside);
      check(signer);
    };
    return {
      async checkPrice() {
        await checkOpen();
        await checkOrderPrice(market, signedCaps(mode, form));
      },
      beforeSend: checkOpen,
      sent(bytes, send) {
        const places = [market.coinType, ...(launchId ? [launchId] : [])].map((coin) => ({ coin, address }));
        return sendOpenTrade(places, { digest: TransactionDataBuilder.getDigestFromBytes(bytes), side, ...boundsOf(bytes) }, send);
      },
    };
  };
  const covers = (received: bigint) => orderFunded(mode, market, form, swappedOrderAmount(market, received, keeper));
  /** Places it, and answers what there is to show. */
  const place = async (): Promise<() => void> => {
    const signer = await connectWallet(signers, check);
    const steps = stepsOf(signer);
    if (swapping) {
      // The balance on screen may be old: the swap is checked against the wallet as it is now.
      const balance = await inStep(() => freshBalance(signer.address, pay.type));
      const short = orderBlock(mode, market, form, { ...form.funds, balance, spendable: orderSpendable(side, balance, form.reserve) });
      if (short) return () => fail("Your balance changed. Check the amount. Nothing was sent.");
      const fits = (received: bigint) => {
        const amount = swappedOrderAmount(market, received, keeper);
        return orderTakes(mode, market, form, amount) === amount;
      };
      const swap = await swapIntoQuote(signer, { payType: pay.type, payAmount: paidAtoms, quoteType: market.quoteType, fee, agreed: agreed.minimumOut, covers, fits, ...steps });
      swapped = swap.received;
      swapDigest = swap.digest;
      check(signer);
      show(() => setPhase({ kind: "signing", step: "order" }));
    }
    // Proceeds in SUI also pay the keeper's gas and the network fee: the order allocates the rest.
    const amount = orderTakes(mode, market, form, swapped === null ? paidAtoms : swappedOrderAmount(market, swapped, keeper));
    if (!orderFunded(mode, market, form, amount)) return () => fail("The swap brought too little to place the order.");
    const order = mode === "limit"
      ? { kind: mode, request: limitRequest(market, { ...form.limitDraft, amount }, signer.address, fee) }
      : { kind: mode, request: dcaRequest(market, { ...form.dcaDraft, amount }, signer.address, fee) };
    const placed = await placeOrder(signer, order, steps);
    return placed.ok
      ? () => succeed(placed.digest, order.request.allocateCoinAmount)
      : () => fail("The order transaction failed on chain. Only the network fee was spent.");
  };
  const stopped = (error: unknown) => {
    const short = mode === "limit" && error instanceof PaySwapShortError ? { payer: form.payer, places: (amount: bigint) => covers(error.leastFor(amount)) } : undefined;
    fail(orderFailure(error, swapped !== null, market), {
      brings: error instanceof PaySwapLessError ? error.brings : undefined,
      unsure: error instanceof OrderUncertainError || error instanceof PaySwapUnsureError,
      declined: ownChoice(error),
      short,
    });
  };
  setPhase({ kind: "signing", step: swapping ? "swap" : "order" });
  placing.hold(market);
  const ended = await place().catch((error: unknown) => () => stopped(error));
  show(ended, () => placing.hold(null));
}

const placedTitle = (mode: OrderMode, side: OrderSide) => (mode === "limit" ? `Limit ${side} placed` : side === "buy" ? "DCA started" : "DCA sell started");
const actionVerb = (mode: OrderMode, side: OrderSide) => (mode === "limit" ? `Place limit ${side}` : side === "buy" ? "Start DCA" : "Start DCA sell");

/** The step under way, in the button's own words; null at rest. */
function workingText(phase: Phase, mode: OrderMode, paySymbol: string, quoteSymbol: string): string | null {
  if (phase.kind !== "signing") return null;
  if (phase.step === "swap") return `Swapping ${paySymbol} to ${quoteSymbol}…`;
  return mode === "limit" ? "Placing order…" : "Starting DCA…";
}

const amountLabel = (mode: OrderMode, side: OrderSide) => (mode === "dca" ? (side === "buy" ? "Total to spend" : "Total to sell") : side === "buy" ? "You pay" : "You sell");

/**
 * The Limit and DCA tickets under Buy and Sell (owner decision 2026-12-17): the props for the
 * `OrderTicket` block. Triggers read in market cap, like the rest of the coin page. One press signs
 * (the first order also signs Aftermath's terms once, free); the wallet pays the network fee and the
 * order's keeper gas.
 */
export function useOrderTicket({ id, mode, side, market, placing, balances: listed, payUnit, iconUrl, launchId }: Readonly<{
  id: string;
  mode: OrderMode;
  side: OrderSide;
  market: OrderMarket;
  placing: Placing;
  /** What the page knows of the wallet's quote coin (`quote`) and coin (`meme`): null while read, or where it never read one. */
  balances: Balances | null;
  /** The coin a sell pays with; a buy picks its own. */
  payUnit: ReactNode;
  /** The traded coin's own logo, beside its amounts. */
  iconUrl: string | null;
  launchId?: string;
}>): ComponentProps<typeof OrderTicket> {
  const [typed, setTyped] = useState("");
  const [last, setPhase] = useState<Phase>(IDLE);
  // What came of the last press was about the amount before: once the trader changes it, nothing is held against the new one.
  const setAmount = (amount: string) => {
    setTyped(amount);
    if (last.kind === "failed") setPhase(IDLE);
  };
  const balances = useHeldCoins(market, side, listed);
  const payChoice = usePayChoice(market, side, balances, typed.trim() !== "");
  const pay = payChoice.coin;
  const form = useOrderForm(mode, side, market, balances, pay, payChoice.balance, [typed, setAmount]);
  // Another wallet was never refused, nor this one paying with another coin: its own default may change when the wallet is read again.
  const phase = last.kind === "failed" && last.short && last.short.payer !== form.payer ? IDLE : last;
  // After a swap whose order failed, the quote coin is in the wallet: the next press pays with it.
  const submit = useSubmitOrder({ phase, mode, side, market, form, pay, placing, setPhase, onSwapped: payChoice.reset, clearAmount: () => setTyped(""), launchId });
  const { question, checking, mayLand, stopped, press } = useOrderQuestion({ mode, side, market, typed, form, pay, phase, submit: (agreed) => void submit(agreed) });
  // Everything the order is made of but the live price. Another wallet is refused by the press itself, which says so (`walletProblem`).
  const terms = JSON.stringify([mode, side, market.coinType, market.quoteType, pay.type, typed, form.limit, { ...form.dca, owner: undefined }, form.funds.feeBps]);
  const action = useOrderAction(question ?? actionVerb(mode, side), form, pay, phase, workingText(phase, mode, pay.symbol, market.quoteSymbol) ?? checking, press, terms);
  const signing = phase.kind === "signing";
  const refused = action.block?.field === "amount" && action.block.wrong === true;
  // Dollars per paid coin, for the dollar line and the fees; null leaves both without.
  const usdEach = form.funds.swapping ? pay.price ?? null : spentCoinUsd(market, side);
  return {
    id,
    side,
    amount: orderPay({ id, invalid: refused, short: action.block?.short === true, label: amountLabel(mode, side), form, pay, locked: signing, usdEach,
      unit: payChoice.picker ? <PaymentCoinSelector id={`${id}-order-coin`} coins={[]} busy={signing} {...payChoice.picker} onPick={(coin) => { payChoice.picker?.onPick(coin); form.setAmount(""); }} /> : payUnit }),
    limit: mode === "limit" ? limitTicket(side, market, form.limit, form.setLimit) : null,
    dca: mode === "dca" ? dcaTicket(side, market, form.dca, form.setDca) : null,
    facts: mode === "limit" ? limitFacts(side, market, form, iconUrl) : dcaFacts(side, market, form, iconUrl),
    costs: orderCosts(mode, market, form, pay),
    fees: orderFees(mode, market, form, pay, usdEach),
    ...ticketSays(phase, stopped, mayLand),
    action,
  };
}

/** What came of the last press, a problem or not, else that the last trade may still go through. */
function ticketSays(phase: Phase, stopped: boolean, mayLand: string | null): Readonly<{ failure: string | null; cancelled: string | null }> {
  if (phase.kind !== "failed" || (phase.brings !== undefined && !stopped)) return { failure: null, cancelled: phase.kind === "signing" ? null : mayLand };
  const asks = phase.declined || phase.brings !== undefined;
  return asks ? { failure: null, cancelled: phase.message } : { failure: phase.message, cancelled: null };
}

type OrderForm = ReturnType<typeof useOrderForm>;

/**
 * What Market asks too (`useTradeQuestions`): while the wallet's last trade or order of the coin may still go through, the
 * first press only asks. A swap before the order may bring no less than the press showed: `floor`, or `brings` once the
 * form said what it is now.
 */
function useOrderQuestion({ mode, side, market, typed, form, pay, phase, submit }: Readonly<{
  mode: OrderMode; side: OrderSide; market: OrderMarket; typed: string; form: OrderForm; pay: PayCoin; phase: Phase; submit: (agreed: Agreed) => void;
}>) {
  const terms = [mode, pay.type, typed, JSON.stringify([form.limit, form.dca])];
  const brings = phase.kind === "failed" ? phase.brings : undefined;
  const floor = form.funds.swapping ? swapFloor(form.limitDraft.amount, pay, market, form.funds.feeBps) : null;
  const queries = useAppQueryClient();
  const refreshOrders = useRefreshOrders();
  const captureViewer = useCaptureViewerScope();
  const address = useActiveWallet().wallet?.address ?? null;
  const last = useOpenTrade({
    coin: market.coinType, wallet: { address }, here: true,
    look: (owner) => lookForOpenTrades({ coin: market.coinType, address: owner }, (trade) => readOpenTrade(createMainnetClient(), trade), captureViewer(), () => {}),
    onOver: () => {
      if (address) void refreshOrders(address);
      void invalidateAfter(queries, { kind: "balances" });
    },
  });
  const { question, stopped, press } = useTradeQuestions({ last, side, terms: [address, market.coinType, ...terms], fee: undefined, forgetFee() {}, changed: brings !== undefined });
  const less = stopped ? brings : undefined;
  return {
    /** The swap brings less, and that is still about the order on screen. */
    stopped,
    question: question ?? (less === undefined ? null : `Price changed. Confirm ${side}`),
    checking: last?.now === "checking" ? checkingLast(last.side) : null,
    mayLand: last?.now === "unsure" ? lastMayLand(openSide(last, side)) : null,
    press: () => {
      const agreed = press(less === undefined ? floor ?? undefined : leastAgreed(less));
      if (agreed) submit(agreed);
    },
  };
}

const suiFigure = (atoms: bigint) => Number(atoms) / 1e9;

/** What it costs, Market's own rows. */
function orderCosts(mode: OrderMode, market: OrderMarket, { funds }: OrderForm, pay: PayCoin): FormFact[] {
  const sui = (amount: string) => <CoinAmount named amount={amount} symbol="SUI" coinType={SUI_TYPE} />;
  const kept = orderNetworkFee(market, funds.swapping);
  // A DCA puts 0.05 SUI aside per trade, of which its keeper uses about a hundredth: the rest comes back when the order ends.
  // A limit order hands its 0.05 SUI whole to the keeper that fills it, and nothing comes back (`order::begin_tx`, mainnet checkpoint 358699956).
  const network = [
    { label: "Network fee", value: sui(`≈ ${suiFigure(kept)}`) },
    mode === "dca" ? { label: "Refundable gas", value: sui(`≈ ${suiFigure(funds.keeper)}`) } : { label: "Fill fee", value: sui(String(suiFigure(funds.keeper))) },
  ];
  const fee = funds.feeBps > 0 ? bpsPercent(funds.feeBps) : null;
  if (!funds.swapping) return [...(fee ? [{ label: "Blast fee", value: fee }] : []), ...network];
  // Said before the press: a cancelled order gives the quote coin back, not the coin it was paid with. Each step has its own fee.
  return [
    { label: "Swap first", value: <SwapPair pay={pay} market={market} /> },
    ...(fee ? [{ label: "Swap fee", value: fee }, { label: "Order fee", value: fee }] : []),
    ...network,
    // Two transactions keep more back than they use. A swap into SUI leaves its part in what it brings, which the order takes.
    { label: "Unused network fee", value: sameCoin(market.quoteType, SUI_TYPE) ? "Goes to your order or wallet" : "Stays in your wallet" },
  ];
}

/** The same fees as `orderCosts`, for their total. Gas that comes back is no fee; before an amount there is none to add up. */
function orderFees(mode: OrderMode, market: OrderMarket, { funds, limitDraft }: OrderForm, pay: PayCoin, usdEach: number | null): readonly TicketFee[] | null {
  if (limitDraft.amount <= 0n) return null;
  const spent = usdEach === null ? null : Number(limitDraft.amount) / 10 ** pay.decimals * usdEach;
  const share = (label: string): TicketFee => ({ label, said: bpsPercent(funds.feeBps), usd: spent === null ? null : spent * funds.feeBps / 10_000 });
  // One figure for the total; the rows of `orderCosts` name its two parts.
  const sui = suiFigure(orderNetworkFee(market, funds.swapping) + (mode === "dca" ? 0n : funds.keeper));
  const suiUsd = sameCoin(market.quoteType, SUI_TYPE) ? market.quoteUsd : sameCoin(pay.type, SUI_TYPE) ? pay.price ?? null : null;
  return [
    ...(funds.feeBps > 0 ? (funds.swapping ? ["Swap fee", "Order fee"] : ["Blast fee"]).map(share) : []),
    // The pools the swap goes through take their own, which nothing says before the press.
    ...(funds.swapping ? [{ label: "Pool fee", said: "pool fee", row: "Set by the pool", usd: null }] : []),
    { label: "Network fee", said: `${sui} SUI`, usd: suiUsd === null ? null : sui * suiUsd },
  ];
}

/** "≈ 970K JOEY", with its mark; the ticker alone while there is no figure. `exact`: the amount is known, so "≈" only when its short figure rounds it. */
function about(atoms: bigint | null, coin: Readonly<{ type: string; symbol: string; decimals: number }>, iconUrl: string | null, exact = false): ReactNode {
  const figure = atoms === null || atoms <= 0n ? null : compactFigure(String(atoms), coin.decimals);
  if (figure === null) return coin.symbol;
  const whole = exact && parseCap(figure) === Number(atoms) / 10 ** coin.decimals;
  return <CoinAmount named amount={whole ? figure : `≈ ${figure}`} symbol={coin.symbol} coinType={coin.type} iconUrl={iconUrl} />;
}

/** A market cap the order will hold to. It holds a price in the quote coin, so the cap is "≈" unless that coin is a dollar and the figure is not rounded. */
function aboutCap(market: OrderMarket, cap: number): string {
  const text = capTexts(cap, market.cap)[0]!;
  return coreCoin(market.quoteType)?.category === "Stablecoin" && parseCap(text) === cap ? text : `≈ ${text}`;
}

/**
 * What the order brings at the market cap it waits for; a stop loss adds the sale's second way out.
 * The last row says it may not fill: the market may only touch the target.
 */
function limitFacts(side: OrderSide, market: OrderMarket, { limitDraft, funds }: OrderForm, iconUrl: string | null): FormFact[] {
  const { get } = legs(market, side);
  const { amount, target, stop, stopOn, expiryMs } = limitDraft;
  const spend = funds.swapping ? swappedSpend(market, amount, funds) : amount;
  const gets = (cap: number | null) => about(limitReceive(market, side, spend, cap), get, side === "buy" ? iconUrl : null);
  const expiry = { label: "If not filled", value: readsAsSpan(expiryMs) ? `Expires in ${spanText(expiryMs)}` : "Expires" };
  return [
    ...atCap(side === "buy" ? "Buy" : "Sell", capWords(market, target, limitWay(side)), gets(target)),
    ...(stopOn ? atCap("Stop", capWords(market, stop, "below"), gets(stop)) : []),
    expiry,
  ];
}

/** "Sell at $27.4K", "20 SUI". A cap written in full, because it is that close to now, takes the row for itself. */
function atCap(verb: "Buy" | "Sell" | "Stop", cap: string, gets: ReactNode): FormFact[] {
  if (cap.length <= LONGEST_CAP) return [{ label: `${verb} at ${cap}`, value: gets }];
  return [{ label: `${verb} at`, value: cap }, { label: `${verb} brings`, value: gets }];
}

/** "≈ $1,599,900": what still leaves the row room for a figure and its coin at 264px. */
const LONGEST_CAP = 12;

const readsAsSpan = (ms: number) => ms > 0 && ms <= LONGEST_SPAN_MS;

/** "≈ $10.3K"; no figure while the target is missing or on the wrong side of now. */
function capWords(market: OrderMarket, target: number | null, way: Way): string {
  const { cap } = market;
  return target === null || (way === "below" ? target >= cap : target <= cap) ? "your target" : aboutCap(market, target);
}

/** What each trade spends and when they run. A market cap to stay within may skip any of them, so the count is then a most, and no last one is promised. */
function dcaFacts(side: OrderSide, market: OrderMarket, { dca, dcaDraft, funds }: OrderForm, iconUrl: string | null): FormFact[] {
  const { amount, trades, everyMs, limit } = dcaDraft;
  // Each trade spends the order's own coin, which is what a swap brings when the order is paid with another.
  const { pay } = legs(market, side);
  const spend = funds.swapping ? swappedSpend(market, amount, funds) : amount;
  // Null while they are being typed: the rows then say what a DCA does without a number it does not have.
  const count = trades > 1 && trades <= DCA_MAX_TRADES ? trades : null;
  const every = readsAsSpan(everyMs) ? everyMs : null;
  const each = about(spend === null || count === null ? null : spend / BigInt(count), pay, side === "sell" ? iconUrl : null, !funds.swapping);
  const bounded = limit !== null && (side === "buy" ? limit > market.cap : limit < market.cap);
  const last = count === null || every === null ? null : `In ${spanText(every * (count - 1))}`;
  return [
    // The coin is named: a DCA paid through a swap names two others.
    ...(side === "buy" ? [{ label: "Buying", value: market.symbol }, { label: "Each buy spends", value: each }] : [{ label: "Each sell", value: each }]),
    { label: "How often", value: every === null ? null : `Every ${everySpan(every)}` },
    // A market cap to stay within can skip the first trade too, so only the start is promised.
    { label: bounded ? "Starts" : `First ${side}`, value: "Now" },
    ...(bounded ? [
      { label: `Number of ${side}s`, value: `Up to ${count ?? "all"}` },
      { label: side === "buy" ? "Only below" : "Only above", value: `${aboutCap(market, limit)} market cap` },
    ] : [{ label: `Last ${side}`, value: last }]),
    ...recipientFacts(dca.recipient?.trim()),
  ];
}

/** Another wallet, in full: it is where the money goes. */
const recipientFacts = (recipient: string | undefined): FormFact[] => (recipient !== undefined && recipientBlock(recipient) === null ? [
  { label: "All proceeds go to", value: recipient, tone: "warn", wide: true },
  { label: "Once sent", value: "Cannot be reversed", tone: "warn" },
] : []);

/** "SUI → USDSUI", each coin with its mark. */
function SwapPair({ pay, market }: Readonly<{ pay: PayCoin; market: OrderMarket }>) {
  return <span className={styles.swapPair}>
    <span><CoinMark coin={{ key: pay.type, coinType: pay.type, iconUrl: pay.iconUrl ?? null, symbol: pay.symbol }} size={16} /><span>{pay.symbol}</span></span>
    →
    <span><CoinMark coin={{ key: market.quoteType, coinType: market.quoteType, iconUrl: null, symbol: market.quoteSymbol }} size={16} /><span>{market.quoteSymbol}</span></span>
  </span>;
}

/** The action's state: sign in, still reading, the step under way, or the one reason it cannot go with its fix. */
function useOrderAction(verb: string, form: OrderForm, pay: PayCoin, phase: Phase, working: string | null, onPress: () => void, terms: string): OrderTicketAction {
  const wallet = useCoinTradeWallet();
  const gate = useSignInGate();
  const lost = useLostWallet();
  const signedIn = wallet?.signedIn ?? gate.signedIn;
  const pending = wallet?.pending ?? gate.sessionPending;
  return {
    verb,
    signIn: !signedIn && !pending ? { href: gate.signInHref, onClick: gate.openSignIn } : null,
    waiting: pending || lost?.reading === true || (form.unread && !form.rereadBalance),
    working,
    block: pending ? null : lostBlock(lost) ?? actionBlock(form, pay, phase),
    onPress,
    terms,
  };
}

/** The account's wallet when it is not known, or cannot sign: still being read, or to be asked for again; null once it can. */
function useLostWallet(): Readonly<{ reading: boolean; retry: () => void }> | null {
  // An address kept through a failed read still shows, but nothing signs for it.
  const cannotSign = Boolean(useCoinTradeWallet()?.problem);
  const { wallet, isPending, refetch } = useActiveWallet();
  const asking = useIsFetching({ queryKey: useActiveWalletQuery().queryKey, exact: true }, useAppQueryClient()) > 0;
  return wallet?.address && !cannotSign ? null : { reading: isPending || asking, retry: () => void refetch() };
}

/** An order goes to the wallet it was read from, so without one the first thing to do is ask for it again. */
const lostBlock = (lost: ReturnType<typeof useLostWallet>): OrderTicketAction["block"] =>
  lost && !lost.reading ? { reason: "Wallet didn’t load. Try again", field: "amount", fix: lost.retry } : null;

function actionBlock(form: OrderForm, pay: PayCoin, phase: Phase): OrderTicketAction["block"] {
  const { funds, limitDraft, rereadBalance, setAmount } = form;
  // Any other reason about the amount would be a guess without the balance.
  if (rereadBalance && funds.swapping && funds.balance === null && limitDraft.amount > 0n) return { reason: BALANCE_FAILED, field: "amount", fix: rereadBalance };
  const block = form.block ?? (phase.kind === "failed" && phase.short ? swapShortBlock(limitDraft.amount, funds, phase.short.places) : null);
  if (!block) return null;
  const { fix } = block;
  return { ...block, fix: fix === undefined ? undefined : () => setAmount(atomsGrouped(fix, pay.decimals)) };
}

/** The pay side, as Market has it. */
function orderPay({ id, invalid, short, label, form, pay: { type, decimals, symbol }, unit, locked, usdEach }: Readonly<{
  id: string;
  /** The amount cannot go through; `short` when that is for want of balance. */
  invalid: boolean; short: boolean;
  label: string; form: OrderForm; pay: PayCoin; unit: ReactNode; locked: boolean;
  usdEach: number | null;
}>): TicketPay {
  const { amount, setAmount, share, funds: { balance, spendable } } = form;
  return {
    label, labelFor: `${id}-order-amount`, value: amount, symbol, coinType: type, dollar: dollarCoin(type), coin: unit,
    balance: balance === null ? null : <TradeBalance tone={short ? "down" : null} figure={balanceFigure(balance, decimals)} unit={symbol} />,
    amount: <TextField line aria-invalid={invalid} id={`${id}-order-amount`} value={amount} placeholder="0" inputMode="decimal" autoComplete="off"
      disabled={locked} {...decimalFieldProps(setAmount)} />,
    usd: dollarLine(form.amountAtoms, decimals, usdEach),
    presets: <AmountPresets disabled={spendable === null || locked} off={() => !spendable} selected={(percents) => typedPreset(amount, (text) => parseAtoms(text, decimals), share, percents)}
      onPick={(preset) => setAmount(preset === null ? "" : share(preset))} />,
  };
}

/** "≈ $12.00" for the amount the order would pay, as the market ticket shows it; nothing for no amount, a refused one or no price. */
function dollarLine(atoms: bigint, decimals: number, each: number | null): string | null {
  const value = human(atoms, decimals);
  if (each === null || !(value > 0)) return null;
  const dollars = value * each;
  return dollars < 0.01 ? "< $0.01" : `≈ ${usdText(dollars.toFixed(2))}`;
}

/** A cap typed either way, each figure writing the other. */
function capField(now: number, way: Way, state: Target, picks: readonly OrderChoice[], onChange: (state: Target) => void): TargetField {
  const target = targetCap(state, way, now);
  const shown = (by: Target["by"], figure: (target: number) => string) => state.by === by ? state.text : target === null ? "" : figure(target);
  return {
    cap: shown("cap", (cap) => cap.toLocaleString("en-US", cap < 100 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 0 })),
    onCap: (text) => onChange({ by: "cap", text }),
    percent: shown("percent", (cap) => percentAway(now, cap)),
    onPercent: (text) => onChange({ by: "percent", text }),
    sign: (target === null ? way === "below" : target < now) ? "−" : "+",
    picks,
    picked: picks.find(({ value }) => target !== null && target === targetCap({ by: "percent", text: value }, way, now))?.value ?? "",
  };
}

const spanField = (state: Span, onChange: (state: Span) => void): SpanField => ({
  value: state.count,
  onChange: (count) => onChange({ ...state, count }),
  units: options(UNITS),
  unit: state.unit,
  onUnit: (unit) => onChange({ ...state, unit }),
});

function limitTicket(side: OrderSide, market: OrderMarket, state: LimitState, setState: (update: (state: LimitState) => LimitState) => void): LimitTicket {
  return {
    label: side === "buy" ? "Buy when market cap falls to" : "Sell when market cap rises to",
    target: capField(market.cap, limitWay(side), state.target, LIMIT_PICKS[side], (target) => setState((current) => ({ ...current, target }))),
    stop: side === "sell" ? {
      on: state.stopOn,
      onToggle: (stopOn) => setState((current) => ({ ...current, stopOn })),
      ...capField(market.cap, "below", state.stop, STOP_PICKS, (stop) => setState((current) => ({ ...current, stop }))),
    } : null,
    expiry: spanField(state.expiry, (expiry) => setState((current) => ({ ...current, expiry }))),
  };
}

function dcaTicket(side: OrderSide, market: OrderMarket, state: DcaState, setState: (update: (state: DcaState) => DcaState) => void): DcaTicket {
  return {
    recipient: state.recipient,
    onRecipient: (recipient) => setState((current) => ({ ...current, owner: state.owner, recipient })),
    countLabel: side === "buy" ? "Buys" : "Sells",
    counts: options(TRADES),
    count: { value: state.trades, onChange: (trades) => setState((current) => ({ ...current, trades })) },
    every: spanField(state.every, (every) => setState((current) => ({ ...current, every }))),
    limitLabel: side === "buy" ? "Only below a market cap" : "Only above a market cap",
    limit: {
      on: state.capOn,
      onToggle: (capOn) => setState((current) => ({ ...current, capOn })),
      ...capField(market.cap, dcaLimitWay(side), state.cap, DCA_LIMIT_PICKS[side], (cap) => setState((current) => ({ ...current, cap }))),
    },
  };
}

/** `swapped`: the swap that pays for the order already landed, so something was sent. */
function orderFailure(error: unknown, swapped: boolean, market: OrderMarket): string {
  if (error instanceof PaySwapLessError) return `The swap now brings about ${balanceFigure(error.brings, market.quoteDecimals)}\u00a0${market.quoteSymbol}. Nothing was sent. Press again to go on.`;
  if (error instanceof OrderUncertainError || error instanceof OrderSignError || error instanceof PaySwapError) return error.message;
  if (error instanceof NotSent) return swapped ? `The swap went through, but the order was not placed. ${error.message}` : error.message;
  if (error instanceof OrderLeftError) return swapped ? "The swap went through. The order was closed before it was placed." : error.message;
  const declined = error instanceof WalletDeclinedError;
  if (swapped) return declined ? "The swap went through. You declined the order." : "The swap went through, but the order was not placed.";
  if (declined) return error.message;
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
  const ownSpendable = orderSpendable("buy", balances.quote, sameCoin(own.type, SUI_TYPE) ? keeperSui(1) : null);
  const routedDefault = useSettledPayDefault(side === "buy" ? defaultPayCoin(own.type, ownSpendable, wallet.status === "ready" ? wallet.coins : null) : undefined, editing, address);
  const chosen = side === "buy" ? orderPayChoice(own.type, picked, routedDefault.coin) : null;
  const coin: PayCoin = chosen ? { type: normalizeStructTag(chosen.coinType), symbol: chosen.symbol, decimals: chosen.decimals, iconUrl: chosen.iconUrl, price: chosen.price } : own;
  const balance = usePayBalance(coin.type);
  const picker = side === "buy" ? { selected: chosen ?? payView(own), accepted: payView(own), onPick: (next: WalletCoinView) => setPicked(next) } : null;
  // After a swap whose order failed, the quote coin is in the wallet: the next press pays with it, as if picked.
  return { coin, balance, picker, reset: () => setPicked(payView(own)) };
}

/** Reads a coin's balance as the wallet holds it now, never a kept answer, for the check right before a swap. */
function useFreshPayBalance() {
  const queries = useAppQueryClient();
  const { getAccessToken } = useSocialViewer();
  return async (address: string, coinType: string) => {
    await refreshWalletCoinBalance(queries, address, coinType);
    return walletCoinBalanceReader(queries, getAccessToken ?? (async () => null)).read(address, coinType);
  };
}

/** `atoms`: null while read. `retry`: reads again after a read that failed. */
type PayBalance = Readonly<{ atoms: bigint | null; retry: (() => void) | null }>;

/**
 * The order's two coins as the wallet holds them, and the SUI its gas needs. The quote coin and SUI are read from the wallet
 * itself: a page can open without the wallet's coins. The page's own figure covers the wait.
 */
function useHeldCoins(market: OrderMarket, side: OrderSide, listed: Balances | null): Balances {
  const paysSui = sameCoin(market.quoteType, SUI_TYPE);
  const read = usePayBalance(market.quoteType, side === "buy" || paysSui);
  const gas = usePayBalance(SUI_TYPE);
  const quote = read.atoms ?? listed?.quote ?? null;
  return { quote, meme: listed?.meme ?? null, sui: gas.atoms ?? (paysSui ? quote : null) };
}

/** The wallet’s balance of a coin the order spends. */
function usePayBalance(coinType: string, wanted = true): PayBalance {
  const address = useActiveWallet().wallet?.address ?? null;
  const read = useWalletCoinBalance(address, coinType, wanted);
  if (read.status === "unavailable") return { atoms: null, retry: read.retrying ? null : read.retry };
  // While it is read again the last figure stays up, so nothing on the ticket comes and goes; a swap reads its balance afresh before it spends.
  return { atoms: read.status === "loading" ? read.lastAtoms ?? null : read.atoms, retry: null };
}
