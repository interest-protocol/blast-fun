import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { Exact } from "@blast/core/web/exact-amount.ts";
import { atomsGrouped, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ChartLineIcon } from "#web/components/blast-ui/Icons.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { formatAmountShort } from "../coin/coin-format";
import primitives from "../primitives/primitives.module.css";
import { tradeFloor } from "./small-trades";
import { OnlySmallTrades, SmallTradesHidden, SmallTradesPending } from "./SmallTrades";
import { bigTradeFloor, isBigTrade } from "./trade-size.ts";
import { feedPlace, TOP, useInspection, useTradeSize, type FeedPlace, type useFillFilter } from "./trade-view.ts";
import { TradeColumns, type TradeWorthUnit } from "./trade-columns.ts";
import { TradeHead, TradeRows, useTransactionUrl, type TradeExplorer, type TradeRowState } from "./TradeRow.tsx";
import rowStyles from "./TradeRow.module.css";
import { usePoolTradeTint, useTradeSlide } from "./use-trade-slide";
import styles from "./Activity.module.css";

/** A trade's transaction in the detailed ledger: the explorer link, or the digest where there is no explorer. */
export function Transaction({ digest, explorer }: Readonly<{ digest: string; explorer: TradeExplorer }>) {
  const url = useTransactionUrl(digest, explorer);
  if (url) return <TransactionLink href={url} />;
  return (
    <span>
      <code className={styles.mono} aria-hidden="true">{`${digest.slice(0, 6)}…${digest.slice(-4)}`}</code>
      <span className={primitives.srOnly}>{digest}</span>
    </span>
  );
}

/**
 * Which rows show. `isUnder(row, floor)`: the row is a trade proven under `floor` dollars. Tiny trades never show; at the
 * list's usual size of $1 dust does not either. Looking for one trader shows every size of their trades.
 */
export function useTradeVisibility<Row extends { position: string }>(
  rows: readonly Row[],
  availableRows: readonly Row[] | undefined,
  isUnder: (row: Row, floor: Exact) => boolean,
  inspection: ReturnType<typeof useFillFilter<Row>> = null,
) {
  const { size, setSize } = useTradeSize();
  const wallet = !!inspection?.view.filters.find;
  const hideSmallTrades = size > 0 && !wallet;
  const floor = tradeFloor(hideSmallTrades);
  const hidden = (row: Row) => isUnder(row, floor) || !!inspection && !inspection.matches(row);
  const visibleRows = filteredTrades(rows, availableRows, hidden);
  return {
    rows: visibleRows, inspection, hideSmallTrades,
    /** The size setting hides every loaded trade: the list has trades, all of them under $1. */
    onlySmall: hideSmallTrades && !inspection && visibleRows.length === 0 &&
      filteredTrades(rows, availableRows, (row) => isUnder(row, tradeFloor(false))).length > 0,
    showSmall: () => setSize(0),
    allows: (row: Row) => !hidden(row),
  };
}

function withLeavingTrade<Row extends { position: string }>(shown: readonly Row[], leaving: Row | null | undefined, allows: (row: Row) => boolean) {
  return leaving && allows(leaving) && !shown.some(row => row.position === leaving.position) ? [...shown, leaving] : shown;
}

/** How long after the last move a pointer still aims at a row. One left resting on the list does not stop it. */
const AIM_MS = 2_000;

/**
 * The rows stay where they are while somebody aims at one: under a moving or pressing pointer, and while the keyboard is
 * in the list. What arrives meanwhile waits behind the count, as it does for a reader further down.
 */
function useAimedRows() {
  const [aimed, setAimed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const rest = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => rest.current?.(), []);
  function release() {
    rest.current?.();
    setAimed(null);
    setFocused(null);
  }
  return { anchors: [aimed, focused], release, handlers(first: string | null) {
    function aim() {
      rest.current?.();
      rest.current = scheduleDelay(() => setAimed(null), AIM_MS);
      setAimed(held => held ?? first);
    }
    return {
      onPointerMove: aim, onPointerDown: aim,
      onPointerLeave: ({ pointerType }: PointerEvent) => { if (pointerType === "mouse") { rest.current?.(); setAimed(null); } },
      onFocusCapture: ({ target }: FocusEvent) => { if (target.matches(":focus-visible")) setFocused(held => held ?? first); },
      onBlurCapture: ({ currentTarget, relatedTarget }: FocusEvent) => { if (!currentTarget.contains(relatedTarget)) setFocused(null); },
    };
  } };
}

/** The feed's place outlives its list, which a search over the whole history puts away. */
function useFeedPlace(): FeedPlace {
  const [own] = useState(feedPlace);
  return useInspection()?.feedPlace ?? own;
}

/** Keep a separate event anchor and scroll location for the market and the current search.
 * Capture pixels on scroll, while the full list still exists. A shorter result can clamp scrollTop. */
function useReadingPosition(controls: RefObject<HTMLDivElement | null>, rows: readonly { position: string }[],
  selection: object | undefined, switching: boolean, onReading?: (reading: boolean) => void) {
  const panel = useRef<HTMLElement | null>(null);
  const place = useFeedPlace();
  const [feed, setFeed] = useState(() => selection ? null : place.read().anchor);
  const [search, setSearch] = useState<{ key?: object; anchor: string | null }>({ anchor: null });
  const first = rows[0]?.position;
  const anchor = selection ? (search.key === selection ? search.anchor : null) : feed;
  const offset = anchor ? Math.max(0, rows.findIndex(row => row.position === anchor)) : 0;
  // Not any selection yet: a list that has just come up starts at its own place too.
  const previous = useRef<object | null | undefined>(null);
  useLayoutEffect(() => {
    const port = controls.current?.closest<HTMLElement>("[data-activity-panel]");
    if (!port || switching) return;
    panel.current = port;
    if (previous.current !== selection) {
      previous.current = selection;
      port.scrollTop = selection ? 0 : place.read().top;
      onReading?.(port.scrollTop > 24);
    }
    function remember() {
      const top = port!.scrollTop;
      const reading = top > 24;
      onReading?.(reading);
      if (selection) {
        setSearch(last => {
          const start = last.key === selection ? last.anchor : null;
          const next = reading ? start ?? first ?? null : null;
          return last.key === selection && last.anchor === next ? last : { key: selection, anchor: next };
        });
      } else {
        const anchor = reading ? place.read().anchor ?? first ?? null : null;
        place.keep({ top, anchor });
        setFeed(anchor);
      }
    }
    port.addEventListener("scroll", remember, { passive: true });
    return () => port.removeEventListener("scroll", remember);
  }, [first, controls, onReading, place, selection, switching]);
  function showLatest() {
    if (panel.current) panel.current.scrollTop = 0;
    onReading?.(false);
    if (selection) setSearch({ key: selection, anchor: null });
    else {
      place.keep(TOP);
      setFeed(null);
    }
  }
  return { offset, showLatest };
}

function useTradeMotion<Row extends { position: string }>(
  list: RefObject<HTMLOListElement | null>, head: Row | undefined, entering: string | null | undefined,
  reading: boolean, slide: boolean | undefined, paged: boolean, side: (row: Row) => "buy" | "sell",
) {
  const arriving = !reading && head && entering === head.position;
  const animate = arriving && slide;
  useTradeSlide(list, entering, animate);
  usePoolTradeTint(list, paged ? entering : null, arriving ? side(head) : undefined);
  return animate;
}

/** A column that has appeared stays, so a later page without the fact moves nothing. */
function useLatched(shown: boolean) {
  const [latched, latch] = useState(shown);
  if (shown && !latched) latch(true);
  return shown || latched;
}

/** Every list of trades: the newest slide in at the top, and nothing moves for a reader further down. */
export function CompactTradeList<Row extends { position: string }>({
  visibility, page, entering, leaving, slide, side, usd, did, columns, sample, filteredRead = false, allSmall = false, switching: reads = false, failure, emptyTitle = "No trades to show yet", children,
}: Readonly<{
  page?: Readonly<{ limit: number; onReading?: ((reading: boolean) => void) | undefined; footer: (visible: number) => ReactNode }> | undefined;
  side: (row: Row) => "buy" | "sell";
  /** The trade's dollars, or null when they are not known. */
  usd: (row: Row) => string | null;
  /** Whether what the trader did is known for this row. */
  did?: (row: Row) => boolean;
  columns: Readonly<{ worth: TradeWorthUnit; symbol: string | null; trader?: boolean }>;
  /** The dollars of the coin's latest trades before any filter: what a big one is measured against. */
  sample: readonly (string | null)[];
  visibility: ReturnType<typeof useTradeVisibility<Row>>;
  /** The read leaves trades under $1 out of the rows, so an empty list proves nothing about them. */
  filteredRead?: boolean;
  /** The read proves every trade in the window is under $1, though it left them out of the rows. */
  allSmall?: boolean;
  /** The read for a new size setting has not answered yet: the rows are the old setting's. */
  switching?: boolean;
  /** That read failed: offer it again, with the error's code. */
  failure?: TradeReadFailure;
  /** The title when no filter is on and nothing is listed. */
  emptyTitle?: string;
  entering?: string | null;
  leaving?: Row | null;
  slide?: boolean;
  children: (row: Row, state: TradeRowState) => ReactNode;
}>) {
  const { rows: visibleRows, inspection, onlySmall, hideSmallTrades, showSmall, allows } = visibility;
  const switching = reads || !!inspection?.naming;
  const list = useRef<HTMLOListElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const reading = useReadingPosition(controls, visibleRows, inspection?.view.filters, switching, page?.onReading);
  const aimed = useAimedRows();
  const offset = Math.max(reading.offset, ...aimed.anchors.map(anchor => anchor ? visibleRows.findIndex(row => row.position === anchor) : 0));
  const showLatest = () => { aimed.release(); reading.showLatest(); };
  const animate = useTradeMotion(list, visibleRows[0], entering, offset > 0, slide, !!page, side);
  const floor = bigTradeFloor(sample);
  const didShown = useLatched(!!did && visibleRows.some(did));
  const { worth, symbol, trader = true } = columns;
  const set = useMemo(() => ({ did: didShown, trader, symbol, worth }), [didShown, trader, symbol, worth]);

  const shown = visibleRows.slice(offset, page ? offset + page.limit : undefined);
  const rendered = withLeavingTrade(shown, animate ? leaving : null, allows);
  const lastFailure = useHeldFailure(failure, switching);
  const empty = tradeListState(switching, failure, onlySmall, hideSmallTrades, allSmall, filteredRead);
  return <TradeColumns value={set}>
    <div ref={controls} hidden />
    <TradeHead><LatestTrades count={offset} show={showLatest} /></TradeHead>
    {visibleRows.length ? (
      <TradeRows>
        <ol ref={list} className={rowStyles.list} aria-label="Recent trades" {...aimed.handlers(shown[0]?.position ?? null)}>
          {rendered.map((row) => children(row, {
            entering: !page && row.position === entering, leaving: row === leaving, big: isBigTrade(usd(row), floor),
          }))}
        </ol>
      </TradeRows>
    ) : inspection && !switching && !failure
      ? <EmptyState compact title="No matching trades here yet" action={<KitButton size="sm" onClick={keepingPlace(inspection.view.reset)}>Clear filters</KitButton>} />
      : <NoVisibleTrades state={empty} onShow={keepingPlace(showSmall)} onRetry={keepingPlace(lastFailure?.retry)} failure={lastFailure} emptyTitle={emptyTitle} />}
    {page?.footer(visibleRows.length - offset)}
  </TradeColumns>;
}

/** A pressed way out goes with the state it was in: the list keeps the keyboard's place. */
function keepingPlace(press: (() => void) | undefined) {
  return (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.closest<HTMLElement>("[data-activity-panel]")?.focus({ preventScroll: true });
    press?.();
  };
}

/** The failure, kept while its read runs again: the pending box holds its code line, so the panel stays still. */
function useHeldFailure(failure: TradeReadFailure | undefined, switching: boolean) {
  const [held, setHeld] = useState<TradeReadFailure | null>(null);
  if (failure && (!held || failure.error !== held.error)) setHeld(failure);
  if (!failure && !switching && held) setHeld(null);
  return failure ?? held ?? undefined;
}

export type TradeReadFailure = Readonly<{ retry: () => void; error: unknown }>;

const TRADES_UNAVAILABLE = "Trades couldn’t load";

function LatestTrades({ count, show }: Readonly<{ count: number; show: () => void }>) {
  return count > 0 ? <KitButton className={styles.newTrades} size="sm" onClick={show}>
    ↑ {count} new {count === 1 ? "trade" : "trades"}
  </KitButton> : null;
}

function tradeListState(switching: boolean, failure: TradeReadFailure | undefined, onlySmall: boolean,
  hideSmall: boolean, allSmall: boolean, filteredRead: boolean) {
  return emptyTrades({ switching, failed: failure !== undefined, onlySmall: onlySmall || (hideSmall && allSmall), hidden: hideSmall && filteredRead });
}

type EmptyTrades = "switching" | "failed" | "onlySmall" | "hidden" | "none";

/** `hidden`: the switch is on over a read that left small trades out; rows on screen prove the rest. */
function emptyTrades({ switching, failed, onlySmall, hidden }: Readonly<{
  switching: boolean; failed: boolean; onlySmall: boolean; hidden: boolean;
}>): EmptyTrades {
  if (switching) return "switching";
  if (failed) return "failed";
  if (onlySmall) return "onlySmall";
  return hidden ? "hidden" : "none";
}

/** The list is empty: hold its place while the other setting reads, else say why, with the way to more trades. */
function NoVisibleTrades({ state, onShow, onRetry, failure, emptyTitle }: Readonly<{
  state: EmptyTrades;
  emptyTitle: string;
  onShow: (event: MouseEvent<HTMLElement>) => void;
  onRetry: (event: MouseEvent<HTMLElement>) => void;
  failure?: TradeReadFailure;
}>) {
  if (state === "switching") return <SmallTradesPending>{failure ? tradeFailureCode(failure) : null}</SmallTradesPending>;
  if (state === "failed") return <EmptyState compact role="alert" title={TRADES_UNAVAILABLE} action={<KitButton size="sm" onClick={onRetry}>Try again</KitButton>}>
    {failure ? tradeFailureCode(failure) : null}
  </EmptyState>;
  if (state === "onlySmall") return <OnlySmallTrades onShow={onShow} />;
  if (state === "hidden") return <SmallTradesHidden onShow={onShow} />;
  return <EmptyState compact icon={<ChartLineIcon />} title={emptyTitle} />;
}

function tradeFailureCode(failure: TradeReadFailure) {
  return <DiagnosticCode generic={TRADES_UNAVAILABLE} message={publicErrorMessage(failure.error, TRADES_UNAVAILABLE)} />;
}

function filteredTrades<Row extends { position: string }>(
  rows: readonly Row[],
  availableRows: readonly Row[] | undefined,
  hidden: (row: Row) => boolean,
) {
  const visible = rows.filter((row) => !hidden(row));
  const tail = rows.at(-1);
  if (!tail || visible.length === rows.length) {
    return visible;
  }
  for (const row of availableRows ?? []) {
    if (compareEventCursors(row.position, tail.position) < 0 && !hidden(row)) {
      visible.push(row);
      if (visible.length === rows.length) {
        break;
      }
    }
  }
  return visible;
}

const ZERO_ATOMS = 0n;
const DECIMAL_BASE = 10n;

export function ActivityAmount({ amount, fee, decimals, symbol, coinType, iconUrl, compact, iconOnly, signed, mark }: Readonly<{
  amount?: bigint; decimals: number | null; symbol: string; coinType?: string | null; iconUrl?: string | null;
  fee?: bigint;
  compact?: boolean; iconOnly?: boolean; signed?: boolean; mark?: ReactNode;
}>) {
  if (amount == null || decimals === null) return <span className={styles.muted}>{NO_VALUE}</span>;
  const sign = amount < ZERO_ATOMS ? "−" : signed && amount > ZERO_ATOMS ? "+" : "";
  const magnitude = amount < ZERO_ATOMS ? -amount : amount;
  const millions = compact && magnitude >= DECIMAL_BASE ** BigInt(decimals + 6);
  const display = millions ? `${formatAmountShort(magnitude, decimals + 6)}M` : formatAmountShort(magnitude, decimals);
  return (
    <CopyValue
      value={`${sign}${atomsGrouped(magnitude, decimals)} ${symbol}`}
      label={`${symbol} amount`}
      description={fee === undefined ? undefined : `Trade fee · ${atomsGrouped(fee, decimals)} ${symbol}`}
    >
      {iconOnly ? (
        <CoinAmount amount={sign + display} symbol={symbol} coinType={coinType} iconUrl={iconUrl} />
      ) : (
        <span className={mark ? styles.markedAmount : undefined}>
          {mark}
          <span>{sign}{display}{"\u00a0"}<Ticker symbol={symbol} bare /></span>
        </span>
      )}
    </CopyValue>
  );
}
