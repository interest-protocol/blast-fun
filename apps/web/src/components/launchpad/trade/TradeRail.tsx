"use client";

import { useTradeSideRequest } from "#web/components/social/coins/coin-trade-visibility.ts";
import { useOrderTabs } from "./orders/OrderModeTabs.tsx";
import { useOrderTicket } from "./orders/use-order-ticket.tsx";
import { OrderTicket } from "#web/components/blast-ui/blocks/coin/OrderTicket.tsx";
import { CoinQuote, type QuoteExtra, type QuoteFacts } from "#web/components/blast-ui/blocks/coin/CoinQuote.tsx";
import { usdText } from "#web/components/social/coins/swap-model.ts";
import { blastPaysGas } from "../transaction/signer.ts";
import { CoinTradeCard, SlippageChoices, TradeBalance, TradeDock, TradeCoin, TradePair, TradePanel } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { useMarketFigures } from "./orders/order-store.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";

import clsx from "clsx";
import { useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";

import { WAITING } from "#web/components/social/trade/trade-ticket.ts";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { compactTradeText, pickedTradePreset, tradePresetAmount } from "./trade-display.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import type { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";

import type { ActionState } from "../transaction/action-machine";
import type { ActionController } from "../transaction/controller";
import { useLaunchpadSigners } from "../transaction/LaunchpadSignerProvider";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { ratioText } from "#web/components/social/coins/swap-model.ts";
import { amtExact } from "@blast/core/web/exact-amount.ts";
import { balanceFigure } from "#web/lib/market-format.ts";
import swapStyles from "#web/components/social/coins/coins.module.css";
import { parseFormattedAtomic, parseTradeAmount } from "./amount";
import type { TradeDirection } from "./curve-adapter";
import { unresolvedTrade } from "./curve-trade-provider-model";
import { useConfirmedBondPreview, usePublishBondPreview } from "./BondPreview.tsx";
import type { IndicativeEstimate } from "./curve-trade-rail-model";
import type { QuoteAsset } from "./quote-asset";
import { useCoinTradeWallet } from "./CoinTradeSignerProvider";
import { useOpenSignIn } from "#web/components/social/SignInGate.tsx";
import type { CurvePayment } from "./CurvePayment";
import { curveBlock, stepBlock } from "./curve-trade-block";
import styles from "./coin-trade.module.css";
import { atomsGrouped } from "@blast/core/web/format.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";

type TradeInput = Readonly<{
  amount: string;
  slippageBps: bigint;
  direction: TradeDirection;
  minimumOut?: bigint;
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
}>;

function quoteCoin(quote: QuoteAsset): UnitCoin {
  const symbol = coinDisplay(quote.coinType, quote.symbol, quote.symbol).symbol;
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

/** Replace amount units only: a quote symbol inside a meme name is not a quote. */
function quoteUnitPosition(text: string, asset: Asset | null): number {
  if (!asset || asset.symbol === asset.quote.symbol) return -1;
  let position = text.indexOf(asset.quote.symbol);
  while (position >= 0) {
    const before = text.slice(0, position);
    const after = text.slice(position + asset.quote.symbol.length);
    if (/(?:^|\s)[\d.,₀-₉]+\s+$/.test(before) && /^(?:$|[\s,;)])/.test(after))
      return position;
    position = text.indexOf(
      asset.quote.symbol,
      position + asset.quote.symbol.length,
    );
  }
  return -1;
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
type OrderPanelProps = Omit<Parameters<typeof useOrderTicket>[0], "mode" | "market" | "side" | "placing"> & Readonly<{ phone: boolean }>;

/** Limit or DCA in place of the market ticket (`children`), keyed by mode and side so each starts fresh. */
function OrderSwitch({ orders, children, ...panel }: OrderPanelProps & Readonly<{ orders: ReturnType<typeof useOrderTabs>; children: ReactNode }>) {
  if (orders.mode === "market" || !orders.market) return children;
  const { mode, side, market, placing } = orders;
  return <div id={`${panel.id}-panel-${side}`} role="tabpanel" aria-labelledby={`${panel.id}-tab-${side}`}>
    <OrderPanel key={`${mode}:${side}`} {...panel} mode={mode} side={side} market={market} placing={placing} />
  </div>;
}

function OrderPanel({ phone, ...props }: Parameters<typeof useOrderTicket>[0] & Readonly<{ phone: boolean }>) {
  return <OrderTicket {...useOrderTicket(props)} dock={(action) => <TradeFooter docked={phone}>{action}</TradeFooter>} />;
}

function railUnits(direction: TradeDirection, amountAsset: Asset | null, asset: Asset | null, traded: ReturnType<typeof tradedCoin>) {
  const iconUrl = traded?.iconUrl ?? null;
  if (direction === "buy") return { pay: amountAsset && quoteCoin(amountAsset.quote), receive: traded, iconUrl };
  return { pay: traded, receive: asset && quoteCoin(asset.quote), iconUrl };
}

/** The side on screen, and the one whose sent trade has no known result yet, which stays in front. */
function useSides<Input extends TradeInput>({ controllers, direction, setDirection }: Session<Input>) {
  const buy = useSyncExternalStore(controllers.buy.subscribe, controllers.buy.getState, controllers.buy.getState);
  const sell = useSyncExternalStore(controllers.sell.subscribe, controllers.sell.getState, controllers.sell.getState);
  const unresolved = unresolvedTrade({ buy, sell })?.direction ?? null;
  useTradeSideRequest(side => {
    if (unresolved === null && direction !== side) setDirection(side);
  });
  return { state: { buy, sell }[direction], unresolved };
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
}: Readonly<{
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
  const { state, unresolved } = useSides(session);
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
  const rate = curveRate(state.input.amount, amountAsset, asset, direction, received);
  const payable = ready && payment.ready && amount.refusal === null && unresolved === null;
  const tradable = payable && preview?.minimumAtomic !== undefined;
  usePublishBondPreview(shownEstimate?.bond, tradable, state.phase);
  const bonded = useConfirmedBondPreview(shownEstimate?.bond);
  const orders = useOrderTabs(asset, coin, direction, session.setDirection);
  const figures = useMarketFigures(asset?.coinType ?? coin?.coinType);
  const usd = railUsd(figures, asset, direction, state.input.amount, received, amountAsset);
  return (
    <CoinTradeCard id={id} side={orders.side} sideLocked={orders.locked} onSide={session.setDirection} modes={orders.tabs} className={clsx(styles.rail, swapStyles.swapDialog)}
      data-coin-trade="blast_curve" data-trade-dock={docked || undefined}>
      <OrderSwitch orders={orders} id={id} balances={session.balances} phone={phone}
        payUnit={<FixedCoin coin={traded} />} iconUrl={units.iconUrl}>
      <div
        id={`${id}-panel-${direction}`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${direction}`}
        className={swapStyles.tradeBody}
      >
        <TradePair>
          <CurvePay id={id} inputRef={amountRef} amount={amount} amountAsset={amountAsset} state={state} controller={controller} ready={ready}
            coin={payment.control ?? <FixedCoin coin={units.pay} />} usd={usd.pay} />
          <TradeReceive id={id} asset={asset} unit={units.receive} received={received} buying={amount.buying} balances={session.balances} pending={session.balancesPending === true} usd={usd.receive} />
        </TradePair>
        <CurveCosts id={id} estimate={shownEstimate} asset={asset} direction={direction} rate={rate} state={state}
          controller={controller} editable={amount.editable} bonded={bonded} note={payment.details}>
          <TradeFooter docked={docked} pinned={pinned}>
            <div className={clsx(styles.actions, styles.curveActions)}>
              <CurveTradeFeedback state={state} direction={direction} line={problem ?? payment.notice} />
              <CurveTradeButton state={state} controller={controller}
                conditions={{ side: direction, unresolved, reading, problem, open: ready, payment: payment.block, amount, unpriced: payable && !tradable }}
                paths={{ toAmount: () => amountRef.current?.focus(), openSide: session.setDirection, refresh: session.refresh, rereadBalances: () => { session.rereadBalances(); payment.reread?.(); } }}
                label={curveLabel(direction, state.input.amount, asset, received, traded?.symbol)}
                ready={tradable} waitsFor={waitsFor(reading, payment)} minimumOut={preview?.minimumAtomic} />
            </div>
          </TradeFooter>
        </CurveCosts>
      </div>
      </OrderSwitch>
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

/** The curve's three cost rows, Trade details with its own facts and max slippage, then the action. */
function CurveCosts<Input extends TradeInput>({ id, estimate, asset, direction, rate, state, controller, editable, bonded, note, children }: Readonly<{
  id: string; estimate: IndicativeEstimate | null | undefined; asset: Asset | null; direction: TradeDirection; rate: string | null;
  state: ActionState<Input>; controller: ActionController<Input>; editable: boolean;
  bonded: string | null | undefined; note: ReactNode; children: ReactNode;
}>) {
  const signers = useLaunchpadSigners();
  const [detail, setDetail] = useState(false);
  return <CoinQuote id={`${id}-quote`} facts={curveFacts(estimate, asset, direction, rate, state.input.slippageBps, signers)}
    feeLabel="Curve fee" open={detail} onOpenChange={setDetail}
    extra={curveExtras(estimate, bonded, asset, note)}
    slippageControl={<SlippageChoices bps={Number(state.input.slippageBps)} disabled={!editable} onChange={(slippageBps) => controller.edit({ ...state.input, slippageBps: BigInt(slippageBps) })} />}>
    {children}
  </CoinQuote>;
}

function TradeFooter({ docked, pinned, children }: Readonly<{ docked: boolean; pinned?: boolean; children: ReactNode }>) {
  return <TradeDock docked={docked} pinned={pinned}>{children}</TradeDock>;
}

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

/** The card's three cost rows and its details, from the curve estimate (or the reviewed trade). */
function curveFacts(preview: IndicativeEstimate | null | undefined, asset: Asset | null, direction: TradeDirection, rate: string | null, bps: bigint, signers: ReturnType<typeof useLaunchpadSigners>): QuoteFacts {
  const minimum = preview && preview.minimum !== "Unavailable" ? preview.minimum : null;
  const unit = direction === "buy" ? asset?.symbol : asset?.quote.symbol;
  const short = minimum && asset ? compactTradeText(minimum, asset) : minimum;
  return {
    minimum: minimum && short ? { text: displayUnits(short, asset), exact: displayUnits(minimum, asset) } : null,
    blastFee: preview?.detail ? displayUnits(compactTradeText(preview.detail, asset), asset) : null,
    network: curveNetworkFee(signers),
    rate: rate && unit ? displayUnits(rate, asset) : null,
    impact: null,
    slippage: bpsPercent(bps),
    route: "Blast curve",
  };
}

/** Who pays the network fee for the wallet this card signs with: Blast for its own wallet, else the wallet's SUI. */
function curveNetworkFee(signers: ReturnType<typeof useLaunchpadSigners>): string | null {
  const signer = signers.current();
  // Before a wallet is chosen, a Blast account's own wallet is the default, and Blast pays for it.
  if (!signer) return signers.kinds.includes("privy") ? "Paid by Blast" : null;
  return blastPaysGas(signer) ? "Paid by Blast" : "Paid from your SUI";
}

/** The facts only a curve trade has, under Trade details. */
function curveExtras(preview: IndicativeEstimate | null | undefined, bonded: string | null | undefined, asset: Asset | null, note: ReactNode): QuoteExtra[] {
  const rows: QuoteExtra[] = [];
  if (bonded) rows.push({ label: "Bonded after buy", value: bonded });
  if (preview?.refund) rows.push({ label: "Refund", value: displayUnits(preview.refund, asset) });
  if (preview?.burn) rows.push({ label: "Burned", value: displayUnits(preview.burn, asset) });
  if (note) rows.push({ label: "Payment", value: note });
  return rows;
}

/** The displayed ticker for the quote coin ("SUI", never the raw test symbol). */
function displayUnits(text: string, asset: Asset | null): string {
  if (!asset) return text;
  const shown = quoteCoin(asset.quote).symbol;
  return shown === asset.quote.symbol || quoteUnitPosition(text, asset) < 0 ? text : text.split(asset.quote.symbol).join(shown);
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

/** The pay side's balance: the ceiling, exact on tap, red when the amount cannot be paid; else why there is none. */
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
  return <TradeBalance id={id} tone={amount.invalid ? "down" : null} unit={displayTicker}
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

function curveRate(input: string, payment: Asset | null, asset: Asset | null, direction: TradeDirection, received: bigint | null): string | null {
  if (!payment || !asset || received === null) return null;
  const buying = direction === "buy";
  const given = parseTradeAmount(input, buying ? payment.quote.decimals : asset.decimals);
  if (!given.ok) return null;
  const rate = ratioText(received * 10n ** BigInt(buying ? payment.quote.decimals : asset.decimals), given.atomic * 10n ** BigInt(buying ? asset.decimals : asset.quote.decimals));
  return `1 ${buying ? payment.quote.symbol : asset.symbol} = ${rate} ${buying ? asset.symbol : asset.quote.symbol}`;
}

/** What the button says while a started trade runs; null in every other step. */
function workingWords<Input>(state: ActionState<Input>, direction: TradeDirection): string | null {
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

/** The one button of a curve trade: it stays in place through every step. */
function CurveTradeButton<Input extends TradeInput>({ state, controller, conditions, paths, label, ready, waitsFor, minimumOut }: Readonly<{
  state: ActionState<Input>;
  controller: ActionController<Input>;
  conditions: Omit<Parameters<typeof curveBlock>[0], "wallet">;
  paths: Parameters<typeof curveBlock>[1];
  label: string;
  /** The amount has a price and nothing is still being read. */
  ready: boolean;
  /** What it waits for until then, read out. */
  waitsFor: string;
  minimumOut?: bigint;
}>) {
  const wallet = useCoinTradeWallet();
  const openSignIn = useOpenSignIn();
  const choosing = state.phase === "choosing-signer";
  // A sent trade with no known result on the other side stops both, so its reason takes the place of the wallets.
  if (choosing && conditions.unresolved === null) return <SignerChoice controller={controller} />;
  const trade = () => {
    if (state.phase === "review") return controller.approve(state.review.id);
    controller.edit({ ...state.input, minimumOut });
    controller.submit({ confirmInWallet: true });
  };
  const visitor = wallet !== null && !wallet.signedIn && !wallet.pending;
  const waiting = wallet?.pending ? WAITING.session : !ready && !visitor && waitsFor;
  const block = stepBlock(state, conditions.amount.unit, controller, paths) ?? curveBlock({ ...conditions, wallet }, paths);
  return <>
    <MainAction data-trade="" verb={visitor ? "Sign in" : label} onPress={visitor ? openSignIn : trade}
      block={block} waiting={waiting} working={workingWords(state, conditions.side)} />
    {choosing || state.phase === "review" ? <KitButton variant="text" onClick={controller.cancel}>Cancel</KitButton> : null}
  </>;
}

/** The line above the button: what happened to the last press, else `line`. Why the button is off stands on the button. */
function CurveTradeFeedback<Input extends TradeInput>(props: Parameters<typeof feedbackLine<Input>>[0]) {
  return (
    <div className={styles.feedback} aria-live="polite" aria-atomic="true">
      {feedbackLine(props)}
    </div>
  );
}

function feedbackLine<Input extends TradeInput>({ state, direction, line }: Readonly<{ state: ActionState<Input>; direction: TradeDirection; line: string | null }>) {
  switch (state.phase) {
    case "succeeded":
      return <>
        <p className={styles.note}>{{ buy: "Buy", sell: "Sell" }[direction]} confirmed.</p>
        {state.explorerUrl ? <TransactionLink href={state.explorerUrl} /> : null}
      </>;
    case "ambiguous":
      return <p role="alert" className={styles.note}>
        {state.message} <span className={styles.digest}>{state.digest}</span>
      </p>;
    case "review":
      return <p className={styles.note}>Check the updated trade before confirming.</p>;
    case "rejected":
      // A no in the wallet is a cancel, not a failure: a status, on its own node so it is announced.
      return <p key="cancelled" role="status" className={styles.note}>{state.message}</p>;
    default: {
      const message = entryMessage(state) ?? line;
      return message ? <p key="alert" role="alert" className={styles.note}>{message}</p> : null;
    }
  }
}

function SignerChoice<Input>({
  controller,
}: Readonly<{ controller: ActionController<Input> }>) {
  const signers = useLaunchpadSigners();
  return (
    <div className={styles.actions}>
      {signers.kinds.map((kind) => (
        <KitButton
          key={kind}
          size="xl"
          onClick={() => controller.chooseSigner(kind)}
        >
          {kind === "privy"
            ? "Continue with Blast wallet"
            : "Connect Sui wallet"}
        </KitButton>
      ))}
      <KitButton variant="text" onClick={controller.cancel}>
        Cancel
      </KitButton>
    </div>
  );
}

function entryMessage<Input>(state: ActionState<Input>): string | undefined {
  if (state.phase === "blocked") return state.block.message;
  if (state.phase === "failed") return state.message;
  return state.phase === "editing" ? state.notice?.message : undefined;
}
