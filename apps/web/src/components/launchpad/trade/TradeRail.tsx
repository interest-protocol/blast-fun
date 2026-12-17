"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useTradeSideRequest } from "#web/components/social/coins/coin-trade-visibility.ts";
import { TradeDirectionTabs } from "./TradeDirectionTabs.tsx";
import { useOrderTabs } from "./orders/OrderModeTabs.tsx";
import { useOrderTicket } from "./orders/use-order-ticket.tsx";
import { OrderTicket } from "#web/components/blast-ui/blocks/coin/OrderTicket.tsx";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";

import clsx from "clsx";
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { InspectValue } from "#web/components/blast-ui/InspectValue.tsx";
import { compactTradeText, tradePresetAmount } from "./trade-display.ts";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SheetDock } from "#web/components/blast-ui/Sheet.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import {
  SkeletonBox,
  SkeletonRegion,
} from "#web/components/blast-ui/Skeleton.tsx";
import { TextField, FieldGroup } from "#web/components/blast-ui/kit/FormFields.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";

import type { ActionState } from "../transaction/action-machine";
import type { ActionController } from "../transaction/controller";
import { useLaunchpadSigners } from "../transaction/LaunchpadSignerProvider";
import { Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { SELL_PRESETS } from "#web/components/social/trade/trade-ticket.ts";
import { ratioText } from "#web/components/social/coins/swap-model.ts";
import { amtExact } from "@blast/core/web/exact-amount.ts";
import swapStyles from "#web/components/social/coins/coins.module.css";
import { AMOUNT_REFUSALS, parseFormattedAtomic, parseTradeAmount } from "./amount";
import type { TradeDirection } from "./curve-adapter";
import { unresolvedTrade } from "./curve-trade-provider-model";
import { useConfirmedBondPreview, usePublishBondPreview } from "./BondPreview.tsx";
import type { IndicativeEstimate } from "./curve-trade-rail-model";
import type { QuoteAsset } from "./quote-asset";
import { useCoinTradeWallet } from "./CoinTradeSignerProvider";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import type { WalletCoinBalance } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import styles from "./coin-trade.module.css";
import type { MigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { NO_VALUE } from "@blast/core/lib/format.ts";

const SLIPPAGE_LABEL = "Slippage tolerance";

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
}>;
type StateProps<Input extends TradeInput> = Readonly<{
  state: ActionState<Input>;
  controller: ActionController<Input>;
  asset: Asset | null;
  canReview: boolean;
  minimumOut?: bigint;
  refresh(): void;
  blockedByOther: boolean;
  verb: string;
  label?: string;
  /** The route read is out: the entry button shows the wait inside itself, at its own height. */
  reading?: boolean;
  sellHint?: string;
  /** Over the balance on screen: said in the live region, never by killing the button. */
  overNotice?: string;
  receipt(digest: string): ReactNode;
  venue?: MigratorVenue;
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

function QuoteMark({ quote }: Readonly<{ quote: QuoteAsset }>) {
  const coin = quoteCoin(quote);
  return (
    <span
      title={quote.symbol}
      role="img"
      aria-label={quote.symbol}
      className={styles.quoteMark}
    >
      <CoinMark coin={coin} size={18} />
      {coin.symbol}
    </span>
  );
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

function QuoteText({
  text,
  asset,
}: Readonly<{ text: string; asset: Asset | null }>): ReactNode {
  const position = quoteUnitPosition(text, asset);
  if (!asset || position < 0) return <span>{text}</span>;
  const before = text.slice(0, position);
  const amount = before.match(/[\d.,₀-₉]+\u00a0$/)?.[0] ?? "";
  const mark = <QuoteMark quote={asset.quote} />;
  return (
    <span>
      {before.slice(0, before.length - amount.length)}
      {amount ? <span className={styles.quoteAmount}>{amount}{mark}</span> : mark}
      <QuoteText
        text={text.slice(position + asset.quote.symbol.length)}
        asset={asset}
      />
    </span>
  );
}

function amountView<Input extends TradeInput>(
  session: Session<Input>,
  state: ActionState<Input>,
  asset: Asset | null,
  payBalance?: WalletCoinBalance,
) {
  const buying = session.direction === "buy";
  const paying = payingCoin(session, asset, buying, buying ? payBalance : undefined);
  const { decimals, balance, balancesPending, payUnit, payment } = paying;
  const parsed =
    decimals === null ? null : parseTradeAmount(state.input.amount, decimals);
  const displayedBalance = balanceDisplay(balance, decimals);
  /*
   * More than the wallet holds. `parseTradeAmount` refuses shapes -- malformed, precision,
   * overflow -- and knows nothing of a balance, so without this a well-formed amount of any size
   * is valid: the quote recomputes, the field stays clean and the button offers a trade that
   * cannot settle. `balance` is already the right side of the market here (the quote coin when
   * buying, the coin itself when selling), so one comparison covers both directions.
   *
   * A balance that is unknown or still arriving is NOT over: `balance ?? 0n` would make every
   * amount over before the read lands. `balancesPending` is belt-and-braces rather than the live
   * case -- both providers null `balances` while a read is out, so the rail shows a skeleton and
   * `balance !== null` already covers it. Kept because a provider that later holds the previous
   * number during a refresh would otherwise start refusing against a stale one.
   *
   * Carried separately from `error` rather than as a message, because an error REPLACES the help
   * line, and the help line is the balance: the ceiling, its exact value under `InspectValue`, and
   * Max beside it to use it. Prose restating that number costs the trader all three. So being over
   * reddens that line and leaves the number where it was, and the reason goes in the feedback slot.
   *
   * It does NOT disable the button, and that is the whole point. This balance is read once per
   * wallet (`CurveTradeProvider`); `refresh()` only runs on review, blocked or a completed trade,
   * all of which are behind the button. Gating on it would mean a wallet topped up after the page
   * opened -- a deposit, a bridge, a sale in another tab -- is refused with no way back but a
   * reload. The preflight already reads the balance fresh and refuses in words
   * (`curve-adapter.ts`, "Your wallet holds X, less than this buy"), so the authoritative answer
   * is one press away and is never stale. A number in the browser is an estimate and warns; the
   * committed action checks. Pressing with a stale low balance now succeeds, as it should.
   */
  /*
   * Only while editing. The preflight re-reads the balance and passes before `review`, so from
   * there on -- connecting, signing, reconciling -- this comparison is measured against a number
   * the chain has already contradicted. Saying "not enough" beside a wallet popup that is
   * confirming the trade would be stating something known to be false.
   */
  const over =
    state.phase === "editing" && parsed?.ok === true && balance !== null && !balancesPending
    && parsed.atomic > balance;
  const error =
    state.input.amount.trim() && parsed && !parsed.ok
      ? AMOUNT_REFUSALS[parsed.reason]
      : null;
  const retryBalance = payment?.status === "unavailable" ? payment.retry : null;
  const editable = [
    "editing",
    "review",
    "blocked",
    "failed",
    "rejected",
    "succeeded",
  ].includes(state.phase);
  /*
   * The sentence the design system asks for, in the words its siblings use: the graduated swap says
   * "Not enough SUI for this amount." and the routed buy "Not enough USDC for this payment."
   *
   * Not for a routed payment: `CurvePayment` already draws that notice, and it carries Refresh
   * quote, so a second line here only says the same thing twice in different words.
   */
  const overNotice =
    over && payUnit !== null && payment === undefined ? `Not enough ${payUnit} for this amount.` : null;
  return { buying, error, over, overNotice, balance, decimals, ...displayedBalance, balancesPending, retryBalance, editable, valid: parsed?.ok === true };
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
  payment: WalletCoinBalance | undefined,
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
      payment,
    };
  }
  return {
    decimals: side?.decimals ?? null,
    balance: payment.status === "ready" ? payment.atoms : null,
    balancesPending: payment.status === "loading",
    payUnit,
    payment,
  };
}

function balanceDisplay(balance: bigint | null, decimals: number | null) {
  if (balance === null || decimals === null) return { balanceText: null, balanceShort: null };
  return { balanceText: atomsGrouped(balance, decimals), balanceShort: amtExact({ n: balance, scale: decimals }) };
}

/** The coin each field names: a buy pays the quote and gets the traded coin; a sell the other way round. */
type OrderPanelProps = Omit<Parameters<typeof useOrderTicket>[0], "mode" | "market"> & Readonly<{ phone: boolean }>;

/** Limit or DCA in place of the market ticket (`children`), keyed by mode and side so each starts fresh. */
function OrderSwitch({ orders, children, ...panel }: OrderPanelProps & Readonly<{ orders: ReturnType<typeof useOrderTabs>; children: ReactNode }>) {
  if (orders.mode === "market" || !orders.market) return children;
  return <div id={`${panel.id}-panel-${panel.side}`} role="tabpanel" aria-labelledby={`${panel.id}-tab-${panel.side}`}>
    <OrderPanel key={`${orders.mode}:${panel.side}`} {...panel} mode={orders.mode} market={orders.market} />
  </div>;
}

function OrderPanel({ phone, ...props }: Parameters<typeof useOrderTicket>[0] & Readonly<{ phone: boolean }>) {
  return <OrderTicket {...useOrderTicket(props)} dock={(action) => <TradeFooter docked={phone}>{action}</TradeFooter>} />;
}

function railUnits(direction: TradeDirection, amountAsset: Asset | null, asset: Asset | null, traded: ReturnType<typeof tradedCoin>) {
  if (direction === "buy") return { pay: amountAsset && quoteCoin(amountAsset.quote), receive: traded };
  return { pay: traded, receive: asset && quoteCoin(asset.quote) };
}

export function TradeRail<Input extends TradeInput>({
  session,
  asset,
  ready,
  reading,
  problem,
  venue,
  price,
  estimate,
  receipt,
  paymentControl, paymentNote, paymentHeld, payAsset, paymentReady = true, payBalance,
  coin,
}: Readonly<{
  /** The traded coin as the page knows it, so its mark and ticker show before the route read. */
  coin?: KnownCoin | null;
  paymentControl?: ReactNode; paymentNote?: ReactNode; payAsset?: Asset | null; paymentReady?: boolean; payBalance?: WalletCoinBalance;
  /** On Sell, the notice Buy shows above its button: held unseen on desktop, so switching sides moves nothing. */
  paymentHeld?: ReactNode;
  session: Session<Input>;
  asset: Asset | null;
  ready: boolean;
  reading: boolean;
  problem: string | null;
  venue?: MigratorVenue;
  price?: string | null;
  estimate?: (
    input: Input,
    direction: TradeDirection,
  ) => IndicativeEstimate | null;
  receipt(digest: string): ReactNode;
}>) {
  const id = useId();
  const buy = useSyncExternalStore(
    session.controllers.buy.subscribe,
    session.controllers.buy.getState,
    session.controllers.buy.getState,
  );
  const sell = useSyncExternalStore(
    session.controllers.sell.subscribe,
    session.controllers.sell.getState,
    session.controllers.sell.getState,
  );
  const { direction } = session;
  const state = { buy, sell }[direction];
  const controller = session.controllers[direction];
  const unresolved = unresolvedTrade({ buy, sell });
  useTradeSideRequest(side => {
    if (!unresolved && direction !== side) session.setDirection(side);
  });
  const blockedByOther =
    unresolved !== null && unresolved.direction !== direction;
  const amountAsset = direction === "buy" ? payAsset ?? asset : asset;
  const amount = amountView(session, state, amountAsset, payBalance);
  const phone = usePhoneLayout();
  const compactSell = phone && direction === "sell";
  // On a phone both sides dock the action on the sheet's bottom edge, so switching sides never moves it.
  const docked = phone && dockTradePhase(state.phase);
  const preview = estimate?.(state.input, direction);
  const shownEstimate = reviewedEstimate(state, venue) ?? preview;
  const received = receiveAmount(shownEstimate, asset, direction);
  const traded = tradedCoin(asset, coin);
  const units = railUnits(direction, amountAsset, asset, traded);
  const actionLabel = curveLabel(direction, state.input.amount, asset, received, traded?.symbol);
  const rate = curveRate(state.input.amount, amountAsset, asset, direction, received);
  const hasQuote = Boolean(venue) || preview?.minimumAtomic !== undefined;
  const canReview = canReviewTrade(ready, paymentReady, amount.valid, unresolved === null, hasQuote);
  usePublishBondPreview(shownEstimate?.bond, canReview, state.phase);
  const payment = paymentNotes(paymentReady, paymentNote);
  const orders = useOrderTabs(asset, coin, session.setDirection);
  const action = <TradeAction
    state={state}
    controller={controller}
    asset={asset}
    canReview={canReview}
    minimumOut={preview?.minimumAtomic}
    refresh={session.refresh}
    blockedByOther={blockedByOther}
    verb={{ buy: "Buy", sell: "Sell" }[direction]}
    label={actionLabel}
    receipt={receipt}
    venue={venue}
    reading={reading}
    overNotice={amount.overNotice ?? undefined}
    sellHint={compactSell ? sellEntryHint({ amount, ready, reading, paymentReady, hasQuote, unresolved: unresolved !== null }) : undefined}
  />;
  return (
    <div className={clsx(styles.rail, swapStyles.swapDialog)} data-coin-trade={venue ?? "blast_curve"} data-compact-sell={compactSell || undefined} data-trade-dock={docked || undefined}>
      <TradeDirectionTabs prefix={id} direction={direction} setDirection={session.setDirection} />
      {orders.tabs}
      <OrderSwitch orders={orders} id={id} side={direction} balances={session.balances} phone={phone}
        payUnit={<AmountUnit coin={units.pay} />} receiveUnit={<AmountUnit coin={units.receive} />}>
      <RouteStatus
        venue={venue}
        problem={problem}
        refresh={session.refresh}
      />
      <div
        id={`${id}-panel-${direction}`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${direction}`}
        className={swapStyles.tradeBody}
      >
        <TradeAmount
          id={id}
          state={state}
          asset={amountAsset}
          amount={amount}
          ready={ready}
          controller={controller}
          paymentControl={paymentControl}
          units={units}
          receiveAsset={asset}
          received={received}
          compactSell={compactSell}
        />
        <TradeOptions
          compactSell={compactSell}
          holdSellNote={!phone}
          direction={direction}
          venue={venue}
          estimate={{ preview: shownEstimate, price, rate, asset, paymentNote: payment.details }}
          bps={state.input.slippageBps}
          disabled={!amount.editable}
          setSlippage={(slippageBps) => controller.edit({ ...state.input, slippageBps })}
        />
        {payment.notice}
        <HeldNotice hold={!phone}>{paymentHeld}</HeldNotice>
        <TradeFooter blockedDirection={blockedByOther ? unresolved.direction : undefined} docked={docked}>
          {action}
        </TradeFooter>
      </div>
      </OrderSwitch>
    </div>
  );
}

function canReviewTrade(ready: boolean, paymentReady: boolean, validAmount: boolean, tradeSettled: boolean, hasQuote: boolean) {
  return ready && paymentReady && validAmount && tradeSettled && hasQuote;
}

function TradeFooter({ blockedDirection, docked, children }: Readonly<{
  blockedDirection?: TradeDirection; docked: boolean; children: ReactNode;
}>) {
  return <>
    {blockedDirection ? <p role="status" className={styles.note}>
      A {blockedDirection} is unresolved. Open that tab and check its transaction before trading again.
    </p> : null}
    {docked ? <SheetDock>{children}</SheetDock> : children}
  </>;
}

function TradeOptions({ compactSell, holdSellNote, direction, venue, estimate, bps, disabled, setSlippage }: Readonly<{
  compactSell: boolean;
  holdSellNote: boolean;
  direction: TradeDirection;
  venue?: MigratorVenue;
  estimate: EstimateProps;
  bps: bigint;
  disabled: boolean;
  setSlippage(bps: bigint): void;
}>) {
  const slippage = <SlippageChoices bps={bps} disabled={disabled} onChange={setSlippage} />;
  if (compactSell) return <SellQuote {...estimate} bps={bps} slippage={slippage} />;
  return <>
    <SlippageDisclosure bps={bps}>{slippage}</SlippageDisclosure>
    <TradeEstimate {...estimate} />
    <CurveSellNote direction={direction} hold={holdSellNote} venue={venue} asset={estimate.asset} />
  </>;
}

/** Space kept for the other side's notice: unseen, unread and unreachable, so it only holds the button still. */
function HeldNotice({ hold, children }: Readonly<{ hold: boolean; children?: ReactNode }>) {
  if (!hold || children == null) return null;
  return <div aria-hidden="true" className={styles.held} inert>{children}</div>;
}

function dockTradePhase(phase: ActionState<unknown>["phase"]) {
  return phase !== "review" && phase !== "choosing-signer";
}

function paymentNotes(ready: boolean, note: ReactNode) {
  return ready ? { details: note, notice: null } : { details: null, notice: note };
}

function SlippageDisclosure({ bps, children }: Readonly<{ bps: bigint; children: ReactNode }>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <div className={styles.sellQuote}>
    <DisclosureButton aria-controls={id} aria-expanded={open} className={styles.sellSettings} onClick={() => setOpen(!open)} variant="ghost">
      <span>{SLIPPAGE_LABEL}</span><span>{bpsPercent(bps)}</span>
    </DisclosureButton>
    <Collapse id={id} open={open}><div className={swapStyles.txDetailSpace}>{children}</div></Collapse>
  </div>;
}

function SlippageChoices({ bps, disabled, onChange }: Readonly<{ bps: bigint; disabled: boolean; onChange: (bps: bigint) => void }>) {
  const value = String(bps);
  const items = [50, 100, 200].map(amount => ({ value: String(amount), label: bpsPercent(amount) }));
  if (!items.some(item => item.value === value)) items.push({ value, label: bpsPercent(bps) });
  return <Seg
    aria-label={SLIPPAGE_LABEL}
    className={toolbar.control}
    size="md"
    items={items}
    value={value}
    onValueChange={(value) => onChange(BigInt(value))}
    disabled={disabled}
  />;
}

function sellEntryHint({ amount, ready, reading, paymentReady, hasQuote, unresolved }: Readonly<{
  amount: ReturnType<typeof amountView>; ready: boolean; reading: boolean; paymentReady: boolean; hasQuote: boolean; unresolved: boolean;
}>) {
  if (unresolved || !paymentReady) return "";
  // While the route reads, the button itself spins, so no line appears above it.
  if (!ready) return reading ? "" : "Trading is unavailable.";
  if (amount.error || !amount.valid) return "";
  return hasQuote ? "" : "A quote is unavailable for this amount.";
}

function RouteStatus({
  venue,
  problem,
  refresh,
}: Readonly<{
  venue?: MigratorVenue;
  problem: string | null;
  refresh(): void;
}>) {
  return (
    <>
      {venue ? (
        <div className={styles.venue}>
          <DexIdentity venue={venue} iconOnly size={20} />
          <span>Recorded graduation pool</span>
        </div>
      ) : null}
      {problem ? (
        <EmptyState
          title="Trading couldn't load"
          role="alert"
          action={<KitButton onClick={refresh}>Try again</KitButton>}
        >
          {problem}
        </EmptyState>
      ) : null}
    </>
  );
}

/**
 * A curve sell's payout coin. Where Buy and Sell share one layout (desktop), Buy keeps the same sentence,
 * hidden, so the slot is exactly as tall even when it wraps and switching sides never moves the button;
 * the phone sheet holds its height on its own.
 */
function CurveSellNote({ direction, hold, venue, asset }: Readonly<{ direction: TradeDirection; hold: boolean; venue?: MigratorVenue; asset: Asset | null }>) {
  if (venue) return null;
  // Before the route read names the quote, a held blank keeps the slot, so its arrival moves nothing.
  if (!asset) return hold ? <p aria-hidden="true" className={clsx(styles.note, styles.held)}>{"\u00a0"}</p> : null;
  const sell = direction === "sell";
  if (!sell && !hold) return null;
  return <p aria-hidden={sell ? undefined : true} className={clsx(styles.note, !sell && styles.held)}>Curve sells receive {quoteCoin(asset.quote).symbol} only.</p>;
}

/** A field's fixed coin, sized and inset like the pay picker beside it. */
function AmountUnit({ coin }: Readonly<{ coin: UnitCoin | null }>) {
  if (!coin) return null;
  return (
    <span className={swapStyles.amtUnit}>
      <CoinIdentity coin={coin} compact showName={false} />
    </span>
  );
}

function TradeAmount<Input extends TradeInput>({
  id, state, asset, amount, ready, controller, paymentControl, units, receiveAsset, received, compactSell,
}: Readonly<{
  units: Readonly<{ pay: UnitCoin | null; receive: UnitCoin | null }>;
  id: string;
  state: ActionState<Input>;
  asset: Asset | null;
  amount: ReturnType<typeof amountView>;
  ready: boolean;
  controller: ActionController<Input>;
  paymentControl?: ReactNode;
  receiveAsset: Asset | null;
  received: bigint | null;
  compactSell: boolean;
}>) {
  return (
    <div className={swapStyles.swapPair}>
      <FieldGroup variant="amount" className={clsx(swapStyles.amt, toolbar.field, compactSell && styles.sellInput)}>
        <div className={swapStyles.amtTop}>
          <label htmlFor={`${id}-amount`}>{amount.buying ? "You pay" : "You sell"}</label>
          <span id={`${id}-help`} className={amount.error ? styles.error : amount.over ? styles.over : undefined}><AmountHelp amount={amount} asset={asset} compactSell={compactSell} /></span>
        </div>
        <div className={swapStyles.amtRow}>
          <AmountFit value={state.input.amount}>
            <TextField
              id={`${id}-amount`}
              value={state.input.amount}
              placeholder="0"
              inputMode="decimal"
              autoComplete="off"
              disabled={!amount.editable || !ready}
              aria-invalid={Boolean(amount.error) || amount.over}
              aria-describedby={`${id}-help`}
              {...decimalFieldProps((amount) => controller.edit({ ...state.input, amount }))}
            />
          </AmountFit>
          {paymentControl ?? <AmountUnit coin={units.pay} />}
        </div>
        <TradeAmountPresets ready={ready} amount={amount} state={state} controller={controller} />
      </FieldGroup>
      <TradeReceive asset={receiveAsset} unit={units.receive} received={received} buying={amount.buying} compactSell={compactSell} />
    </div>
  );
}

function receiveLabel(asset: Asset | null, buying: boolean, compactSell: boolean) {
  if (compactSell) return "Estimated receive";
  if (!buying && asset) return `Receive ${quoteCoin(asset.quote).symbol}`;
  return "You get";
}

function TradeReceive({ asset, unit, received, buying, compactSell }: Readonly<{
  asset: Asset | null; unit: UnitCoin | null; received: bigint | null; buying: boolean; compactSell: boolean;
}>) {
  const decimals = (buying ? asset?.decimals : asset?.quote.decimals) ?? 0;
  const empty = compactSell ? NO_VALUE : "0";
  const receivedText = received === null ? empty : amtExact({ n: received, scale: decimals });
  const exact = received === null ? undefined : atomsGrouped(received, decimals);
  return (
    <div className={clsx(swapStyles.amt, swapStyles.amtOut, compactSell && styles.sellReceive)} aria-live="polite">
      <div className={swapStyles.amtTop}><span className={swapStyles.lbl}>{receiveLabel(asset, buying, compactSell)}</span></div>
      <div className={swapStyles.amtRow}>
        <AmountFit value={receivedText}>
          <b className={clsx(swapStyles.amtVal, "num", compactSell && styles.sellReceiveValue, exact === undefined && swapStyles.zero)}>
            {exact === undefined ? receivedText : <InspectValue label="receive amount" value={exact}>{receivedText}</InspectValue>}
          </b>
        </AmountFit>
        <AmountUnit coin={unit} />
      </div>
    </div>
  );
}

const amountOptions = SELL_PRESETS.map(([value, label]) => ({ value, label }));

function TradeAmountPresets<Input extends TradeInput>({ ready, amount, state, controller }: Readonly<{
  ready: boolean;
  amount: ReturnType<typeof amountView>;
  state: ActionState<Input>;
  controller: ActionController<Input>;
}>) {
  return <Presets surface="toolbar" aria-label="Amount presets" options={amountOptions}
    disabled={!ready || !amount.editable || amount.balance === null} onPick={(preset) => {
    if (amount.balance === null || amount.decimals === null) return;
    controller.edit({ ...state.input, amount: tradePresetAmount(preset, amount.balance, amount.decimals) });
  }} />;
}

function AmountHelp({ amount, asset, compactSell }: Readonly<{
  amount: ReturnType<typeof amountView>; asset: Asset | null; compactSell: boolean;
}>) {
  const wallet = useCoinTradeWallet();
  if (amount.error) return amount.error;
  if (amount.balanceText === null) return <>
    {missingBalanceHelp(wallet, amount.balancesPending)}
    {amount.retryBalance && <> <KitButton variant="text" size="xs" onClick={amount.retryBalance}>Retry balance</KitButton></>}
  </>;

  const ticker = amount.buying ? asset?.quote.symbol : asset?.symbol;
  const exact = [amount.balanceText, ticker].filter(Boolean).join(" ");
  const displayTicker = amount.buying && asset ? coinDisplay(asset.quote.coinType, asset.quote.symbol, asset.quote.symbol).symbol : ticker;
  const displayed = [amount.balanceShort, displayTicker].filter(Boolean).join("\u00a0");
  return <span className={compactSell ? styles.sellBalance : undefined}>
    Balance: <InspectValue label="balance" value={exact}>{displayed}</InspectValue>
  </span>;
}

function missingBalanceHelp(wallet: ReturnType<typeof useCoinTradeWallet>, balancesPending?: boolean) {
  if (wallet?.pending || balancesPending) return <SkeletonRegion inline label="Reading your wallet"><SkeletonBox /></SkeletonRegion>;
  if (wallet?.problem) return wallet.problem;
  if (wallet?.identity) return "Your wallet is connected. Balance is unavailable.";
  return wallet ? "Sign in to review" : "Connect a wallet to review";
}

function reviewedEstimate<Input>(state: ActionState<Input>, venue?: string): IndicativeEstimate | null {
  if (venue || state.phase !== "review") return null;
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

type EstimateProps = Readonly<{
  preview?: IndicativeEstimate | null;
  price?: string | null;
  asset: Asset | null;
  paymentNote?: ReactNode;
  rate: string | null;
}>;

function TradeEstimate({ preview, price, asset, paymentNote, rate }: EstimateProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className={swapStyles.tx}>
      <DisclosureButton aria-label="Trade details" aria-controls={id} aria-expanded={open} className={swapStyles.txSum} onClick={() => setOpen(!open)} variant="ghost">
        <span className="num"><QuoteText text={rate ?? price ?? "Trade details"} asset={asset} /></span>
      </DisclosureButton>
      <Collapse id={id} open={open}>
        <div className={swapStyles.txDetailSpace}>
          <QuoteFacts preview={preview} asset={asset} className={clsx(swapStyles.terms, swapStyles.txDet)} compact />
          {paymentNote}
        </div>
      </Collapse>
    </div>
  );
}

function SellQuote({ preview, price, rate, asset, paymentNote, bps, slippage }: EstimateProps & Readonly<{
  bps: bigint;
  slippage: ReactNode;
}>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const displayRate = rate ?? price;
  return <div className={styles.sellQuote}>
    <QuoteFacts preview={preview} asset={asset} className={styles.facts} />
    <DisclosureButton aria-controls={id} aria-expanded={open} className={styles.sellSettings} onClick={() => setOpen(!open)} variant="ghost">
      <span>Trade settings</span><span>{bpsPercent(bps)} slippage</span>
    </DisclosureButton>
    <Collapse id={id} open={open}>
      <div className={styles.sellSettingsPanel}>
        <span aria-hidden="true" className={styles.label}>{SLIPPAGE_LABEL}</span>
        {slippage}
        {displayRate ? <p className={styles.note}><QuoteText text={displayRate} asset={asset} /></p> : null}
        {paymentNote}
      </div>
    </Collapse>
  </div>;
}

function QuoteFacts({ preview, asset, className, compact }: Readonly<{
  preview?: IndicativeEstimate | null; asset: Asset | null; className: string; compact?: boolean;
}>) {
  const bonded = useConfirmedBondPreview(preview?.bond);
  const fee = preview?.detail ?? (preview ? null : NO_VALUE);
  const facts = [
    ["Minimum received", preview?.minimum ?? NO_VALUE],
    [compact ? "Fee" : "Trade fee", fee],
    ["Bonded after buy", bonded],
    ["Refund", preview?.refund],
    ["Burned", preview?.burn],
  ] as const;
  return <dl className={clsx(className, styles.quoteFacts)} aria-label="Estimated trade">
    {facts.map(([label, value]) => value !== undefined && <Fact key={label} label={label}>
      {value === null || value === NO_VALUE ? (value ?? "None") : <InspectValue label={label.toLowerCase()} value={value}>
        <QuoteText text={compact ? compactTradeText(value, asset) : value} asset={asset} />
      </InspectValue>}
    </Fact>)}
  </dl>;
}

function Fact({
  label,
  children,
}: Readonly<{ label: ReactNode; children: ReactNode }>) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const PENDING_LABELS = {
  connecting: "Connecting wallet",
  preflighting: "Checking trade and simulation",
  signing: "Waiting for wallet signature",
  reconciling: "Confirming trade",
};

function TradeAction<Input extends TradeInput>(props: StateProps<Input>) {
  const { state, controller } = props;
  if (!props.venue) return <CurveTradeAction {...props} />;
  switch (state.phase) {
    case "connecting":
    case "preflighting":
    case "signing":
    case "reconciling":
      return (
        <KitButton
          variant="primary"
          size="xl"
          loading
          loadingLabel={PENDING_LABELS[state.phase]}
        >
          {props.verb}
          {props.asset ? ` ${props.asset.symbol}` : ""}
        </KitButton>
      );
    case "choosing-signer":
      return <SignerChoice controller={controller} />;
    case "review":
      return <TradeReview {...props} state={state} />;
    case "ambiguous":
      return (
        <div className={styles.actions}>
          <p role="alert" className={styles.note}>
            {state.message}
          </p>
          <p className={styles.digest}>{state.digest}</p>
          <KitButton size="xl" onClick={controller.recheck}>
            Check transaction
          </KitButton>
        </div>
      );
    case "succeeded":
      return <TradeReceipt {...props} state={state} />;
    default:
      return <TradeEntry {...props} state={state} />;
  }
}

/** Keep the purchase form and its action in place throughout a curve trade. */
function CurveTradeAction<Input extends TradeInput>(props: StateProps<Input>) {
  return (
    <div className={clsx(styles.actions, styles.curveActions)}>
      <CurveTradeFeedback {...props} />
      <CurveTradeButton {...props} />
    </div>
  );
}

function CurveTradeButton<Input extends TradeInput>(props: StateProps<Input>) {
  const { state, controller, verb } = props;
  switch (state.phase) {
    case "connecting":
    case "preflighting":
    case "signing":
    case "reconciling":
      return (
        <KitButton
          variant="primary"
          size="xl"
          loading
          loadingLabel={PENDING_LABELS[state.phase]}
          wrap data-trade=""
        >
          <span className={styles.actionLabel}>{props.label ?? tradeLabel(verb, props.asset)}</span>
        </KitButton>
      );
    case "choosing-signer":
      return <SignerChoice controller={controller} />;
    case "ambiguous":
      return (
        <KitButton size="xl" onClick={controller.recheck}>
          Check transaction
        </KitButton>
      );
    case "blocked":
      return (
        <KitButton
          size="xl"
          onClick={() => {
            controller.cancel();
            props.refresh();
          }}
        >
          Refresh quote
        </KitButton>
      );
    case "review":
      return (
        <>
          <KitButton
            wrap data-trade=""
            variant="primary"
            size="xl"
            disabled={!props.canReview || props.blockedByOther}
            onClick={() => controller.approve(state.review.id)}
          >
            <span className={styles.actionLabel}>{props.label ?? tradeLabel(verb, props.asset)}</span>
          </KitButton>
          <KitButton variant="text" onClick={controller.cancel}>
            Cancel
          </KitButton>
        </>
      );
    default:
      return <TradeEntry {...props} />;
  }
}

function CurveTradeFeedback<Input extends TradeInput>({
  state,
  verb,
  overNotice,
}: StateProps<Input>) {
  return (
    <div className={styles.feedback} aria-live="polite" aria-atomic="true">
      {curveFeedbackLine(state, verb, overNotice)}
    </div>
  );
}

function curveFeedbackLine<Input extends TradeInput>(state: StateProps<Input>["state"], verb: string, overNotice?: string) {
  switch (state.phase) {
    case "succeeded":
      return <>
        <p className={styles.note}>{verb} confirmed.</p>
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
      const message = entryMessage(state);
      if (message) return <p key="alert" role="alert" className={styles.note}>{message}</p>;
      /* Not an alert: the trader may well be about to press anyway, because the number this is
         measured against can be out of date and the press is what checks it. */
      return overNotice ? <p key="over" className={styles.note}>{overNotice}</p> : null;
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

function reviewFactText(
  key: string,
  value: string,
  asset: Asset | null,
  verb: string,
): string {
  if (key === "trade" && asset) return `${verb} ${asset.symbol}`;
  if (key === "fee")
    return value.replace(/\b(Cetus|Bluefin) pool fee/, "pool fee");
  return value;
}

function TradeReview<Input extends TradeInput>({
  state,
  controller,
  asset,
  blockedByOther,
  canReview,
  verb,
  venue,
}: StateProps<Input> & {
  state: Extract<ActionState<Input>, { phase: "review" }>;
}) {
  return (
    <div className={styles.review}>
      <h3>Review {verb.toLowerCase()}</h3>
      {state.changes.length ? (
        <p role="alert" className={styles.note}>
          The trade changed. Check the updated values before confirming.
        </p>
      ) : null}
      <dl className={styles.facts}>
        {state.review.facts.map((fact) => (
          <Fact
            key={fact.key}
            label={
              fact.key === "balance-quote" ? "Your quote balance" : fact.label
            }
          >
            {fact.key === "venue" && venue ? (
              <>
                <DexIdentity venue={venue} iconOnly size={20} />{" "}
                {fact.value.slice(fact.value.indexOf("pool ") + 5)}
              </>
            ) : (
              <QuoteText
                text={reviewFactText(fact.key, fact.value, asset, verb)}
                asset={asset}
              />
            )}
          </Fact>
        ))}
      </dl>
      <KitButton
        variant="primary"
        size="xl"
        disabled={!canReview || blockedByOther}
        onClick={() => controller.approve(state.review.id)}
      >
        {verb} and sign
      </KitButton>
      <KitButton variant="text" onClick={controller.cancel}>
        Cancel
      </KitButton>
    </div>
  );
}

function TradeReceipt<Input extends TradeInput>({
  state,
  controller,
  receipt,
}: StateProps<Input> & {
  state: Extract<ActionState<Input>, { phase: "succeeded" }>;
}) {
  return (
    <div className={styles.actions}>
      <div className={styles.feedback}>
        <p className={styles.receiptDetails} role="status">
          {receipt(state.digest) ?? "Trade confirmed. Transaction details are still loading."}
        </p>
        {state.explorerUrl ? <TransactionLink href={state.explorerUrl} /> : null}
      </div>
      <KitButton size="xl" onClick={controller.acknowledge}>
        Trade again
      </KitButton>
    </div>
  );
}

function entryMessage<Input>(state: ActionState<Input>): string | undefined {
  if (state.phase === "blocked") return state.block.message;
  if (state.phase === "failed" || state.phase === "rejected")
    return state.message;
  return state.phase === "editing" ? state.notice?.message : undefined;
}

function tradeLabel(verb: string, asset: Asset | null): string {
  return asset ? `${verb} ${asset.symbol}` : verb;
}

function submitTrade<Input extends TradeInput>(props: Pick<StateProps<Input>, "controller" | "state" | "minimumOut" | "venue">) {
  if (!props.venue) props.controller.edit({ ...props.state.input, minimumOut: props.minimumOut });
  props.controller.submit({ confirmInWallet: !props.venue });
}

function TradeEntry<Input extends TradeInput>({
  state,
  controller,
  asset,
  canReview,
  verb,
  venue,
  minimumOut,
  label,
  reading = false,
  sellHint,
}: StateProps<Input>) {
  const wallet = useCoinTradeWallet();
  const gate = useSignInGate();
  const hintId = useId();
  const message = venue ? entryMessage(state) : undefined;
  const disabled = !canReview || Boolean(wallet && (wallet.pending || !wallet.identity));
  const hint = disabled && !entryMessage(state) ? walletSellHint(wallet, sellHint) : undefined;
  const buttonLabel = tradeEntryLabel({ disabled, compactSell: sellHint !== undefined, verb, venue, label, asset });
  const submit = () => submitTrade({ controller, state, minimumOut, venue });
  const action = walletEntryAction(wallet, gate) ?? (
    <>
      {hint ? <p id={hintId} className={styles.note} role="status">{hint}</p> : null}
      <KitButton wrap data-trade="" variant="primary" size="xl" aria-describedby={hint ? hintId : undefined} disabled={disabled} loading={reading} loadingLabel="Reading trading route" onClick={submit}><span className={styles.actionLabel}>{buttonLabel}</span></KitButton>
    </>
  );
  return (
    <div className={styles.actions}>
      {message && state.phase === "rejected" ? (
        <p key="cancelled" role="status" className={styles.note}>
          <QuoteText text={message} asset={asset} />
        </p>
      ) : message ? (
        <p key="alert" role="alert" className={styles.note}>
          <QuoteText text={message} asset={asset} />
        </p>
      ) : null}
      {action}
    </div>
  );
}

function walletEntryAction(wallet: ReturnType<typeof useCoinTradeWallet>, gate: ReturnType<typeof useSignInGate>) {
  if (wallet && !wallet.signedIn) return <KitButtonLink variant="primary" size="xl" href={gate.signInHref} onClick={gate.openSignIn}>Sign in to trade</KitButtonLink>;
  if (wallet?.problem) return <KitButton size="xl" onClick={wallet.retry}>Try again</KitButton>;
  return null;
}

function walletSellHint(wallet: ReturnType<typeof useCoinTradeWallet>, hint?: string) {
  if (hint === undefined) return undefined;
  if (wallet?.pending) return "Checking your wallet…";
  if (wallet && !wallet.identity) return "Connect a wallet to sell.";
  return hint;
}

function tradeEntryLabel({ disabled, compactSell, verb, venue, label, asset }: Readonly<{
  disabled: boolean; compactSell: boolean; verb: string; venue?: MigratorVenue; label?: string; asset: Asset | null;
}>) {
  if (compactSell && disabled) return verb;
  if (venue) return `Review ${verb.toLowerCase()}`;
  return label ?? tradeLabel(verb, asset);
}
