"use client";

import { useTradeSideRequest } from "#web/components/social/coins/coin-trade-visibility.ts";
import { useOrderTabs } from "./orders/OrderModeTabs.tsx";
import { OrderHost } from "./orders/OrderHost.tsx";
import { quoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import { usdText } from "#web/components/social/coins/swap-model.ts";
import { CoinTradeCard, SlippageChoices, TradeBalance, TradeDock, TradeCoin, TradePair, TradePanel } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { useMarketFigures } from "./orders/order-store.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";

import clsx from "clsx";
import { useId, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";

import { checkingLast, formNotice, lastMayLand } from "#web/components/social/trade/trade-settlement.ts";
import { WAITING } from "#web/components/social/trade/trade-ticket.ts";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { pickedTradePreset, tradePresetAmount } from "./trade-display.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import type { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";

import type { ActionState } from "../transaction/action-machine";
import type { ActionController } from "../transaction/controller";
import { useLaunchpadSigners } from "../transaction/LaunchpadSignerProvider";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { amtExact } from "@blast/core/web/exact-amount.ts";
import { balanceFigure } from "#web/lib/market-format.ts";
import swapStyles from "#web/components/social/coins/coins.module.css";
import { parseFormattedAtomic, parseTradeAmount } from "./amount";
import type { TradeDirection } from "./curve-adapter";
import { unresolvedTrade } from "./curve-trade-provider-model";
import { openSide } from "./open-trade";
import { useTradeQuestions, type LastTrade } from "./use-open-trade";
import { useConfirmedBondPreview, usePublishBondPreview } from "./BondPreview.tsx";
import type { IndicativeEstimate } from "./curve-trade-rail-model";
import type { QuoteAsset } from "./quote-asset";
import { askedMaxFee, curveQuoteRows, curveRate, quoteSymbol, walletMaxFee } from "./curve-quote-rows.ts";
import { useCoinTradeWallet } from "./CoinTradeSignerProvider";
import { useOpenSignIn } from "#web/components/social/SignInGate.tsx";
import type { CurvePayment } from "./CurvePayment";
import { curveBlock, stepBlock } from "./curve-trade-block";
import styles from "./coin-trade.module.css";
import { atomsGrouped } from "@blast/core/web/format.ts";

type TradeInput = Readonly<{
  amount: string;
  slippageBps: bigint;
  direction: TradeDirection;
  minimumOut?: bigint;
  maxFeeMist?: bigint;
}>;
/** The traded coin: its picture comes from `iconUrl`, or its generated mark from `coinType`. */
type Asset = Readonly<{ symbol: string; decimals: number; quote: QuoteAsset; coinType?: string; iconUrl?: string | null }>;
/** The traded coin as the page already knows it, shown before the route read lands. */
export type KnownCoin = Readonly<{ symbol: string | null; coinType: string; iconUrl: string | null }>;
type UnitCoin = Parameters<typeof CoinIdentity>[0]["coin"];
type Session<Input> = Readonly<{
  controllers: Readonly<Record<TradeDirection, ActionController<Input>>>;
  direction: TradeDirection;
  setDirection(direction: TradeDirection): void;
  balances: Readonly<{ quote: bigint; meme: bigint }> | null;
  balancesPending?: boolean;
  refresh(): void;
  /** Reads the balances alone, in place: the number on screen stays until the new one lands. */
  rereadBalances(): void;
  lastTrade?: LastTrade | null;
  launchId?: string;
}>;

function quoteCoin(quote: QuoteAsset): UnitCoin {
  const symbol = quoteSymbol(quote);
  const key =
    quote.symbol === "SUI"
      ? "sui"
      : quote.symbol === "USDC"
        ? "usdc"
        : quote.coinType;
  return { key, coinType: quote.coinType, round: true, symbol, name: symbol, iconUrl: quote.iconUrl };
}

/** The read asset wins; until it lands, the page's own coin keeps the fields and the action named. */
function tradedCoin(asset: Asset | null, known: KnownCoin | null | undefined): UnitCoin | null {
  const symbol = asset?.symbol ?? known?.symbol;
  if (!symbol) return null;
  const coinType = asset?.coinType ?? known?.coinType;
  return { key: coinType ?? symbol, coinType, round: false, symbol, name: symbol, iconUrl: asset?.iconUrl ?? known?.iconUrl ?? null };
}

function amountView<Input extends TradeInput>(
  session: Session<Input>,
  state: ActionState<Input>,
  asset: Asset | null,
  payBalance?: CurvePayment["payBalance"],
) {
  const buying = session.direction === "buy";
  const paying = payingCoin(session, asset, buying, buying ? payBalance : undefined);
  const { decimals, balance, balancesPending, payUnit } = paying;
  const parsed =
    decimals === null ? null : parseTradeAmount(state.input.amount, decimals);
  const displayedBalance = balanceDisplay(balance, decimals);
  /*
   * More than the wallet holds. `parseTradeAmount` refuses shapes (malformed, precision, overflow) and
   * knows nothing of a balance. `balance` is already the right side of the market here (the quote coin
   * when buying, the coin itself when selling), so one comparison covers both directions.
   *
   * A balance that is unknown or still arriving is NOT over: `balance ?? 0n` would make every amount over
   * before the read lands. `balancesPending` is belt-and-braces: both providers null `balances` while a
   * read is out.
   *
   * Only while editing. The preflight re-reads the balance and passes before `review`, so from there on
   * (connecting, signing, reconciling) the chain has already contradicted this number.
   */
  const over =
    state.phase === "editing" && parsed?.ok === true && balance !== null && !balancesPending
    && parsed.atomic > balance;
  const refusal = parsed && !parsed.ok ? parsed.reason : null;
  const invalid = over || (refusal !== null && refusal !== "empty");
  const editable = [
    "editing",
    "review",
    "blocked",
    "failed",
    "rejected",
    "succeeded",
  ].includes(state.phase);
  return { buying, refusal, over, invalid, unit: payUnit, balance, decimals, ...displayedBalance, balancesPending, editable };
}

/**
 * The coin the trader is actually spending, and what we know of it: a buy pays the quote coin, or
 * a routed coin when one is chosen; a sell pays the coin itself. One place decides, so the parse,
 * the balance, the comparison and the message can never drift onto different sides of the market.
 */
function payingCoin<Input extends TradeInput>(
  session: Session<Input>,
  asset: Asset | null,
  buying: boolean,
  payment: CurvePayment["payBalance"],
) {
  const side = asset === null ? null : buying ? asset.quote : asset;
  /* The displayed ticker, not the raw one: the balance line beside it goes through `coinDisplay`,
     and a rail that says "Balance: 2 TSUI" must not then say "Not enough TEST_SUI". */
  const payUnit = side === null
    ? null
    : buying && "coinType" in side && typeof side.coinType === "string"
      ? coinDisplay(side.coinType, side.symbol, side.symbol).symbol
      : side.symbol;
  const direct = buying ? session.balances?.quote : session.balances?.meme;
  if (payment === undefined) {
    return {
      decimals: side?.decimals ?? null,
      balance: direct ?? null,
      balancesPending: session.balancesPending === true,
      payUnit,
    };
  }
  return {
    decimals: side?.decimals ?? null,
    balance: payment.status === "ready" ? payment.atoms : null,
    balancesPending: payment.status === "loading",
    payUnit,
  };
}

function balanceDisplay(balance: bigint | null, decimals: number | null) {
  if (balance === null || decimals === null) return { balanceText: null, balanceShort: null };
  return { balanceText: atomsGrouped(balance, decimals), balanceShort: balanceFigure(balance, decimals) };
}

/** The coin each field names: a buy pays the quote and gets the traded coin; a sell the other way round. */
function railUnits(direction: TradeDirection, amountAsset: Asset | null, asset: Asset | null, traded: ReturnType<typeof tradedCoin>) {
  if (direction === "buy") return { pay: amountAsset && quoteCoin(amountAsset.quote), receive: traded };
  return { pay: traded, receive: asset && quoteCoin(asset.quote) };
}

/** The side on screen, and the side of a sent trade with no known result yet, which holds both. */
function useSides<Input extends TradeInput>({ controllers, direction, setDirection, lastTrade }: Session<Input>) {
  const buy = useSyncExternalStore(controllers.buy.subscribe, controllers.buy.getState, controllers.buy.getState);
  const sell = useSyncExternalStore(controllers.sell.subscribe, controllers.sell.getState, controllers.sell.getState);
  const sent = unresolvedTrade({ buy, sell })?.direction ?? null;
  // Its answer got lost, and Sui itself is asked.
  const unresolved = sent ?? (lastTrade?.now === "checking" ? lastTrade.side : null);
  useTradeSideRequest(side => {
    if (sent === null && direction !== side) setDirection(side);
  });
  const state = { buy, sell }[direction];
  // The other side's press holds the order types too, unless it only waits for a choice of wallet.
  const other = { buy: sell, sell: buy }[direction].phase;
  return { state, unresolved, underWay: UNDER_WAY.has(state.phase) || (other !== "choosing-signer" && UNDER_WAY.has(other)) };
}

export function TradeRail<Input extends TradeInput>({
  session,
  asset,
  ready,
  reading,
  problem,
  estimate,
  payment,
  coin,
  live,
}: Readonly<{
  /** What keeps the price current, mounted while the market ticket is the one shown. */
  live?: ReactNode;
  /** The traded coin as the page knows it, so its mark and ticker show before the route read. */
  coin?: KnownCoin | null;
  payment: CurvePayment;
  session: Session<Input>;
  asset: Asset | null;
  ready: boolean;
  reading: boolean;
  problem: string | null;
  estimate?: (
    input: Input,
    direction: TradeDirection,
  ) => IndicativeEstimate | null;
}>) {
  const id = useId();
  const amountRef = useRef<HTMLInputElement>(null);
  const { direction } = session;
  const controller = session.controllers[direction];
  const { state, unresolved, underWay } = useSides(session);
  const amountAsset = payment.payAsset ?? asset;
  const amount = amountView(session, state, amountAsset, payment.payBalance);
  const phone = usePhoneLayout();
  const pinned = dockTradePhase(state.phase);
  // On a phone both sides dock the action on the sheet's bottom edge, so switching sides never moves it.
  const docked = phone && pinned;
  const preview = estimate?.(state.input, direction);
  const shownEstimate = reviewedEstimate(state) ?? preview;
  const received = receiveAmount(shownEstimate, asset, direction);
  const traded = tradedCoin(asset, coin);
  const units = railUnits(direction, amountAsset, asset, traded);
  const rate = curveRate(state.input.amount, amountAsset, asset, direction, received, shownEstimate?.refund);
  const payable = ready && payment.ready && amount.refusal === null && unresolved === null;
  const tradable = payable && preview?.minimumAtomic !== undefined;
  usePublishBondPreview(shownEstimate?.bond, tradable, state.phase);
  const bonded = useConfirmedBondPreview(shownEstimate?.bond);
  const orders = useOrderTabs(asset, coin, direction, session.setDirection, underWay);
  const figures = useMarketFigures(asset?.coinType ?? coin?.coinType);
  const action = useCurveAction({
    state, controller,
    side: direction, unresolved, lastTrade: session.lastTrade,
    conditions: { reading, problem, open: ready, payment: payment.block, amount, unpriced: payable && !tradable },
    paths: { toAmount: () => amountRef.current?.focus(), refresh: session.refresh, rereadBalances: () => { session.rereadBalances(); payment.reread?.(); } },
    label: curveLabel(direction, state.input.amount, asset, received, traded?.symbol),
    ready: tradable, waitsFor: waitsFor(reading, payment), minimumOut: preview?.minimumAtomic, terms: [orders.mode, amountAsset?.quote.coinType],
  });
  const rows = curveQuoteRows({
    estimate: shownEstimate, asset, direction, rate, slippageBps: state.input.slippageBps, signers: useLaunchpadSigners(), maxFeeMist: walletMaxFee(state),
    priceChanged: state.phase === "review", bonded, payment: payment.details,
  });
  const usd = railUsd(figures, asset, direction, state.input.amount, received, amountAsset);
  return (
    <CoinTradeCard id={id} side={orders.side} sideLocked={orders.locked} onSide={session.setDirection} modes={orders.tabs} className={clsx(styles.rail, swapStyles.swapDialog)}
      data-coin-trade="blast_curve" data-trade-dock={docked || undefined}>
      <OrderHost orders={orders} id={id} coin={traded} balances={session.balances} docked={phone} launchId={session.launchId}>
      <div
        id={`${id}-panel-${direction}`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${direction}`}
      >
        {live}
        <TransactionForm aria-label={direction === "buy" ? "Buy" : "Sell"} inputs={<TradePair>
          <CurvePay id={id} inputRef={amountRef} amount={amount} amountAsset={amountAsset} state={state} controller={controller} ready={ready}
            coin={payment.control ?? <FixedCoin coin={units.pay} />} usd={usd.pay} />
          <TradeReceive id={id} asset={asset} unit={units.receive} received={received} buying={amount.buying} balances={session.balances} pending={session.balancesPending === true} usd={usd.receive} />
        </TradePair>}
          {...quoteRows(rows, <SlippageChoices bps={Number(state.input.slippageBps)} disabled={!amount.editable} onChange={(slippageBps) => controller.edit({ ...state.input, slippageBps: BigInt(slippageBps) })} />)}
          waiting={reading} locked={!amount.editable} {...curveMessage(state, direction, problem ?? payment.notice, session.lastTrade)} {...action}
          dock={(end) => <TradeFooter docked={docked} pinned={pinned}>{end}</TradeFooter>} />
      </div>
      </OrderHost>
    </CoinTradeCard>
  );
}

/** What you pay or sell: the typed amount, its balance, its coin and presets. */
function CurvePay<Input extends TradeInput>({ id, inputRef, amount, amountAsset, state, controller, ready, coin, usd }: Readonly<{
  id: string; inputRef: RefObject<HTMLInputElement | null>; amount: ReturnType<typeof amountView>; amountAsset: Asset | null; state: ActionState<Input>; controller: ActionController<Input>;
  ready: boolean; coin: ReactNode; usd: string | null;
}>) {
  return <TradePanel kind="pay" label={amount.buying ? "You pay" : "You sell"} labelFor={`${id}-amount`} value={state.input.amount}
    balance={<AmountHelp id={`${id}-help`} amount={amount} asset={amountAsset} />}
    amount={<TextField
      line
      ref={inputRef}
      id={`${id}-amount`}
      value={state.input.amount}
      placeholder="0"
      inputMode="decimal"
      autoComplete="off"
      disabled={!amount.editable || !ready}
      aria-invalid={amount.invalid}
      aria-describedby={`${id}-help`}
      {...decimalFieldProps((next) => controller.edit({ ...state.input, amount: next }))}
    />}
    coin={coin}
    usd={usd}
    presets={<TradeAmountPresets ready={ready} amount={amount} state={state} controller={controller} />} />;
}

function TradeFooter({ docked, pinned, children }: Readonly<{ docked: boolean; pinned?: boolean; children: ReactNode }>) {
  return <TradeDock docked={docked} pinned={pinned}>{children}</TradeDock>;
}

/** A press that is being checked, signed or sent. */
const UNDER_WAY: ReadonlySet<ActionState<unknown>["phase"]> = new Set(["choosing-signer", "connecting", "preflighting", "signing", "reconciling"]);

function dockTradePhase(phase: ActionState<unknown>["phase"]) {
  return phase !== "review" && phase !== "choosing-signer";
}

/** A side's coin the trade fixes (the coin itself, a curve's payout): the picker's footprint without its chevron. */
function FixedCoin({ coin }: Readonly<{ coin: UnitCoin | null }>) {
  return coin ? <TradeCoin coin={coin} /> : null;
}

/** What you get: the estimate, its coin, and the wallet's balance of that coin, read like the pay side. */
function TradeReceive({ id, asset, unit, received, buying, balances, pending, usd }: Readonly<{
  id: string; asset: Asset | null; unit: UnitCoin | null; received: bigint | null; buying: boolean;
  balances: Readonly<{ quote: bigint; meme: bigint }> | null; pending: boolean; usd: string | null;
}>) {
  const decimals = (buying ? asset?.decimals : asset?.quote.decimals) ?? 0;
  const receivedText = received === null ? "0" : amtExact({ n: received, scale: decimals });
  const held = buying ? balances?.meme : balances?.quote;
  const balance = held === undefined || asset === null
    ? <TradeBalance id={`${id}-receive-balance`} pending={pending} />
    : <TradeBalance id={`${id}-receive-balance`} figure={<CopyValue label="balance" value={`${atomsGrouped(held, decimals)} ${unit?.symbol ?? ""}`.trim()}>{balanceFigure(held, decimals)}</CopyValue>} unit={unit?.symbol} />;
  return (
    <TradePanel kind="receive" label="You get" value={receivedText} muted={received === null} balance={balance} coin={<FixedCoin coin={unit} />} usd={usd} />
  );
}

/** Dollar lines from the page's live figures: a quote amount at the quote's price, the coin at its own. */
function railUsd(figures: ReturnType<typeof useMarketFigures>, asset: Asset | null, direction: TradeDirection, typed: string, received: bigint | null, amountAsset: Asset | null) {
  const none = { pay: null, receive: null };
  if (!figures || figures.quoteUsd === null || !asset || !sameQuote(figures.quote.coinType, asset.quote.coinType)) return none;
  const quoteUsd = figures.quoteUsd;
  const coinUsd = figures.quotePerToken * quoteUsd;
  const dollars = (atoms: bigint | null, decimals: number, each: number) => {
    if (atoms === null || atoms === 0n) return null;
    const value = Number(atoms) / 10 ** decimals * each;
    return value < 0.01 ? "< $0.01" : `≈ ${usdText(value.toFixed(2))}`;
  };
  const buying = direction === "buy";
  // A routed payment (USDC into a SUI curve) has no price here: its line stays blank.
  const routed = buying && amountAsset !== null && amountAsset.quote.coinType !== asset.quote.coinType;
  const typedAtoms = parseTradeAmount(typed, buying ? asset.quote.decimals : asset.decimals);
  const paid = typedAtoms.ok ? typedAtoms.atomic : null;
  return {
    pay: routed ? null : buying ? dollars(paid, asset.quote.decimals, quoteUsd) : dollars(paid, asset.decimals, coinUsd),
    receive: buying ? dollars(received, asset.decimals, coinUsd) : dollars(received, asset.quote.decimals, quoteUsd),
  };
}

function sameQuote(a: string, b: string) {
  return a.replace(/^0x0+/, "0x") === b.replace(/^0x0+/, "0x");
}

function TradeAmountPresets<Input extends TradeInput>({ ready, amount, state, controller }: Readonly<{
  ready: boolean;
  amount: ReturnType<typeof amountView>;
  state: ActionState<Input>;
  controller: ActionController<Input>;
}>) {
  return <AmountPresets
    selected={(percents) => pickedTradePreset(state.input.amount, amount.balance, amount.decimals, percents)}
    disabled={!ready || !amount.editable || amount.balance === null} off={() => !amount.balance} onPick={(preset) => {
    if (amount.balance === null || amount.decimals === null) return;
    controller.edit({ ...state.input, amount: tradePresetAmount(preset, amount.balance, amount.decimals) });
  }} />;
}

/** The pay side's balance: the ceiling, exact on tap, red when it does not cover the amount; else why there is none. */
function AmountHelp({ id, amount, asset }: Readonly<{
  id: string; amount: ReturnType<typeof amountView>; asset: Asset | null;
}>) {
  const wallet = useCoinTradeWallet();
  if (amount.balanceText === null) {
    if (wallet?.pending || amount.balancesPending) return <TradeBalance id={id} pending />;
    return <TradeBalance id={id}>{missingBalanceHelp(wallet)}</TradeBalance>;
  }
  const ticker = amount.buying ? asset?.quote.symbol : asset?.symbol;
  const exact = [amount.balanceText, ticker].filter(Boolean).join(" ");
  const displayTicker = amount.buying && asset ? coinDisplay(asset.quote.coinType, asset.quote.symbol, asset.quote.symbol).symbol : ticker;
  return <TradeBalance id={id} tone={amount.over ? "down" : null} unit={displayTicker}
    figure={<CopyValue label="balance" value={exact}>{amount.balanceShort}</CopyValue>} />;
}

function missingBalanceHelp(wallet: ReturnType<typeof useCoinTradeWallet>) {
  if (wallet?.problem || wallet?.identity) return "Balance is unavailable.";
  return wallet ? "Sign in to see your balance" : "Connect a wallet to see your balance";
}

function reviewedEstimate<Input>(state: ActionState<Input>): IndicativeEstimate | null {
  if (state.phase !== "review") return null;
  const facts = Object.fromEntries(state.review.facts.map((fact) => [fact.key, fact.value]));
  return {
    receive: facts["meme-out"] ?? facts["quote-out"] ?? "Unavailable",
    minimum: facts["minimum-out"] ?? "Unavailable",
    detail: facts.fees,
    refund: facts.refund,
    burn: facts.burn,
    burnRate: facts["burn-rate"],
  };
}

/** Display-only parsing of the SDK estimate or fresh review's already formatted amount. */
function receiveAmount(preview: IndicativeEstimate | null | undefined, asset: Asset | null, direction: TradeDirection): bigint | null {
  if (!preview || !asset) return null;
  const symbol = direction === "buy" ? asset.symbol : asset.quote.symbol;
  if (!preview.receive.endsWith(` ${symbol}`)) return null;
  return parseFormattedAtomic(preview.receive.slice(0, -(symbol.length + 1)), direction === "buy" ? asset.decimals : asset.quote.decimals);
}

function curveLabel(direction: TradeDirection, input: string, asset: Asset | null, received: bigint | null, symbol?: string): string {
  const verb = direction === "buy" ? "Buy" : "Sell";
  if (!asset) return symbol ? `${verb} ${symbol}` : verb;
  const sold = parseTradeAmount(input, asset.decimals);
  const atoms = direction === "buy" ? received : sold.ok ? sold.atomic : null;
  return `${verb} ${atoms === null ? "" : `${amtExact({ n: atoms, scale: asset.decimals })} `}${asset.symbol}`;
}

/** What the button says while a started trade runs, or while the `unresolved` one is looked for; null in every other step. */
function workingWords<Input>(state: ActionState<Input>, direction: TradeDirection, unresolved: TradeDirection | null): string | null {
  if (unresolved !== null) return checkingLast(unresolved);
  switch (state.phase) {
    case "connecting":
      return "Connecting wallet…";
    case "signing":
      if (state.review.signer.kind === "wallet") return "Confirm in your wallet…";
      return RUNNING[direction];
    case "preflighting":
    case "reconciling":
      return RUNNING[direction];
    default:
      return null;
  }
}

const RUNNING = { buy: "Buying…", sell: "Selling…" } as const;

function waitsFor(reading: boolean, { payBalance }: CurvePayment): string {
  if (reading) return "Reading the coin";
  return payBalance?.status === "loading" ? WAITING.balance : WAITING.price;
}

/** A question comes first: its one press answers what changed too. */
function curveVerb(question: string | null, reviewing: boolean, side: TradeDirection, label: string): string {
  if (question !== null) return question;
  return reviewing ? `Trade updated. Confirm ${side}` : label;
}

/** The one button of a curve trade: it stays in place through every step. */
function useCurveAction<Input extends TradeInput>({ state, controller, side, unresolved, lastTrade, conditions, paths, label, ready, waitsFor, minimumOut, terms }: Readonly<{
  state: ActionState<Input>;
  controller: ActionController<Input>;
  side: TradeDirection;
  /** The side of a sent trade with no known result yet. */
  unresolved: TradeDirection | null;
  lastTrade: LastTrade | null | undefined;
  conditions: Omit<Parameters<typeof curveBlock>[0], "wallet">;
  paths: Parameters<typeof curveBlock>[1];
  label: string;
  /** The amount has a price and nothing is still being read. */
  ready: boolean;
  /** What it waits for until then, read out. */
  waitsFor: string;
  minimumOut?: bigint;
  /** The order type and the coin that pays. */
  terms: readonly (string | undefined)[];
}>): Readonly<{ action: MainActionProps | Readonly<{ link: ReactNode }>; second?: ReactNode }> {
  const wallet = useCoinTradeWallet();
  const openSignIn = useOpenSignIn();
  const questions = useTradeQuestions({
    last: lastTrade ?? null, side, changed: state.phase === "review", fee: askedMaxFee(state), forgetFee: () => controller.edit({ ...state.input, minimumOut: undefined, maxFeeMist: undefined, beside: undefined }),
    terms: [wallet?.identity, ...terms, state.input.amount, state.input.slippageBps.toString()],
  });
  const choosing = state.phase === "choosing-signer";
  // A sent trade with no known result stops both sides, so the button that says so takes the place of the wallets.
  if (choosing && unresolved === null) return { action: { link: <SignerChoice controller={controller} /> } };
  const reviewing = state.phase === "review";
  const trade = () => {
    const agreed = questions.press(minimumOut);
    if (agreed === null) return;
    if (state.phase === "review") return controller.approve(state.review.id);
    controller.edit({ ...state.input, ...agreed });
    controller.submit({ confirmInWallet: true });
  };
  const visitor = wallet !== null && !wallet.signedIn && !wallet.pending;
  const verb = curveVerb(questions.question, reviewing, side, label);
  return {
    action: {
      verb: visitor ? "Sign in" : verb, onPress: visitor ? openSignIn : trade, buys: !visitor && side === "buy",
      block: stepBlock(state, conditions.amount.unit, controller, paths) ?? curveBlock({ ...conditions, wallet }, paths),
      waiting: wallet?.pending ? WAITING.session : !ready && !visitor && waitsFor,
      working: workingWords(state, side, unresolved),
    },
    second: choosing || reviewing ? <KitButton variant="text" onClick={controller.cancel}>Cancel</KitButton> : null,
  };
}

/** What the last press came to, else `problem`, which kept the coin from being read. Why the button is off stands on the button. */
function curveMessage<Input extends TradeInput>(state: ActionState<Input>, direction: TradeDirection, problem: string | null, lastTrade: LastTrade | null | undefined): Readonly<{ error?: string | null; notice?: ReactNode }> {
  switch (state.phase) {
    case "succeeded":
      return { notice: <>{{ buy: "Buy", sell: "Sell" }[direction]} confirmed. {state.explorerUrl ? <TransactionLink href={state.explorerUrl} /> : null}</> };
    // The button says that it is looked for.
    case "ambiguous":
    case "review":
      return {};
    // A no in the wallet is a cancel, not a failure.
    case "rejected":
      return { notice: state.message };
    case "blocked":
      return askedMaxFee(state) !== undefined ? { notice: state.block.message } : { error: state.block.message };
    case "editing": {
      const error = formNotice(state.notice, lastTrade ?? null) ?? problem;
      return error === null && lastTrade?.now === "unsure" ? { notice: lastMayLand(openSide(lastTrade, direction)) } : { error };
    }
    default:
      return { error: state.phase === "failed" ? state.message : problem };
  }
}

function SignerChoice<Input>({ controller }: Readonly<{ controller: ActionController<Input> }>) {
  const signers = useLaunchpadSigners();
  return <div className={styles.actions}>
    {signers.kinds.map((kind) => <KitButton key={kind} size="xl" onClick={() => controller.chooseSigner(kind)}>
      {kind === "privy" ? "Continue with Blast wallet" : "Connect Sui wallet"}
    </KitButton>)}
    <KitButton variant="text" onClick={controller.cancel}>Cancel</KitButton>
  </div>;
}
