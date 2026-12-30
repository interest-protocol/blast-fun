import { useFillFilter } from "./TradeInspection.tsx";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SwapIcon } from "#web/components/blast-ui/Icons.tsx";
import Link from "next/link";
import { shortAddress as shortId } from "@blast/core/lib/format.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { RECENT_TRADES_LIMIT, traderProfileKey, type SellReturn, type TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { ActivityAmount, CompactTradeList, CompactTradeRow, TradeListSkeleton, Transaction, useTradeVisibility, type TradeExplorer, type TradeRowState, type TradeWorthUnit, type TransactionExplorer } from "./CompactTradeList";
import { WalletAddress } from "./WalletAddress";
import { useEndReached } from "#web/lib/use-end-reached.ts";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";
import { dustQuoteUsd, isTradeUnderDollar, type SmallTradeFilter } from "./small-trades";
import { executionUsd, recordedTradeUsd } from "../chart/last-trade-usd";
import { TradeListRequested } from "./trade-list-requested";
import { useLaunchWallet, usePublishWalletSellReturns } from "./wallet-trades";
import { tradeWalletLabels } from "./wallet-labels";
import { useTraderProfile, useTraderProfiles } from "./trader-profiles";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { divideExact, exactAtoms, exactDecimal, exactText, multiplyExact, type Exact } from "@blast/core/web/exact-amount.ts";
import { readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { ChartMarketCapSupply, type MarketCapSupply } from "../chart/chart-market-cap.ts";
import { memo, useContext, useState, type ReactNode } from "react";

import { Fact, Facts } from "../coin/Facts";
import { useCoinPriceCurrency } from "../chart/CoinPriceCurrency";
import { LIFECYCLE_LABEL } from "../coin/coin-view";
import { provenanceRecord } from "../primitives/provenance";
import { DataState } from "../primitives/DataState";
import { DataTable, type DataTableColumn } from "../primitives/DataTable";
import type { SectionState } from "../primitives/data-state";
import type { TradeTapeSnapshot } from "./trade-tape";
import styles from "./Activity.module.css";
import {
  activityKey,
  flowDisplay,
  initialList,
  listDisplay,
  type FlowState,
  type FlowView,
  type ListStaleness,
  type ListState,
  type ListView,
  type RowKey,
} from "./activity-model";
import { isActivityTrade, WINDOW_NAMES, type ActivityRow, type WindowName } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";

export { TradeListSkeleton, type TransactionExplorer } from "./CompactTradeList";

/** The coin's and its Quote's symbols and decimals; null decimals keep compact values unavailable. */
export type ActivityUnits = Readonly<{
  symbol: string;
  memeDecimals: number | null;
  coinType?: string | null;
  iconUrl?: string | null;
  quoteSymbol: string;
  quoteDecimals: number | null;
  quoteType?: string | null;
  quoteUsd?: string | null;
}>;

export type TradeQuoteUnits = Pick<ActivityUnits, "quoteType" | "quoteSymbol" | "quoteDecimals">;

export type ActivityPending = "refresh" | "more-activity" | null;

const connection = {
  connecting: "Connecting…", live: "Live", stale: "Updates delayed", recovering: "Catching up…",
  reconnecting: "Reconnecting…", paused: "Updates paused", unavailable: "Stream offline · Checking periodically",
  over_budget: "Checking periodically",
};

export type ActivityViewProps = Readonly<{
  status?: keyof typeof connection;
  compact?: boolean;
  confirmedActivity?: ListState<ActivityRow>;
  launchId: string;
  activity: ListState<ActivityRow>;
  tape?: Readonly<{ recent: TradeTapeSnapshot; hold: (hold: boolean) => void }>;
  flow: FlowState;
  window: WindowName;
  units: ActivityUnits;
  explorer: TransactionExplorer | null;
  /** The linked record's position (`?activity=`), whose page the lists start at. */
  anchor: string | null;
  pending: ActivityPending;
  onRefresh: () => void;
  onMoreActivity: () => void;
  onShowNewerActivity: () => void;
  onWindow: (window: WindowName) => void;
  /** The "Hide trades under $1" switch, when the feed behind the list acts on it; else the list keeps its own. */
  smallTradeFilter?: SmallTradeFilter;
}>;

// --- Amounts ---------------------------------------------------------------------------------------

type Unit = "quote" | "meme" | "sui";
type AmountEntry = Readonly<{ key: string; label: string; unit: Unit; hideLabel?: true; direction?: "in" | "out" }>;

/** The asset the swap returns to the trader. */
const TRADE_RECEIVED: Partial<Record<ActivityRow["kind"], "quote" | "meme">> = {
  curve_buy: "meme",
  curve_sell: "quote",
  venue_buy: "meme",
  venue_sell: "quote",
};

/** SUI's decimals: a protocol claim's creation-fee share is in SUI whatever the launch's Quote. */
const SUI_DECIMALS = 9;

/** Each amount key's name and coin, in the order rows list them. */
const AMOUNTS: readonly AmountEntry[] = [
  { key: "quote", label: "Payment", unit: "quote", hideLabel: true },
  { key: "bid", label: "Bid", unit: "quote" },
  { key: "bids", label: "Pot", unit: "quote" },
  { key: "meme", label: "Tokens", unit: "meme", hideLabel: true },
  { key: "refund_quote", label: "Refund", unit: "quote" },
  { key: "disposed_meme", label: "Unsold tokens", unit: "meme" },
  { key: "total_supply_after", label: "Supply after", unit: "meme" },
  { key: "sui", label: "SUI", unit: "sui", hideLabel: true },
  { key: "partner_meme", label: "Partner share", unit: "meme" },
  { key: "partner_quote", label: "Partner payment", unit: "quote" },
  { key: "partner_sui", label: "Partner SUI", unit: "sui" },
];

function unitOf(units: ActivityUnits, unit: Unit) {
  switch (unit) {
    case "quote":
      return { symbol: units.quoteSymbol, decimals: units.quoteDecimals, coinType: units.quoteType, iconUrl: null };
    case "meme":
      return { symbol: units.symbol, decimals: units.memeDecimals, coinType: units.coinType, iconUrl: units.iconUrl };
    case "sui":
      return { symbol: "SUI", decimals: SUI_DECIMALS, coinType: SUI_COIN_TYPE, iconUrl: null };
  }
}

function Amounts({ row, units }: Readonly<{ row: ActivityRow; units: ActivityUnits }>) {
  const { amounts } = row;
  const received = TRADE_RECEIVED[row.kind];
  const paid = received === "quote" ? "meme" : "quote";
  const definitions: readonly AmountEntry[] = received ? [
    { key: paid, label: "In", unit: paid, direction: "in" },
    { key: received, label: "Out", unit: received, direction: "out" },
  ] : AMOUNTS;
  const entries = definitions.filter(({ key }) => key in amounts);
  if (entries.length === 0) return <span className={styles.muted}>{row.kind === "unrecognized" ? "Unavailable" : "None"}</span>;
  return (
    <dl className={styles.amounts}>
      {entries.map(({ key, label, unit, hideLabel, direction }) => {
        const asset = unitOf(units, unit);
        const { coinType, iconUrl, decimals, symbol } = asset;
        const mark = !received && coinType ? <CoinMark coin={{ key: coinType, coinType, symbol, iconUrl: iconUrl ?? null }} size={16} /> : null;
        const fee = received && (unit === "quote" || unit === "meme") ? row.fees?.[unit] : undefined;
        return (
          <div key={key}>
            <dt data-direction={direction} className={hideLabel && decimals !== null ? "sr-only" : undefined}>{label}</dt>
            <dd><ActivityAmount amount={amounts[key]} fee={fee} {...asset} iconOnly={!!received} mark={mark} /></dd>
          </div>
        );
      })}
    </dl>
  );
}

// --- Rows ------------------------------------------------------------------------------------------

/** What a classified row is, in words; the settlement's two rows differ by their amounts. */
function eventLabel(row: ActivityRow): string {
  switch (row.kind) {
    case "curve_buy":
      return row.source === "creator_pre_share" ? "Pre-share buy" : "Buy";
    case "curve_sell":
      return "Sell";
    case "opening_join":
      return "Opening-round join";
    case "opening_settlement":
      return "quote" in row.amounts ? "Settlement: pot buy" : "Settlement: round closed";
    case "opening_delivery":
      return "Opening-round delivery";
    case "lifecycle":
      return row.lifecycle ? LIFECYCLE_LABEL[row.lifecycle] : "Launch status changed";
    case "migration":
      return "Graduation";
    case "migration_allocation":
      return "Migration allocation";
    case "creator_fees_claimed":
      return "Creator fees claimed";
    case "owner_balances_claimed":
      return "Vault balances claimed";
    case "protocol_fees_claimed":
      return "Protocol fees claimed";
    case "reward_claimed":
      return "Vault rewards claimed";
    case "venue_buy":
      return "Venue buy";
    case "venue_sell":
      return "Venue sell";
    case "unrecognized":
      return "Other activity";
  }
}

function Address({ address }: Readonly<{ address: string | null }>) {
  if (address === null) return <span className={styles.muted}>Unavailable</span>;
  return <CopyValue value={address} label="address"><code className={styles.mono}>{shortId(address)}</code></CopyValue>;
}

/** Where a row comes from: a trade's origin, a venue swap's pool, or the address a payment went to. */
function sourceLabel(row: ActivityRow): ReactNode {
  switch (row.source) {
    case "user":
      return "Bonding curve";
    case "creator_pre_share":
      return "Before launch was shared";
    case "opening_round_settlement":
      return "Opening-round settlement";
    case null:
      switch (row.kind) {
        case "lifecycle":
          return "Launch";
        case "migration":
          return "Graduation";
        case "creator_fees_claimed":
          return "Bonding curve's creator fees";
        case "owner_balances_claimed":
        case "reward_claimed":
          return "Launch vault";
        case "unrecognized":
          return <span className={styles.muted}>Unavailable</span>;
        default:
          return "Opening round";
      }
  }
  if (row.kind === "venue_buy" || row.kind === "venue_sell") return <DexIdentity venue={row.source.split(":")[0]!} iconOnly size={20} />;
  if (row.kind === "reward_claimed") return <>Relayed by <Address address={row.source} /></>;
  return (
    <>
      {row.kind === "protocol_fees_claimed" ? "Paid to the treasury " : "Paid to "}
      <Address address={row.source} />
    </>
  );
}

type Shown<V> =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unavailable"; reason: string }>
  | Readonly<{ kind: "rows" | "flow"; view: V; stale: ListStaleness | null }>;

/** A list's or the flow's display in the primitives' terms, reasons in words. */
function sectionOf<V extends Readonly<{ provenance: Provenance }>>(display: Shown<V>): SectionState<V> {
  switch (display.kind) {
    case "loading":
      return { status: "loading" };
    case "unavailable":
      return { status: "unavailable", reason: display.reason };
    default: {
      const provenance = provenanceRecord(display.view.provenance);
      return display.stale
        ? { status: "stale", value: display.view, provenance, reason: display.stale.cause }
        : { status: "ready", value: display.view, provenance };
    }
  }
}

const WINDOW_WORDS: Readonly<Record<Exclude<WindowName, "all">, string>> = {
  "5m": "5 minutes",
  "1h": "1 hour",
  "6h": "6 hours",
  "24h": "24 hours",
};

function FlowSummary({ view, window, units, onWindow }: Readonly<{ view: FlowView; window: WindowName; units: ActivityUnits; onWindow: (window: WindowName) => void }>) {
  const flow = view.flow.windows[window];
  return (
    <div className={styles.body}>
      <div className={styles.windows} role="group" aria-label="Flow window">
        {WINDOW_NAMES.map((name) => (
          <KitButton key={name} variant="text" size="xs" aria-pressed={name === window} onClick={() => onWindow(name)}>
            {name === "all" ? "All time" : name}
          </KitButton>
        ))}
      </div>
      <p className={styles.note}>Bonding curve trades only. Opening-round settlement is excluded.</p>
      <Facts label={`Flow, ${window === "all" ? "all time" : `last ${WINDOW_WORDS[window]}`}`}>
        <Fact term={`Net ${units.quoteSymbol} flow`}><ActivityAmount amount={flow.netQuoteFlow} {...unitOf(units, "quote")} signed /></Fact>
        <Fact term="Buyers">{flow.buyers.toLocaleString("en-US")}</Fact>
        <Fact term="Sellers">{flow.sellers.toLocaleString("en-US")}</Fact>
      </Facts>

    </div>
  );
}

function Newer({ onShow, subject }: Readonly<{ onShow: () => void; subject: string }>) {
  return (
    <p className={styles.note} role="status">
      Newer {subject} is available.{" "}
      <KitButton variant="text" size="xs" onClick={onShow}>
        Show latest
      </KitButton>
    </p>
  );
}

function More({
  view,
  failed,
  pending,
  subject,
  onMore,
}: Readonly<{ view: ListView<unknown>; failed: string | null; pending: boolean; subject: string; onMore: () => void }>) {
  return (
    <>
      {failed ? (
        <p className={styles.note} role="status">
          Older {subject} couldn’t load. Try again.
        </p>
      ) : null}
      {view.next ? (
        <KitButton variant="line" onClick={onMore} disabled={pending} aria-busy={pending || undefined}>
          {pending ? <LoadingIndicator label={`Loading older ${subject}`}>Load older {subject}</LoadingIndicator> : `Load older ${subject}`}
        </KitButton>
      ) : null}
    </>
  );
}

/** The positions a list shows, or null while it shows no rows. */
function shownKeys<Row>(state: ListState<Row>, key: RowKey<Row>): readonly string[] | null {
  const display = listDisplay(state);
  return display.kind === "rows" ? display.view.rows.map(key) : null;
}

function LinkNote({ id, launchId, anchor, shown, unavailable }: Readonly<{ id: string; launchId: string; anchor: string; shown: readonly string[] | null; unavailable: boolean }>) {
  let note: ReactNode = unavailable ? "Linked activity couldn’t load." : <SkeletonLine label="Loading linked activity." />;
  if (shown !== null) {
    note = shown.includes(anchor)
      ? "Showing the linked event and earlier activity."
      : shown.length > 0 ? "Linked event unavailable. Showing earlier activity." : "No activity found at or before the linked event.";
  }
  return (
    <p className={styles.note} id={id}>
      {note}{" "}
      <Link className={styles.link} href={`/coin/${launchId}`} prefetch={false}>Show the newest activity</Link>
    </p>
  );
}

function LaunchActivity({ props }: Readonly<{ props: ActivityViewProps }>) {
  const { launchId, units, explorer, anchor, pending, compact } = props;
  const labels = compact ? {
    column: "Trade", link: "Link to trade", heading: "Trades", subject: "trades", caption: "Trades",
    state: { subject: "trades", loading: "Loading trades", empty: "No trades here.", recovery: "Retry to load trades." },
  } : {
    column: "Event", link: "Link to event", heading: "Launch activity", subject: "activity", caption: "Launch activity, newest first",
    state: { subject: "launch activity", loading: "Loading launch activity", empty: "No completed launch activity yet.", recovery: "Use Refresh activity to try again." },
  };
  const source = props.activity;
  const activity = compact && source.view ? { ...source, view: { ...source.view, rows: source.view.rows.filter(isActivityTrade) } } : source;
  const link = (position: string) => `/coin/${launchId}?activity=${position}`;
  const columns: DataTableColumn<ActivityRow>[] = [
    { header: labels.column, cell: eventLabel },
    {
      header: "Date",
      cell: (row) => <DateStamp at={row.timestampMs} href={link(row.position)} className={styles.link} label={labels.link} />,
    },
    { header: "Where", cell: sourceLabel },
    { header: "Address", cell: (row) => row.actor ? <WalletAddress address={row.actor} row={row} label="address"><code className={styles.mono}>{shortId(row.actor)}</code></WalletAddress> : <Address address={null} /> },
    { header: "Amounts", cell: (row) => <Amounts row={row} units={units} /> },
    { header: "Transaction", cell: (row) => <Transaction digest={row.digest} explorer={explorer} /> },
  ];
  return (
    <section className={styles.section} aria-labelledby={`${launchId}-launch-activity`}>
      <h3 className={styles.heading} id={`${launchId}-launch-activity`}>{labels.heading}</h3>
      {anchor && compact ? <p className={styles.note} id={`${launchId}-activity-link`}>
        {activity.view && !activity.view.rows.some(row => row.position === anchor) && "Linked trade unavailable. "}
        <Link className={styles.link} href={`/coin/${launchId}`} prefetch={false}>Latest trades</Link>
      </p> : anchor ? (
        <LinkNote
          id={`${launchId}-activity-link`}
          launchId={launchId}
          anchor={anchor}
          shown={shownKeys(activity, activityKey)}
          unavailable={listDisplay(activity).kind === "unavailable"}
        />
      ) : null}
      {activity.newer ? <Newer subject={labels.subject} onShow={props.onShowNewerActivity} /> : null}
      <DataState
        state={sectionOf(listDisplay(activity))}
        {...labels.state}
      >
        {(view) => (
          <div className={styles.body}>
            {view.rows.length ? (
              <DataTable
                caption={labels.caption}
                columns={columns}
                rows={view.rows}
                rowKey={(row) => row.position}
                rowAnchor={(row) => ({ id: `activity-${row.position}`, current: row.position === anchor })}
              />
            ) : !anchor && <EmptyState compact icon={<SwapIcon />} title="No completed launch activity yet." />}
            <More view={view} failed={activity.moreFailed} pending={pending === "more-activity"} subject={labels.subject} onMore={props.onMoreActivity} />
          </div>
        )}
      </DataState>
    </section>
  );
}

/**
 * The Activity destination: the curve's windowed flow and the launch's
 * completed activity, including exchange trades after graduation.
 */
export function ActivityView(props: ActivityViewProps): ReactNode {
  if (props.compact) {
    if (!props.anchor) return <CompactTrades props={props} />;
    const display = listDisplay(props.activity);
    return <>
      <LaunchActivity props={props} />
      {(display.kind === "unavailable" || (display.kind === "rows" && display.stale)) &&
        <KitButton variant="line" onClick={props.onRefresh} disabled={props.pending === "refresh"}>Retry</KitButton>}
    </>;
  }
  const { flow, window, units, pending } = props;
  return (
    <div className={styles.activity}>
      <section className={styles.section} aria-labelledby={`${props.launchId}-flow`}>
        <h3 className={styles.heading} id={`${props.launchId}-flow`}>Flow</h3>
        <DataState
          state={sectionOf(flowDisplay(flow))}
          subject="flow"
          loading="Loading trade flow"
          recovery="Use Refresh activity to try again."
        >
          {(view) => <FlowSummary view={view} window={window} units={units} onWindow={props.onWindow} />}
        </DataState>
      </section>
      <LaunchActivity props={props} />
      <KitButton
        variant="line"
        onClick={props.onRefresh}
        disabled={pending === "refresh"}
        aria-busy={pending === "refresh" || undefined}
      >
        {pending === "refresh" ? <LoadingIndicator label="Refreshing activity">Refresh activity</LoadingIndicator> : "Refresh activity"}
      </KitButton>
    </div>
  );
}

const INITIAL_ACTIVITY_BUDGET = 200;

/** Trades use the same paged feed; lifecycle records remain in the detailed ledger. */
function useTradePaging(props: ActivityViewProps, cursor: string | null | undefined, failed: boolean) {
  const holdTape = props.tape?.hold;
  const [reading, setReading] = useState(false);
  const load = props.onMoreActivity;
  const hold = useCallback((active: boolean) => {
    setReading(active);
    holdTape?.(active);
  }, [holdTape]);
  const end = useEndReached(cursor && !reading && !failed && !props.pending ? load : null, cursor ?? "", 160, "[data-activity-panel]");
  return { hold, end, load, reading };
}

function CompactTrades({ props }: Readonly<{ props: ActivityViewProps }>) {
  const filter = useState(true);
  const display = listDisplay(props.activity);
  const page = display.kind === "rows" ? display : null;
  const tape = props.tape;
  const cursor = page?.view.next;
  const failed = !!props.activity.moreFailed;
  const { hold, end, load, reading } = useTradePaging(props, cursor, failed);
  if (!tape?.recent.rows.length && !page) return <TradePlaceholder kind={display.kind} retry={props.onRefresh} />;
  const rows = page?.view.rows.filter(isActivityTrade) ?? tape?.recent.rows ?? [];
  const profileSource = props.confirmedActivity ? { launchId: props.launchId, activity: props.confirmedActivity } : undefined;
  return <>
    <TradeStatus props={props} stale={!!page?.stale} reading={reading} />
    <TradeList launchId={props.launchId} rows={rows} pageMarker={cursor ? end : undefined} activityCount={page?.view.rows.length}
      units={props.units} explorer={props.explorer} profileSource={profileSource} next={cursor ?? null}
      entering={tape?.recent.entering} slide={tape?.recent.slide} hold={hold} filter={props.smallTradeFilter ?? filter} />
    {!reading && <HistoryMore load={cursor ? load : undefined} disabled={!!props.pending}
      loading={props.pending === "more-activity"} label="Loading trades" retry={failed ? "Retry older trades" : undefined} />}
  </>;
}

function TradePlaceholder({ kind, retry }: Readonly<{ kind: string; retry: () => void }>) {
  if (kind === "loading") return <TradeListSkeleton />;
  if (kind === "unavailable") return <EmptyState title="Trades couldn’t load" role="alert" action={<KitButton size="sm" onClick={retry}>Try again</KitButton>} />;
  return <EmptyState icon={<SwapIcon />} title="No trades in the loaded activity" />;
}

/** A reconnect can leave a gap longer than one page. Follow it automatically
 * at the live edge, but let someone reading older trades decide when to return. */
function TradeGap({ onShow, reading }: Readonly<{ onShow: () => void; reading: boolean }>) {
  const marker = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = marker.current?.closest<HTMLElement>("[data-activity-panel]");
    if (panel && !panel.hidden && panel.scrollTop <= 24 && !reading) onShow();
  }, [reading, onShow]);
  return <div ref={marker} className={styles.tradeGap}>
    <KitButton size="sm" onClick={() => {
      const panel = marker.current?.closest<HTMLElement>("[data-activity-panel]");
      if (panel) panel.scrollTop = 0;
      onShow();
    }}>↑ Show latest trades</KitButton>
  </div>;
}

function TradeStatus({ props, stale, reading }: Readonly<{ props: ActivityViewProps; stale: boolean; reading: boolean }>) {
  return <>
    {props.status && !stale && <span role="status" className={props.status === "live" || props.status === "connecting" ? "sr-only" : styles.connection}>{connection[props.status]}</span>}
    {stale && <p className={styles.note} role="status">Trade updates delayed. <KitButton size="sm" onClick={props.onRefresh}>Retry</KitButton></p>}
    {props.activity.newer && <TradeGap onShow={props.onShowNewerActivity} reading={reading || !!props.anchor} />}
  </>;
}

type TradeListProps = Readonly<{
  launchId?: string;
  units: ActivityUnits;
  explorer: TradeExplorer;
  profileSource?: Readonly<{ launchId: string; activity: ListState<ActivityRow> }>;
  next: string | null;
}>;

/** A row flung past is not read. */
const SEEN_MS = 150;
const NO_CONFIRMED_ACTIVITY = initialList<ActivityRow>();

function tradeUnits(units: ActivityUnits, quote?: TradeQuoteUnits): ActivityUnits {
  if (!quote || quote.quoteType === units.quoteType) return units;
  return { ...units, ...quote, quoteUsd: null };
}

export const TradeList = memo(function TradeList({ launchId, rows, availableRows, history, units, explorer, profileSource, next, entering, leaving, slide, hold, filter, quotes, pageMarker, activityCount = 0 }: TradeListProps & Readonly<{
  rows: readonly ActivityRow[];
  availableRows?: readonly ActivityRow[];
  history?: PoolHistory;
  pageMarker?: (node: HTMLElement | null) => void;
  activityCount?: number;
  entering?: string | null;
  leaving?: ActivityRow | null;
  slide?: boolean;
  hold?: (hold: boolean) => void;
  filter?: SmallTradeFilter;
  quotes?: ReadonlyMap<string, TradeQuoteUnits>;
}>) {
  const currency = useCoinPriceCurrency();
  const worth = tradeWorth(useContext(ChartMarketCapSupply));
  const ownFilter = useState(true);
  const [limit, setLimit] = useState(25);
  const inspect = useFillFilter((row: ActivityRow) => {
    const quote = tradeUnits(units, quotes?.get(row.position));
    return {
      id: row.position, address: row.actor ?? null, side: tradeSide(row), timestampMs: row.timestampMs,
      usd: executionUsd(row.volumeUsd, quote.quoteType, exactAtoms(row.amounts.quote, quote.quoteDecimals)),
      atoms: row.amounts.meme?.toString() ?? null, decimals: units.memeDecimals,
    };
  });
  const visibility = useTradeVisibility(rows, availableRows,
    (row, floor) => {
      const quote = tradeUnits(units, quotes?.get(row.position));
      const quoteUsd = dustQuoteUsd(quote.quoteType, currency, quote.quoteUsd);
      return isTradeUnderDollar({ usd: recordedTradeUsd(row.volumeUsd), quote: row.amounts.quote, decimals: quote.quoteDecimals, quoteUsd }, floor);
    },
    filter ?? ownFilter, inspect,
  );
  // The newest trades are read together and kept fresh. An older one is read once, when its row is seen.
  const newest = visibility.rows.slice(0, RECENT_TRADES_LIMIT);
  const { profiles, sellReturns } = useTraderProfiles(profileSource?.launchId ?? "", profileSource?.activity ?? NO_CONFIRMED_ACTIVITY, profileSource !== undefined, newest, leaving);
  const [seen, observe] = useRowsInView(profileSource !== undefined, SEEN_MS);
  usePublishWalletSellReturns(sellReturns);
  // Keep the chart's return markers current even before the first visit to Trades.
  const requested = useContext(TradeListRequested);
  // A page can include protocol records and filtered trades. Fill the first 25 visible
  // trades, then leave all older pages to Show more.
  // Bound automatic reads when almost the whole history is under the selected floor.
  if (!requested) return null;
  const page = history ? { limit, onReading: history.onReading, footer: (visible: number) =>
    <PoolHistoryMore history={history} visible={visible} held={visibility.held}
      limit={limit} reveal={() => setLimit(value => value + 25)} /> } : undefined;
  const fill = visibility.rows.length < 25 && activityCount < INITIAL_ACTIVITY_BUDGET;
  return <>
    {fill && pageMarker && <div aria-hidden="true" data-trade-page="" ref={pageMarker} className={styles.pageMarker} />}
    {!rows.length ? <EmptyState icon={<SwapIcon />} title={next ? "No trades in this page of activity" : "No trades in the loaded activity"} /> :
    <CompactTradeList page={page} visibility={visibility} marketSide={tradeSide} worth={worth} entering={entering} leaving={leaving} slide={slide} hold={hold}>
    {(row, state) => <LaunchTradeRow launchId={launchId} key={row.position} {...state} row={row} units={tradeUnits(units, quotes?.get(row.position))} explorer={explorer}
      sellReturn={row.kind === "curve_sell" ? sellReturns[row.position] : undefined}
      observe={observe}
      seen={seen?.has(row.position) ?? false}
      profile={newest.includes(row) || row === leaving ? profiles[traderProfileKey({ address: row.actor ?? "", timestampMs: row.timestampMs })] ?? null : undefined}
    />}
    </CompactTradeList>}
    {!rows.length && page?.footer(0)}
  </>;
});

type PoolHistory = Readonly<{ onReading: (reading: boolean) => void; scanned: number; pending: boolean; failed: boolean; load?: () => void }>;

function PoolHistoryMore({ history, visible, held, limit, reveal }: Readonly<{
  history: PoolHistory; visible: number; held: boolean; limit: number; reveal: () => void;
}>) {
  const { pending, failed, scanned, load } = history;
  const buffered = visible > limit;
  const autoFill = !held && !pending && !failed && visible < limit && scanned < INITIAL_ACTIVITY_BUDGET + limit - 25;
  useEffect(() => {
    if (autoFill) load?.();
  }, [autoFill, load]);
  if (!buffered && !load && !pending) return null;
  function showMore() {
    if (!buffered) load?.();
    if (buffered || !failed) reveal();
  }
  return <HistoryMore load={showMore} disabled={held && !buffered} loading={!buffered && pending}
    retry={!buffered && failed ? "Retry older trades" : undefined} label="Loading more trades" />;
}

function tradeSide(row: ActivityRow) {
  return row.kind === "curve_sell" || row.kind === "venue_sell" ? "sell" : "buy";
}

function executionFigures(row: ActivityRow, units: ActivityUnits, supply: MarketCapSupply | null | undefined) {
  const paid = exactAtoms(row.amounts.quote, units.quoteDecimals);
  const usd = executionUsd(row.volumeUsd, units.quoteType, paid);
  const amount = exactAtoms(row.amounts.meme, units.memeDecimals);
  return {
    value: usd ? readableUsd(usd) : paid ? compactTradeValue(paid, units.quoteSymbol) : "—",
    worth: tradeWorth(supply),
    at: usd && amount ? filledAt(exactDecimal(usd)!, amount, supply) : null,
  };
}

/** The market cap a fill of `coins` for `usd` was made at, or its price for a coin with no supply to count. Null while the supply is read. */
export function filledAt(usd: Exact, coins: Exact, supply: MarketCapSupply | null | undefined): string | null {
  if (supply === undefined) return null;
  // Same circulating supply as the chart. The feed has the fill, not a historical supply snapshot.
  const circulating = coinsInCirculation(supply);
  if (circulating) {
    const cap = divideExact(multiplyExact(usd, circulating), coins);
    return cap && readableUsd(exactText(cap));
  }
  const price = divideExact(usd, coins);
  return price && readableUsdPrice(exactText(price));
}

function coinsInCirculation(supply: MarketCapSupply | null | undefined) {
  const coins = supply && exactAtoms(supply.atoms, supply.decimals);
  return coins?.n ? coins : null;
}

/** A trade shows its market cap, or its price once the page knows it has no supply to count (SUI). One word for the whole list. */
export function tradeWorth(supply: MarketCapSupply | null | undefined): TradeWorthUnit {
  return supply === undefined || coinsInCirculation(supply) ? "MC" : "Price";
}

const LaunchTradeRow = memo(function LaunchTradeRow({ launchId, row, units, explorer, profile: given, seen, observe, sellReturn, ...state }: TradeRowState & Readonly<{
  launchId?: string;
  row: ActivityRow;
  units: ActivityUnits;
  explorer: TradeExplorer;
  /** Who made one of the newest trades, null when nobody is named. Undefined for an older one: its row asks. */
  profile: TraderProfile | null | undefined;
  /** The row is on screen. */
  seen: boolean;
  observe: (row: HTMLElement | null) => (() => void) | undefined;
  sellReturn?: SellReturn;
}>) {
  const asked = useTraderProfile(row, seen && given === undefined);
  const profile = given === undefined ? asked : given;
  const supply = useContext(ChartMarketCapSupply);
  const deployer = useLaunchWallet();
  const labels = tradeWalletLabels(row, deployer);
  return <CompactTradeRow
    tags={labels}
    figures={{
      href: launchId ? `/coin/${launchId}?activity=${row.position}` : undefined,
      ...executionFigures(row, units, supply),
    }}
    {...state}
    position={row.position}
    observe={observe}
    side={tradeSide(row)}
    trader={row.actor ? <WalletAddress address={row.actor} row={row} label="trader address" tagWords
      copyName={profile ? `@${profile.callsign}` : shortId(row.actor)} /> : <span className={styles.tradeWallet}>Unknown trader</span>}
    profile={profile}
    sellReturn={sellReturn}
    wallet={row.actor}
    timestampMs={row.timestampMs}
    tokens={<ActivityAmount amount={row.amounts.meme} fee={row.fees?.meme} {...unitOf(units, "meme")} compact iconOnly />}
    quote={<ActivityAmount amount={row.amounts.quote} fee={row.fees?.quote} {...unitOf(units, "quote")} compact iconOnly />}
    digest={row.digest}
    explorer={explorer}
  />;
});
