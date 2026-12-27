"use client";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";

import { focusForTyping } from "../focus-for-typing.ts";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { CoinLine } from "../../../CoinLine.tsx";
import { DiagnosticText } from "../../../DiagnosticText.tsx";
import { Chip } from "../../../kit/Chip.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { Delta, type Move } from "../../../kit/Delta.tsx";
import { noReturn } from "../../../kit/dialog-parts.ts";
import { AmountField, AmountOutput, FieldBox, FieldBoxIcon, FieldBoxInput } from "../../../kit/Field.tsx";
import { ClockIcon, CoinCaretIcon, SearchIcon, TrendIcon, WalletIcon } from "../../../Icons.tsx";
import { FlipButton } from "../../../kit/IconButton.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "../../../kit/KitWindow.tsx";
import type { ActionBlock } from "../../../kit/MainAction.tsx";
import { TransactionForm } from "../../../kit/TransactionForm.tsx";
import { PasteChip } from "../../../kit/PasteChip.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import type { AmountPick, QuickPercents } from "../../../preset-prefs.ts";
import { usePhoneLayout } from "../../../use-shell-prefs.ts";
import { AmountPresets } from "../../coin/AmountPresets.tsx";
import { SlippageChoices, TradeBalance } from "../../coin/CoinTradeCard.tsx";
import { quoteRows, type QuoteRows } from "../../coin/quote-rows.tsx";
import { BackButton } from "../../../PageBack.tsx";
import { HotCoins, type HotCoinCard } from "../search/HotCoins.tsx";
import { shownHotCoins } from "../search/shown-hot-coins.ts";
import { swapDock } from "./swap-dock.tsx";
import styles from "./SwapDialog.module.css";

/** One coin as the Swap dialog draws it: a logo, or a letter tile on the coin's art or tint. */
export type SwapCoin = Readonly<{
  /** The full coin type (or another stable key) the picker hands back. */
  key: string;
  symbol: string;
  name: string;
  logo: string | null;
  verified?: boolean;
  verifiedCommunity?: boolean;
  /** Why its ticker cannot be trusted: it looks like a listed coin's. */
  warning?: string;
  /** No logo: the generated art (desktop rows' look) unless a tint is given. */
  tone?: TileTone;
}>;

export type SwapSide = "pay" | "get";
export type SwapDir = "up" | "down" | "flat";

export type SwapPickRow = Readonly<{
  coin: SwapCoin;
  /** What you hold in USD, else the market cap or price. */
  top: string | null;
  /** Your amount and ticker, else the day's change. */
  sub: string;
  dir: SwapDir;
  /** Still in presale, so it has no price or market cap to show. */
  presale?: true;
  /** "STONE, Stone Cut, you hold $2,677.68" or "DRIFT, Drift, market cap $1.2M". */
  label: string;
  /** The coin already on the side being picked. */
  current: boolean;
}>;

/** The marks of a picker's own groups; the rest are named after a stage or a kind of coin. */
const GROUP_ICON: Readonly<Partial<Record<SwapPickGroup["id"], ReactNode>>> = {
  recent: <ClockIcon />,
  yours: <WalletIcon />,
  trending: <TrendIcon />,
};

export type SwapPickGroup = Readonly<{
  id: "recent" | "yours" | "trending" | "new" | "graduating" | "graduated" | "ecosystem" | "memes" | "results";
  title: string;
  rows: readonly SwapPickRow[];
}>;

type TrendingFeedback = Readonly<{
  fetching: boolean;
  waiting: boolean;
  message: string | null;
}>;

export type SwapPicker = Readonly<{
  side: SwapSide;
  query: string;
  /** Base coins kept apart from the ranked markets. */
  chips: readonly Readonly<{ coin: SwapCoin; current: boolean }>[];
  groups: readonly SwapPickGroup[];
  /** What is moving right now, as cards across the top while browsing; they stand in for the Trending rows. */
  hot?: readonly HotCoinCard[];
  trendingFeedback?: TrendingFeedback;
  /** A search with no match. */
  empty: boolean;
}>;

export type SwapDialogView = Readonly<{
  /** "Swap", "Buy STONE", "Sell STONE"; "Pay with" or "Select coin" while picking. */
  title: string;
  /** "You sell" when the pay coin is the one traded away, else "You pay". */
  payLabel: string;
  /** The bought coin's live price and change, under the title. */
  price: Readonly<{ text: string; change: Move | null }> | null;
  picker: SwapPicker | null;
  /** `balance` and `usd` are null when unknown: a skeleton while the balance is read, else nothing (never a dash). */
  pay: Readonly<{ coin: SwapCoin; amount: string; balance: string | null; balancePending?: boolean; usd: string | null }>;
  get: Readonly<{
    coin: SwapCoin | null;
    /** The quoted amount as shown, "0" before one. */
    amount: string;
    usd: string | null;
    /** With no coin picked: up to five one-tap picks, shown on hover. */
    quickPicks: readonly SwapCoin[];
  }>;
  flip: Readonly<{ off: boolean }>;
  locked: boolean;
  /** The amount can be typed although the rest is locked: the trading code is on its way. */
  typing?: boolean;
  /** The pick the amount equals, among the trader's own percents. */
  picked: (percents: QuickPercents) => AmountPick | null;
  /** The wallet holds none of what is paid, so no share of it can be picked. */
  empty: boolean;
  slippage: Readonly<{ value: string; invalid: boolean; readOnly: boolean }>;
  /** Held by the caller, so Details stays open through a coin pick and a changed route. */
  detailsOpen: boolean;
  /** What the trade gives and costs. */
  rows: QuoteRows;
  /** The first quote for this amount is on its way. */
  waiting?: boolean;
  /** Why the last press failed. */
  error: string | null;
  /** What came of a press that did not fail. */
  notice: string | null;
  /** The main button (`MainAction`). `field` is where a press on a blocked one goes; `short` marks the balance as well as the amount. */
  action: Readonly<{
    verb: string;
    buys?: boolean;
    block?: Pick<ActionBlock, "reason" | "tone" | "fix"> & Readonly<{ field?: "pay" | "get" | "slippage"; short?: true }>;
    waiting?: boolean;
    working?: string;
    done?: string;
  }>;
}>;

export type PickerFeedback = Readonly<{
  fetching: boolean;
  message: string | null;
  retry: () => void;
}>;

/** A swap without the window it stands in: what it shows and what each press does. */
export type SwapSteps = Readonly<{
  view: SwapDialogView;
  /** In place of the swap form, for a coin with no market to swap on: a presale's own form, which docks its own button. */
  form?: ReactNode;
  pickerFeedback?: PickerFeedback;
  onAmount: (text: string) => void;
  onPreset: (pick: AmountPick) => void;
  onSlippage: (draft: string) => void;
  onDetailsOpen: (open: boolean) => void;
  onPick: (side: SwapSide) => void;
  onBack: () => void;
  onQuery: (query: string) => void;
  /** Enter in the search: take the first result. */
  onQueryEnter: () => void;
  onTrendingRetry?: () => Promise<void>;
  onChoose: (key: string, side: SwapSide) => void;
  onFlip: () => void;
  onPress: () => void;
}>;

export type SwapDialogProps = SwapSteps & Readonly<{
  /** The amount takes the keyboard at once: selected (true), or with the caret after what was typed (false). */
  selectAmountOnOpen?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}>;

/** A form of its own can be taller than a short phone: scrolled to, it would leave its title behind. */
function focusOwnForm(form: HTMLElement) {
  form.focus({ preventScroll: true });
  return false;
}

/** Where the form's focus opens: a mouse or a keyboard goes to the amount; a finger does not, so no keyboard covers the form. */
function formFocus(type: string, amount: HTMLInputElement | null, ownForm: HTMLElement | null, select: boolean | undefined) {
  if (ownForm) return focusOwnForm(ownForm);
  if (select === false) amount?.setSelectionRange(amount.value.length, amount.value.length);
  if (select !== undefined) return focusForTyping(amount, select);
  if (type === "touch" || window.matchMedia?.("(pointer: coarse)").matches) return true;
  return amount ?? true;
}

/** The coin's price under the title; as tall while there is none. */
function PriceLine({ price }: Pick<SwapDialogView, "price">) {
  return <div className={clsx("num", styles.price)}>
    {price ? <span>{price.text}</span> : null}
    {price?.change ? <Delta dir={price.change.dir} period={price.change.period} text={price.change.text} /> : null}
  </div>;
}

/** Home's Swap dialog: the swap's steps in the one window part. */
export function SwapDialog({ open, onOpenChange, selectAmountOnOpen, ...steps }: SwapDialogProps) {
  const payRef = useRef<HTMLInputElement>(null);
  const queryRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const { view, onBack } = steps;
  const picking = view.picker !== null;
  return (
    <KitWindow onOpenChange={onOpenChange} open={open}>
      <KitWindowPopup
        className={clsx(kitSlots.swapDialog, styles.dialog, picking && styles.picking)}
        finalFocus={open ? noReturn : undefined}
        initialFocus={picking ? queryRef : (type) => formFocus(type, payRef.current, formRef.current, selectAmountOnOpen)}
        onBack={picking ? onBack : undefined}
        sub={picking ? undefined : <PriceLine price={view.price} />}
        title={view.title}
      >
        <SwapStep {...steps} formRef={formRef} payRef={payRef} queryRef={queryRef} />
      </KitWindowPopup>
    </KitWindow>
  );
}

/** The same steps in a card that stands on a page: no window, no close button, and the first field takes no focus unless a press opened it. */
export function SwapPanel({ head = true, selectAmountOnOpen, takesFocus = false, ...steps }: SwapSteps & Pick<SwapDialogProps, "selectAmountOnOpen"> & Readonly<{
  /** Off where the card has a title and a way back of its own. */
  head?: boolean;
  /** A press opened it, so the keyboard goes to the amount. */
  takesFocus?: boolean;
}>) {
  const payRef = useRef<HTMLInputElement>(null);
  const queryRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const picking = steps.view.picker !== null;
  const start = useEffectEvent(() => {
    if (!takesFocus || picking) return;
    const to = formFocus("mouse", payRef.current, formRef.current, selectAmountOnOpen);
    if (typeof to === "object") to.focus({ preventScroll: true });
  });
  useEffect(() => start(), []);
  return (
    <section aria-label={head ? steps.view.title : undefined} className={clsx(kitSlots.swapDialog, styles.dialog, styles.panel, picking && styles.picking)}>
      {picking && head ? <header className={styles.panelHead}><BackButton onClick={steps.onBack} /><h2>{steps.view.title}</h2></header> : null}
      <SwapStep {...steps} formRef={formRef} payRef={payRef} queryRef={queryRef} />
    </section>
  );
}

/**
 * The step in front, with no window of its own: the form holds the amounts and trade controls; the
 * picker offers search, base coins and groups of eligible markets.
 */
function SwapStep({ formRef, payRef, queryRef, view, form, ...on }: SwapSteps & Readonly<{
  formRef: RefObject<HTMLDivElement | null>;
  payRef: RefObject<HTMLInputElement | null>;
  queryRef: RefObject<HTMLInputElement | null>;
}>) {
  const payId = useId();
  const picking = view.picker !== null;
  const first = useRef(true);
  useEffect(() => {
    // The board moves focus with the step: into the search on picking, back to the amount after.
    if (first.current) {
      first.current = false;
      return;
    }
    const field = picking ? queryRef.current : payRef.current;
    if (field) field.focus();
    else if (formRef.current) focusOwnForm(formRef.current);
  }, [picking, formRef, payRef, queryRef]);
  if (view.picker) return <PickerStep feedback={on.pickerFeedback} onChoose={on.onChoose} onQuery={on.onQuery} onQueryEnter={on.onQueryEnter} onTrendingRetry={on.onTrendingRetry} picker={view.picker} queryRef={queryRef} />;
  if (form) return <div className={styles.form} ref={formRef} tabIndex={-1}>{form}</div>;
  return <FormStep on={on} payId={payId} payRef={payRef} view={view} />;
}

type FormActions = Pick<SwapSteps, "onAmount" | "onPreset" | "onPick" | "onChoose" | "onFlip" | "onPress" | "onSlippage" | "onDetailsOpen">;

function FormStep({ view, on, payId, payRef }: Readonly<{
  view: SwapDialogView;
  on: FormActions;
  payId: string;
  payRef: RefObject<HTMLInputElement | null>;
}>) {
  const { pay, get, flip, action, slippage } = view;
  const slippageRef = useRef<HTMLInputElement>(null);
  const toSlippage = () => {
    // A closed Details keeps the field out of reach.
    flushSync(() => on.onDetailsOpen(true));
    slippageRef.current?.focus();
  };
  const amountLocked = view.locked && !view.typing;
  const goTo = { pay: () => payRef.current?.focus(), get: () => on.onPick("get"), slippage: toSlippage };
  const inputs = <>
    <AmountField
      id={payId}
      label={view.payLabel}
      aria-invalid={action.block?.tone === "wrong" && action.block.field === "pay"}
      {...decimalFieldProps(on.onAmount, { locked: amountLocked })}
      readOnly={amountLocked}
      ref={payRef}
      sub={<>
        <Dollars usd={pay.usd} />
        <AmountPresets aria-label="Spend a share of your balance" disabled={view.locked} off={() => view.empty} onPick={on.onPreset} selected={view.picked} />
      </>}
      top={<TradeBalance figure={pay.balance} pending={pay.balance === null && pay.balancePending} tone={action.block?.short ? "down" : null} unit={pay.coin.symbol} />}
      trailing={(
        <CoinButton coin={pay.coin} off={view.locked} label={`Pay with ${pay.coin.symbol}. Change coin`} onClick={() => on.onPick("pay")} />
      )}
      value={pay.amount}
    />
    <FlipButton label="Swap sell and receive coins" off={flip.off} onFlip={on.onFlip} />
    <AmountOutput
      className={clsx(kitSlots.swapReceive, styles.receive)}
      fit
      key={get.coin?.key ?? ""}
      label="You get"
      sub={<Dollars usd={get.usd} />}
      top={get.coin === null && get.quickPicks.length ? (
        <span aria-label="Quick picks" className="sw-hp" role="group">
          {get.quickPicks.map((coin) => (
            <BoardAction surface="swapPick" aria-label={`Pick ${coin.symbol}`} key={coin.key} onClick={() => on.onChoose(coin.key, "get")} title={coin.symbol}>
              <CoinFace coin={coin} />
            </BoardAction>
          ))}
        </span>
      ) : null}
      trailing={get.coin ? (
        <CoinButton coin={get.coin} off={view.locked} label={`Receive ${get.coin.symbol}. Change coin`} onClick={() => on.onPick("get")} />
      ) : (
        <KitButton aria-haspopup="dialog" className={kitSlots.coinSelect} onClick={() => on.onPick("get")} variant="primary">
          <span>Select coin</span>
          <CoinCaretIcon />
        </KitButton>
      )}
      value={get.amount}
      zero={get.coin === null || get.amount === "0"}
    />
  </>;
  return <div className={styles.form}>
    <TransactionForm
      aria-label={view.title}
      inputs={inputs}
      {...quoteRows(view.rows, <SlippageChoices bps={Math.round(Number(slippage.value) * 100)} disabled={slippage.readOnly} onChange={(bps) => on.onSlippage(String(bps / 100))}
        typed={{ text: slippage.value, invalid: slippage.invalid, onText: on.onSlippage }} ref={slippageRef} />)}
      detailsOpen={view.detailsOpen}
      onDetailsOpen={on.onDetailsOpen}
      waiting={view.waiting}
      // With no coin to get yet, that choice stays open; every other control is off by itself.
      locked={view.locked && get.coin !== null}
      error={view.error}
      notice={view.notice}
      action={{ ...action, block: action.block && { ...action.block, goTo: action.block.field && goTo[action.block.field] }, onPress: on.onPress }}
      dock={swapDock}
    />
  </div>;
}

const PICKER_SCOPES = [
  { value: "all", label: "All" },
  { value: "trending", label: "Trending" },
  { value: "new", label: "New" },
  { value: "graduated", label: "Graduated" },
] as const;

type PickerScope = (typeof PICKER_SCOPES)[number]["value"];

/**
 * What the browsing picker shows: the Hot cards, the groups that sit beside them, and the heading
 * the cards take. The cards draw the same coins the Trending rows would, so only one of the two
 * shows, and where the cards replace that group they take over what it carried — its heading, and
 * the error and Retry button a failed refresh puts there.
 */
function browseView(picker: SwapPicker, shownScope: PickerScope, { browsing, phone }: Readonly<{ browsing: boolean; phone: boolean }>) {
  const categorized = picker.groups.some(({ id }) => id === "ecosystem" || id === "memes");
  const hot = browsing && shownScope !== "new" && shownScope !== "graduated" ? picker.hot ?? [] : [];
  const scoped = shownScope === "all"
    ? picker.groups.filter(({ id }) => !categorized || (id !== "new" && id !== "graduating" && id !== "graduated"))
    : picker.groups.filter(({ id }) => id === shownScope);
  const trending = scoped.find(({ id }) => id === "trending");
  const replacedTrending = hot.length > 0 && trending !== undefined;
  const groups = replacedTrending ? scoped.filter(({ id }) => id !== "trending") : scoped;
  return {
    hot: shownHotCoins(hot, { phone, alone: groups.length === 0 }),
    groups,
    hotTitle: trending?.title ?? "Trending",
    replacedTrending,
  };
}

function PickerStep({ picker, feedback, onQuery, onQueryEnter, onTrendingRetry, onChoose, queryRef }: Readonly<{
  feedback?: PickerFeedback;
  picker: SwapPicker;
  onQuery: (query: string) => void;
  onQueryEnter: () => void;
  onTrendingRetry?: () => Promise<void>;
  onChoose: (key: string, side: SwapSide) => void;
  queryRef: RefObject<HTMLInputElement | null>;
}>) {
  const listRef = useRef<HTMLDivElement>(null);
  const queryId = useId();
  const [scope, setScope] = useState<PickerScope>("all");
  const browsing = !picker.query.trim();
  const phone = usePhoneLayout();
  const shownScope = browsing ? scope : "all";
  const { hot, groups, hotTitle, replacedTrending } = browseView(picker, shownScope, { browsing, phone });
  const noRows = !groups.length && !hot.length;
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [picker.query, shownScope]);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // While a word is composed, Enter takes the word. Safari sends it as a plain one, but for its code.
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    onQueryEnter();
  };
  return (
    <div className={clsx("sw-pk", styles.picker)}>
      <FieldBox className={kitSlots.swapSearch} element="div" size="md" surface="toolbar">
        <FieldBoxIcon htmlFor={queryId}><SearchIcon /></FieldBoxIcon>
        <FieldBoxInput aria-label="Search coins" autoComplete="off" id={queryId} onChange={(event) => onQuery(event.target.value)} onKeyDown={onKeyDown}
          placeholder="Search coins" ref={queryRef} spellCheck={false} value={picker.query} />
        <PasteChip size="xs" target={queryRef} value={picker.query} />
      </FieldBox>
      <div aria-label="Base coins" className={clsx("sw-chips", styles.baseCoins)} role="group">
        {picker.chips.map(({ coin, current }) => (
          <Chip className={kitSlots.swapChip} key={coin.key} onClick={() => onChoose(coin.key, picker.side)} pressed={current}>
            <CoinFace coin={coin} />
            <span>{coin.symbol}</span>
          </Chip>
        ))}
      </div>
      <Seg aria-label="Browse coins" className={styles.pickerScopes} onValueChange={(next) => {
        setScope(next);
        if (!browsing) onQuery("");
      }} items={PICKER_SCOPES} value={shownScope} />
      <div aria-label="Coin list" className={clsx("sw-list", styles.pickList)} ref={listRef} role="region" tabIndex={0}>
        {hot.length ? <HotCoins coins={hot} onChoose={(coin) => onChoose(coin.key, picker.side)} title={hotTitle} /> : null}
        {replacedTrending && picker.trendingFeedback
          ? <TrendingPickerFeedback feedback={picker.trendingFeedback} hasRows onRetry={onTrendingRetry} />
          : null}
        {groups.map((group) => (
          <section aria-label={group.title} className="sw-g" key={group.id}>
            {browsing && group.rows.length > 0 ? (
              <h3 className="sw-gh">
                {GROUP_ICON[group.id]}
                {group.title}
              </h3>
            ) : null}
            {group.id === "trending" && picker.trendingFeedback
              ? <TrendingPickerFeedback feedback={picker.trendingFeedback} hasRows={group.rows.length > 0} onRetry={onTrendingRetry} />
              : null}
            {group.rows.map((row) => <PickRow key={row.coin.key} row={row} onPress={() => onChoose(row.coin.key, picker.side)} />)}
          </section>
        ))}
        {noRows || (!browsing && feedback?.message) ? (
          <PickerStatus empty={picker.empty} feedback={feedback} scope={browsing ? shownScope : "search"} onReset={() => {
            if (browsing) setScope("all");
            else { onQuery(""); queryRef.current?.focus(); }
          }} />
        ) : null}
      </div>
    </div>
  );
}

function PickRow({ row, onPress }: Readonly<{ row: SwapPickRow; onPress: () => void }>) {
  const { key, symbol, name, logo, verified = false, verifiedCommunity = false, warning } = row.coin;
  return <div className={clsx("k-row sw-row", styles.pickRow)} data-current={row.current || undefined}>
    <CoinLine coin={{ coinType: key, symbol, name, iconUrl: logo }} marks={{ verified: verified || verifiedCommunity, community: verifiedCommunity, warning }} presale={row.presale}
      press={{ label: row.label, current: row.current, onPress }} />
    <span className="sw-rv num">
      <span>{row.top}</span>
      <span className="sw-r2" data-dir={row.dir}>{row.sub}</span>
    </span>
  </div>;
}

function PickerStatus({ empty, feedback, scope, onReset }: Readonly<{
  empty: boolean;
  feedback?: PickerFeedback;
  scope: PickerScope | "search";
  onReset: () => void;
}>) {
  const searching = scope === "search";
  const waiting = searching ? !empty : scope !== "trending" && !!feedback;
  if (waiting && feedback?.message) return (
    <div className="sw-none">
      <div role="alert"><DiagnosticText message={feedback.message} /></div>
      <KitButton size="sm" onClick={feedback.retry} loading={feedback.fetching}>Try again</KitButton>
    </div>
  );
  if (waiting) return <SkeletonRows count={3} label={searching ? "Searching coins" : "Loading markets"} />;
  return (
    <EmptyState compact icon={searching ? <SearchIcon /> : <WalletIcon />} role="status" title={searching ? "No matching coins" : "No eligible coins"}
      action={scope !== "all" && <KitButton onClick={onReset} size="lg">{searching ? "Clear search" : "Show all coins"}</KitButton>}>
      {searching ? "Try a ticker or a name." : "Try a different group or search by ticker."}
    </EmptyState>
  );
}

function TrendingPickerFeedback({ feedback, hasRows, onRetry }: Readonly<{
  feedback: TrendingFeedback;
  hasRows: boolean;
  onRetry?: () => Promise<void>;
}>) {
  const { fetching, waiting } = feedback;
  const [lastMessage, setLastMessage] = useState(feedback.message);
  // Keep the focused Retry button mounted while its request settles.
  const message = feedback.message ?? (fetching ? lastMessage : null);
  if (message !== lastMessage) setLastMessage(message);

  if (message === null) return fetching && !hasRows ? (
    <div aria-busy="true" aria-label="Loading Trending" role="status">
      <HotCoins coins={[]} loading title="Trending" />
    </div>
  ) : null;
  return (
    <div className="sw-none">
      <div role="status"><DiagnosticText message={message} /></div>
      {onRetry ? (
        <KitButton
          aria-disabled={waiting || undefined}
          aria-label="Try again: Trending"
          onClick={() => void onRetry()}
          size="sm"
          loading={fetching && !waiting}
        >
          Try again
        </KitButton>
      ) : null}
    </div>
  );
}

function CoinButton({ coin, label, off, onClick }: Readonly<{ coin: SwapCoin; label: string; off: boolean; onClick: () => void }>) {
  return (
    <KitButton aria-disabled={off} aria-haspopup="dialog" aria-label={label} className={kitSlots.swapCoin} onClick={onClick}>
      <CoinFace coin={coin} />
      <span>{coin.symbol}</span>
      {coin.verified || coin.verifiedCommunity ? <VerifiedMark community={coin.verifiedCommunity} size="l" /> : null}
      <CoinCaretIcon />
    </KitButton>
  );
}

/** The coin's logo (`sw-ci`, through the site's image policy), else its letter tile. */
function CoinFace({ coin }: Readonly<{ coin: SwapCoin }>) {
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, coin.key, images.failed);
  if (url) {
    // Public metadata can use any HTTPS host; the place's rule sizes it.
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt="" className="sw-ci" height={28} onError={() => images.fail(url)} ref={(image) => settledImage(image, url, images.fail)} referrerPolicy="no-referrer" src={url} width={28} />;
  }
  return <Tile decorative symbol={coin.symbol} tone={coin.tone} toneKey={coin.key} />;
}

/** An amount's dollars, or nothing when there is no price: the line keeps its height, so nothing moves when one arrives. */
function Dollars({ usd }: Readonly<{ usd: string | null }>) {
  // Unknown: a blank line that keeps its height, the same as the coin page's dollar line.
  return usd === null ? <span aria-hidden="true">{"\u00a0"}</span> : <span>{usd}</span>;
}
