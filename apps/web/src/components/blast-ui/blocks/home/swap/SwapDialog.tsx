"use client";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import clsx from "clsx";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { focusForTyping } from "../focus-for-typing.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { BackButton } from "../../../PageBack.tsx";
import { DiagnosticText } from "../../../DiagnosticText.tsx";
import { Chip, ChipGroup } from "../../../kit/Chip.tsx";
import { Delta, type Move } from "../../../kit/Delta.tsx";
import { AmountField, AmountOutput, FieldBox, FieldBoxIcon, FieldBoxInput } from "../../../kit/Field.tsx";
import { CoinCaretIcon, GroupIcon, SearchIcon, WalletIcon } from "../../../kit/icons.tsx";
import { FlipButton } from "../../../kit/IconButton.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "../../../kit/KitDialog.tsx";
import { MainAction, type ActionBlock } from "../../../kit/MainAction.tsx";
import { PasteChip } from "../../../kit/PasteChip.tsx";
import { SkeletonRows } from "../../../kit/KitSkeleton.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { SkeletonText } from "../../../Skeleton.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import type { AmountPick, QuickPercents } from "../../../preset-prefs.ts";
import { AmountPresets } from "../../coin/AmountPresets.tsx";
import { HotCoins, type HotCoinCard } from "../search/HotCoins.tsx";
import retryStyles from "../HomeRetry.module.css";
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
  /** "Stone Cut, STONE, you hold $2,677.68" or "Drift, DRIFT, market cap $1.2M". */
  label: string;
  /** The coin already on the side being picked. */
  current: boolean;
}>;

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
  /** The pick the amount equals, among the trader's own percents. */
  picked: (percents: QuickPercents) => AmountPick | null;
  /** The wallet holds none of what is paid, so no share of it can be picked. */
  empty: boolean;
  slippage: Readonly<{ value: string; error: string | null; readOnly: boolean }>;
  /** The line above the button; `strong` when something needs reading before the press. */
  line: Readonly<{ text: string; strong: boolean }> | null;
  /** The main button (`MainAction`). `field` is where a press on a blocked one goes. */
  action: Readonly<{
    verb: string;
    block?: Pick<ActionBlock, "reason" | "tone" | "fix"> & Readonly<{ field?: "pay" | "get" | "slippage" }>;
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

export type SwapDialogProps = Readonly<{
  selectAmountOnOpen?: boolean;
  pickerFeedback?: PickerFeedback;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: SwapDialogView;
  onAmount: (text: string) => void;
  onPreset: (pick: AmountPick) => void;
  onSlippage: (draft: string) => void;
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

/**
 * Home's Swap dialog. The form holds the amounts and trade controls; the picker offers
 * search, base coins and groups of eligible markets.
 */
export function SwapDialog({ open, onOpenChange, view, selectAmountOnOpen, ...on }: SwapDialogProps) {
  const payRef = useRef<HTMLInputElement>(null);
  const queryRef = useRef<HTMLInputElement>(null);
  const payId = useId();
  const lineId = useId();
  const picking = view.picker !== null;
  const first = useRef(true);
  const bindViewport = useCallback((step: HTMLDivElement | null) => {
    const popup = step?.closest<HTMLElement>(".sw-dlg");
    const viewport = window.visualViewport;
    if (!popup || !viewport) return;
    // On phones the software keyboard can resize the visual viewport alone.
    const update = () => {
      popup.style.setProperty("--swap-viewport-height", `${viewport.height}px`);
      popup.style.setProperty("--swap-viewport-top", `${viewport.offsetTop}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      popup.style.removeProperty("--swap-viewport-height");
      popup.style.removeProperty("--swap-viewport-top");
    };
  }, []);
  useEffect(() => {
    // The board moves focus with the step: into the search on picking, back to the amount after.
    if (first.current) {
      first.current = false;
      return;
    }
    (picking ? queryRef : payRef).current?.focus();
  }, [picking]);
  return (
    <KitDialog onOpenChange={onOpenChange} open={open}>
      <KitDialogPopup
        className={clsx(kitSlots.swapDialog, styles.dialog, picking && styles.picking)}
        initialFocus={picking ? queryRef : (type) => {
          if (selectAmountOnOpen) return focusForTyping(payRef.current, true);
          return type === "touch" || window.matchMedia?.("(pointer: coarse)").matches ? true : payRef.current;
        }}
      >
        <KitDialogHeader
          back={picking ? <BackButton onClick={on.onBack} /> : undefined}
          className={styles.head}
          sub={picking ? undefined : (
            <p className={clsx("num", styles.price)}>
              {view.price ? (
                <>
                  <span>{view.price.text}</span>
                  {view.price.change ? <Delta dir={view.price.change.dir} period={view.price.change.period} text={view.price.change.text} /> : null}
                </>
              ) : null}
            </p>
          )}
          title={view.title}
        />
        <div className={styles.step} ref={bindViewport}>
          {view.picker ? (
            <PickerStep feedback={on.pickerFeedback} onChoose={on.onChoose} onQuery={on.onQuery} onQueryEnter={on.onQueryEnter} onTrendingRetry={on.onTrendingRetry} picker={view.picker} queryRef={queryRef} />
          ) : (
            <FormStep lineId={lineId} on={on} payId={payId} payRef={payRef} view={view} />
          )}
        </div>
      </KitDialogPopup>
    </KitDialog>
  );
}

type FormActions = Pick<SwapDialogProps, "onAmount" | "onPreset" | "onPick" | "onChoose" | "onFlip" | "onPress" | "onSlippage">;

function FormStep({ view, on, payId, lineId, payRef }: Readonly<{
  view: SwapDialogView;
  on: FormActions;
  payId: string;
  lineId: string;
  payRef: React.RefObject<HTMLInputElement | null>;
}>) {
  const { pay, get, flip, action } = view;
  const slippageId = useId();
  const slippageRef = useRef<HTMLInputElement>(null);
  const goTo = { pay: () => payRef.current?.focus(), get: () => on.onPick("get"), slippage: () => slippageRef.current?.focus() };
  const slippageError = view.slippage.error;
  const message = slippageError ? diagnosticMessage(slippageError, { code: "invalid_swap_slippage" }) : view.line?.text;
  return (
    <div>
      <AmountField
        aria-describedby={lineId}
        id={payId}
        label={view.payLabel}
        {...decimalFieldProps(on.onAmount, { locked: view.locked })}
        readOnly={view.locked}
        ref={payRef}
        sub={<>
          <Dollars usd={pay.usd} />
          <AmountPresets aria-label="Spend a share of your balance" disabled={view.locked} off={() => view.empty} onPick={on.onPreset} selected={view.picked} />
        </>}
        top={<PayBalance pay={pay} />}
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
      <div className={styles.foot}>
        <div className={styles.slippage}>
          <label htmlFor={slippageId}>Max slippage</label>
          <FieldBox className={styles.slippageInput} element="div" num size="sm" surface="phone">
            <FieldBoxInput
              aria-describedby={slippageError ? lineId : undefined}
              aria-invalid={Boolean(view.slippage.error)}
              autoComplete="off"
              id={slippageId}
              inputMode="decimal"
              maxLength={8}
              {...decimalFieldProps(on.onSlippage)}
              readOnly={view.slippage.readOnly}
              ref={slippageRef}
              value={view.slippage.value}
            />
            <span aria-hidden="true">%</span>
          </FieldBox>
        </div>
        <p className={styles.line} data-invalid={Boolean(slippageError) || undefined} data-strong={view.line?.strong || undefined} id={lineId} role={slippageError ? undefined : "status"}>
          {message ? <DiagnosticText message={message} /> : null}
        </p>
        <MainAction
          {...action}
          aria-describedby={lineId}
          block={action.block && { ...action.block, goTo: action.block.field && goTo[action.block.field] }}
          data-trade=""
          onPress={on.onPress}
        />
      </div>
    </div>
  );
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
function browseView(picker: SwapPicker, shownScope: PickerScope, browsing: boolean) {
  const categorized = picker.groups.some(({ id }) => id === "ecosystem" || id === "memes");
  const hot = browsing && shownScope !== "new" && shownScope !== "graduated" ? picker.hot ?? [] : [];
  const scoped = shownScope === "all"
    ? picker.groups.filter(({ id }) => !categorized || (id !== "new" && id !== "graduating" && id !== "graduated"))
    : picker.groups.filter(({ id }) => id === shownScope);
  const trending = scoped.find(({ id }) => id === "trending");
  const replacedTrending = hot.length > 0 && trending !== undefined;
  return {
    hot,
    groups: replacedTrending ? scoped.filter(({ id }) => id !== "trending") : scoped,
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
  queryRef: React.RefObject<HTMLInputElement | null>;
}>) {
  const listRef = useRef<HTMLDivElement>(null);
  const queryId = useId();
  const [scope, setScope] = useState<PickerScope>("all");
  const browsing = !picker.query.trim();
  const shownScope = browsing ? scope : "all";
  const { hot, groups, hotTitle, replacedTrending } = browseView(picker, shownScope, browsing);
  const noRows = !groups.length && !hot.length;
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [picker.query, shownScope]);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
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
      <ChipGroup aria-label="Browse coins" className={styles.pickerScopes} onValueChange={(next) => {
        setScope(next);
        if (!browsing) onQuery("");
      }} options={PICKER_SCOPES} value={shownScope} />
      <div aria-label="Coin list" className={clsx("sw-list", styles.pickList)} ref={listRef} role="region" tabIndex={0}>
        {hot.length ? <HotCoins coins={hot} onChoose={(coin) => onChoose(coin.key, picker.side)} title={hotTitle} /> : null}
        {replacedTrending && picker.trendingFeedback
          ? <TrendingPickerFeedback feedback={picker.trendingFeedback} hasRows onRetry={onTrendingRetry} />
          : null}
        {groups.map((group) => (
          <section aria-label={group.title} className="sw-g" key={group.id}>
            {browsing && group.rows.length > 0 ? (
              <h3 className="sw-gh">
                {group.id === "trending" || group.id === "recent" || group.id === "yours" ? <GroupIcon group={group.id} /> : null}
                {group.title}
              </h3>
            ) : null}
            {group.id === "trending" && picker.trendingFeedback
              ? <TrendingPickerFeedback feedback={picker.trendingFeedback} hasRows={group.rows.length > 0} onRetry={onTrendingRetry} />
              : null}
            {group.rows.map((row) => (
              <BoardAction surface="swapRow" aria-current={row.current} aria-label={row.label} key={row.coin.key} onClick={() => onChoose(row.coin.key, picker.side)}>
                <CoinFace coin={row.coin} lazy />
                <span className="k-row-main">
                  <span className="k-row-title">{row.coin.name}{row.coin.verified || row.coin.verifiedCommunity ? <> <VerifiedMark labelled={false} /></> : null}</span>
                  <span className="k-row-sub">{row.coin.symbol}</span>
                </span>
                <span className="sw-rv num">
                  <span>{row.top}</span>
                  <span className="sw-r2" data-dir={row.dir}>{row.sub}</span>
                </span>
              </BoardAction>
            ))}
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
      <KitButton onClick={feedback.retry} size="sm" status={feedback.fetching ? "busy" : "idle"}>Try again</KitButton>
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
          aria-label="Retry Trending"
          className={retryStyles.delayedSpinner}
          onClick={() => void onRetry()}
          size="sm"
          status={fetching && !waiting ? "busy" : "idle"}
        >
          Retry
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

/**
 * The pay coin's own mark beside its balance, at the board's 14px.
 *
 * It goes through `coinLogoUrl` and the shared failure store for the same reasons `CoinFace` does:
 * the logo is public coin metadata on any host, so it can be a scheme we do not serve, and it can
 * 404. Drawn raw it gave the browser's broken-image icon inside the balance line. A coin whose logo
 * will not load now reads exactly like a coin that has none — the balance alone — and the store
 * means one failure is remembered here, in the dialog's face and in every row at once.
 */
function BalanceMark({ coin }: Readonly<{ coin: SwapCoin }>) {
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, coin.key, images.failed);
  if (!url) return null;
  // Public metadata can use any HTTPS host; the place's rule sizes it.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt={coin.symbol} className="ps-coin" height={14} onError={() => images.fail(url)} ref={(image) => settledImage(image, url, images.fail)} referrerPolicy="no-referrer" src={url} width={14} />;
}

/** The coin's logo (`sw-ci`, through the site's image policy), else its letter tile. */
function CoinFace({ coin, lazy }: Readonly<{ coin: SwapCoin; lazy?: boolean }>) {
  const images = useCoinImages();
  const url = coinLogoUrl(coin.logo, coin.key, images.failed);
  if (url) {
    // Public metadata can use any HTTPS host; the place's rule sizes it.
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt="" className="sw-ci" height={28} loading={lazy ? "lazy" : undefined} onError={() => images.fail(url)} ref={(image) => settledImage(image, url, images.fail)} referrerPolicy="no-referrer" src={url} width={28} />;
  }
  return <Tile decorative face={coin.tone === undefined} symbol={coin.symbol} tone={coin.tone} toneKey={coin.key} />;
}

/** The pay balance: the amount, a skeleton while it is read, else nothing; the line keeps its height either way. */
function PayBalance({ pay }: Readonly<{ pay: SwapDialogView["pay"] }>) {
  if (pay.balance === null && !pay.balancePending) {
    return <span aria-hidden="true" className={clsx("bal", styles.hold)}><WalletIcon className={styles.wallet} /></span>;
  }
  return (
    <span aria-busy={pay.balance === null || undefined} className="bal" title="Balance">
      <WalletIcon className={styles.wallet} />
      <span className="vh">Balance </span>
      {pay.balance ?? <SkeletonText>0.00</SkeletonText>}
      <BalanceMark coin={pay.coin} />
    </span>
  );
}

/** An amount's dollars, or nothing when there is no price: the line keeps its height, so nothing moves when one arrives. */
function Dollars({ usd }: Readonly<{ usd: string | null }>) {
  // Unknown: a blank line that keeps its height, the same as the coin page's dollar line.
  return usd === null ? <span aria-hidden="true">{"\u00a0"}</span> : <span>{usd}</span>;
}
