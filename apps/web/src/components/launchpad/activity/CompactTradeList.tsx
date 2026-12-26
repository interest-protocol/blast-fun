import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import Link from "next/link";
import { ChartLineIcon, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { tradeAge } from "./trade-age.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { ControlChevron } from "#web/components/blast-ui/ControlChevron.tsx";
import clsx from "clsx";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { explorerTransactionUrl as socialTransactionUrl } from "@blast/core/lib/explorer.ts";
import { bxAgo, countWords } from "@blast/core/lib/format.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { SocialExplorer } from "@blast/core/modules/social/contracts/settings.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { RECENT_TRADES_LIMIT, type SellReturn as SellResult, type TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { atomsGrouped, NO_VALUE } from "@blast/core/web/format.ts";
import type { Exact } from "@blast/core/web/exact-amount.ts";
import { IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { SellReturn } from "#web/components/blast-ui/SellReturn.tsx";
import { SkeletonBox, SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import { formatAmountShort } from "../coin/coin-format";
import primitives from "../primitives/primitives.module.css";
import { explorerTransactionUrl } from "../transaction/explorer";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { OnlySmallTrades, SmallTradesHidden, SmallTradesPending, SmallTradeSwitch } from "./SmallTradeSwitch";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { tradeFloor } from "./small-trades";
import { usePoolTradeTint, useTradeSlide } from "./use-trade-slide";
import { useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { ConceptCorner, type WalletConcept } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import styles from "./Activity.module.css";

export type TransactionExplorer = Readonly<{ environment: string; explorer: Readonly<{ baseUrl: string }> }>;

export type TradeExplorer = TransactionExplorer | SocialExplorer | null;

export function Transaction({ digest, explorer, iconOnly }: Readonly<{ digest: string; explorer: TradeExplorer; iconOnly?: boolean }>) {
  const { explorer: choice } = useDevicePrefs();
  // The builder compares `environment` with "non-production" only; any other value is held to https.
  const url = typeof explorer === "string"
    ? socialTransactionUrl(explorer, digest)
    : explorer && explorerTransactionUrl(explorer as Parameters<typeof explorerTransactionUrl>[0], digest, choice);
  const short = `${digest.slice(0, 6)}…${digest.slice(-4)}`;
  if (!url && iconOnly) return null;
  if (!url) {
    return (
      <span>
        <code className={styles.mono} aria-hidden="true">{short}</code>
        <span className={primitives.srOnly}>{digest}</span>
      </span>
    );
  }
  return <TransactionLink href={url} />;
}

export function TradeListSkeleton({ count = RECENT_TRADES_LIMIT }: Readonly<{ count?: number }> = {}) {
  return <SkeletonRows label="Reading trades" count={count} className={clsx(styles.tradeList, styles.tradeLoading)} rowClassName={styles.tradeRow}>
    <span className={styles.tradeType}><SkeletonText>Buy or sell</SkeletonText></span>
    <span className={styles.trader}>
      <SkeletonBox className={styles.defaultAvatar} round />
      <SkeletonText>Trader address</SkeletonText>
    </span>
    <span className={styles.tradeAmount}><SkeletonText>Trade amounts</SkeletonText></span>
    <span className={styles.tradeLink}><SkeletonBox className={styles.defaultAvatar} /></span>
  </SkeletonRows>;
}

/** A trader's face opens who they are: their Blast profile, or else their wallet on the viewer's explorer. */
function TraderAvatar({ profile, wallet, compact, tags }: Readonly<{ profile: TraderProfile | null; wallet: string | null; compact?: boolean; tags?: readonly WalletConcept[] }>) {
  const explorer = useWalletExplorer(profile ? null : wallet);
  const corner = tags && <ConceptCorner concepts={tags} />;
  if (profile) {
    return <IconButtonLink size="lg" className={styles.traderFace} href={profilePagePath(profile.callsign)} aria-label={`View @${profile.callsign}’s Blast profile`}>
      <span className={styles.faceTag}><AvatarBall name={profile.callsign} src={profile.avatarUrl} tone={buyerTone(profile.callsign)} size={compact ? "xs" : "sm"} decorative />{corner}</span>
    </IconButtonLink>;
  }
  if (!explorer) return <span className={styles.defaultAvatar} role="img" aria-label="Wallet trader"><span className={styles.faceTag}>{wallet ? <AvatarBall name={wallet} size={compact ? "xs" : "sm"} decorative /> : <WalletIcon />}{corner}</span></span>;
  return <IconButtonLink size="lg" className={styles.traderFace} href={explorer.url} rel="noopener noreferrer" target="_blank" aria-label={explorer.label} title={explorer.label}>
    <span className={styles.faceTag}><AvatarBall name={wallet!} size={compact ? "xs" : "sm"} decorative />{corner}</span>
  </IconButtonLink>;
}

const TradeInspectContext = createContext<(open: boolean) => void>(() => {});

export const useTradeInspector = () => useContext(TradeInspectContext);

export type TradeRowState = Readonly<{
  entering: boolean;
  leaving: boolean;
}>;

/**
 * `isUnder(row, floor)`: the row is a trade proven under `floor` dollars. Tiny trades never show; with
 * the "Hide trades under $1" switch on (its state owned by whoever reads the rows), dust does not either.
 */
export function useTradeVisibility<Row extends { position: string }>(
  rows: readonly Row[],
  availableRows: readonly Row[] | undefined,
  isUnder: (row: Row, floor: Exact) => boolean,
  [hideSmallTrades, setHideSmallTrades]: readonly [boolean, (hide: boolean) => void],
) {
  const [heldRows, setHeldRows] = useState<readonly Row[] | null>(null);
  const floor = tradeFloor(hideSmallTrades);
  const hidden = (row: Row) => isUnder(row, floor);
  const visibleRows = heldRows ?? filteredTrades(rows, availableRows, hidden);
  const holdRows = useCallback((active: boolean) => {
    setHeldRows((previous) => active ? previous ?? visibleRows : null);
  }, [visibleRows]);
  return {
    rows: visibleRows,
    /** The switch hides every loaded trade: the list has trades, all of them under $1. */
    onlySmall: hideSmallTrades && visibleRows.length === 0 &&
      filteredTrades(rows, availableRows, (row) => isUnder(row, tradeFloor(false))).length > 0,
    held: heldRows !== null,
    holdRows,
    hideSmallTrades,
    changeFilter(checked: boolean) {
      setHeldRows(null);
      setHideSmallTrades(checked);
    },
    allows: (row: Row) => !hidden(row),
  };
}

/** Count the rows being read, excluding the previous tick still animating off the list. */
function TradeCounts<Row>({ rows, side }: Readonly<{ rows: readonly Row[]; side: (row: Row) => "buy" | "sell" }>) {
  const buys = rows.reduce((count, row) => side(row) === "buy" ? count + 1 : count, 0);
  const sells = rows.length - buys;
  return <div className={styles.tradeCounts} role="group" aria-label="Trades shown">
    <span>{buys} {buys === 1 ? "buy" : "buys"}</span>
    <span>{sells} {sells === 1 ? "sell" : "sells"}</span>
  </div>;
}

function withLeavingTrade<Row extends { position: string }>(shown: readonly Row[], leaving: Row | null | undefined, allows: (row: Row) => boolean) {
  return leaving && allows(leaving) && !shown.some(row => row.position === leaving.position) ? [...shown, leaving] : shown;
}

function useReadingPosition(list: RefObject<HTMLOListElement | null>, visibleRows: readonly { position: string }[], enabled: boolean, onReading?: (reading: boolean) => void) {
  const [readingFrom, setReadingFrom] = useState<string | null>(null);
  const firstPosition = visibleRows[0]?.position;
  const scrollport = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const panel = list.current?.closest<HTMLElement>("[data-activity-panel]");
    if (!panel || !enabled || !firstPosition) return;
    scrollport.current = panel;
    function remember() {
      const reading = panel!.scrollTop > 24;
      onReading?.(reading);
      setReadingFrom(previous => reading ? previous ?? firstPosition! : null);
    }
    panel.addEventListener("scroll", remember, { passive: true });
    return () => panel.removeEventListener("scroll", remember);
  }, [enabled, firstPosition, list, onReading]);
  const offset = readingFrom ? Math.max(0, visibleRows.findIndex(row => row.position === readingFrom)) : 0;
  function showLatest() {
    if (scrollport.current) scrollport.current.scrollTop = 0;
    onReading?.(false);
    setReadingFrom(null);
  }
  return { offset, showLatest };
}

function useTradeMotion<Row extends { position: string }>(
  list: RefObject<HTMLOListElement | null>, head: Row | undefined, entering: string | null | undefined,
  held: boolean, slide: boolean | undefined, paged: boolean, marketSide?: (row: Row) => "buy" | "sell",
) {
  const arriving = !held && head && entering === head.position;
  const animate = arriving && slide;
  useTradeSlide(list, entering, animate);
  usePoolTradeTint(list, paged ? entering : null, arriving ? marketSide?.(head) : undefined);
  return animate;
}

/** Both launch types use the same motion, focus hold and row spacing. */
export function CompactTradeList<Row extends { position: string }>({
  visibility, page, entering, leaving, slide, hold, marketSide, worth = "MC", filteredRead = false, allSmall = false, switching = false, failure, emptyTitle = "No trades to show yet", children,
}: Readonly<{
  page?: Readonly<{ limit: number; onReading?: ((reading: boolean) => void) | undefined; footer: (visible: number) => ReactNode }> | undefined;
  marketSide?: (row: Row) => "buy" | "sell";
  /** What the last figure of every row says: the rows' own `figures.worth`. */
  worth?: TradeWorthUnit;
  visibility: ReturnType<typeof useTradeVisibility<Row>>;
  /** With the switch on, the read leaves trades under $1 out of the rows, so an empty list proves nothing about them. */
  filteredRead?: boolean;
  /** The read proves every trade in the window is under $1, though it left them out of the rows. */
  allSmall?: boolean;
  /** The read for the switch's new setting has not answered yet: the rows are the old setting's. */
  switching?: boolean;
  /** That read failed: offer it again under the switch, which keeps focus, with the error's code. */
  failure?: TradeReadFailure;
  /** The title when the switch is off and nothing is listed. */
  emptyTitle?: string;
  entering?: string | null;
  leaving?: Row | null;
  slide?: boolean;
  hold?: (hold: boolean) => void;
  children: (row: Row, state: TradeRowState) => ReactNode;
}>) {
  const { rows: visibleRows, onlySmall, held, holdRows, hideSmallTrades, changeFilter, allows } = visibility;
  const list = useRef<HTMLOListElement>(null);
  const filterSwitch = useRef<HTMLButtonElement>(null);
  const keyboardFocus = useRef(false);
  const openInspectors = useRef(0);
  const updateHold = useCallback((active: boolean) => {
    holdRows(active);
    hold?.(active);
  }, [hold, holdRows]);
  const onInspect = useCallback((open: boolean) => {
    openInspectors.current += open ? 1 : -1;
    updateHold(keyboardFocus.current || openInspectors.current > 0);
  }, [updateHold]);
  const { offset, showLatest } = useReadingPosition(list, visibleRows, !!marketSide, page?.onReading);
  const animate = useTradeMotion(list, visibleRows[0], entering, held || offset > 0, slide, !!page, marketSide);

  const shown = visibleRows.slice(offset, page ? offset + page.limit : undefined);
  const rendered = withLeavingTrade(shown, animate ? leaving : null, allows);
  const lastFailure = useHeldFailure(failure, switching);
  const empty = emptyTrades({ switching, failed: failure !== undefined, onlySmall: onlySmall || (hideSmallTrades && allSmall), hidden: hideSmallTrades && filteredRead });
  return <>
    {marketSide ? <div className={styles.tradeColumns}>
      {offset > 0 && <KitButton className={styles.newTrades} size="sm" variant="default" onClick={showLatest}>↑ {offset} new {offset === 1 ? "trade" : "trades"}</KitButton>}
      <span>Side</span><span>Age</span><span>Trader</span><span>Value</span><span className={styles.tradeCap}>{worth}</span>
      {visibleRows.length > 0 && <TradeCounts rows={shown} side={marketSide} />}
      <SmallTradeSwitch compact ref={filterSwitch} checked={hideSmallTrades} onCheckedChange={changeFilter} />
    </div> : <SmallTradeSwitch ref={filterSwitch} checked={hideSmallTrades} onCheckedChange={changeFilter} />}
    {visibleRows.length ? (
      <TradeInspectContext value={onInspect}>
        <div className={styles.tradeViewport} data-market-table={marketSide ? "" : undefined}>
          <ol ref={list} className={styles.tradeList} aria-label="Recent trades"
            onFocusCapture={(event) => {
              keyboardFocus.current = event.target.matches(":focus-visible");
              updateHold(keyboardFocus.current || openInspectors.current > 0);
            }}
            onBlurCapture={(event) => {
              if (event.currentTarget.contains(event.relatedTarget)) return;
              keyboardFocus.current = false;
              updateHold(openInspectors.current > 0);
            }}
          >
            {rendered.map((row) => children(row, {
              entering: !page && row.position === entering, leaving: row === leaving,
            }))}
          </ol>
        </div>
      </TradeInspectContext>
    ) : <NoVisibleTrades state={empty} filter={filterSwitch} onShow={() => changeFilter(false)} failure={lastFailure} emptyTitle={emptyTitle} />}
    {page?.footer(visibleRows.length - offset)}
  </>;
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
function NoVisibleTrades({ state, filter, onShow, failure, emptyTitle }: Readonly<{
  state: EmptyTrades;
  emptyTitle: string;
  filter: RefObject<HTMLButtonElement | null>;
  onShow: () => void;
  failure?: TradeReadFailure;
}>) {
  if (state === "switching") return <SmallTradesPending>{failure ? tradeFailureCode(failure) : null}</SmallTradesPending>;
  if (state === "failed") return <EmptyState compact role="alert" title={TRADES_UNAVAILABLE} action={<KitButton size="sm" onClick={() => {
    // The button leaves as the read starts: focus moves to the switch first, as Show small trades does.
    filter.current?.focus();
    failure?.retry();
  }}>Try again</KitButton>}>
    {failure ? tradeFailureCode(failure) : null}
  </EmptyState>;
  if (state === "onlySmall") return <OnlySmallTrades filter={filter} onShow={onShow} />;
  if (state === "hidden") return <SmallTradesHidden filter={filter} onShow={onShow} />;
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

type RowProps = TradeRowState & Readonly<{
  /** Tells the list that this row, the trade at `position`, is on screen. */
  observe?: (row: HTMLElement | null) => (() => void) | undefined;
  position?: string;
  side: "buy" | "sell";
  /** The trader's wallet tags (Dev first), worn on the avatar's corner. */
  tags?: readonly WalletConcept[];
  sellReturn?: SellResult;
  trader: ReactNode;
  profile: TraderProfile | null;
  /** The trader's wallet, when the row knows it: a trader with no profile links to it on the explorer. */
  wallet?: string | null;
  timestampMs: number;
  tokens: ReactNode;
  quote: ReactNode;
  digest: string | null;
  explorer: TradeExplorer;
}>;

/** The market cap a trade was filled at, or its price for a coin whose supply is unknown. */
export type TradeWorthUnit = "MC" | "Price";

const WORTH_WORDS = {
  MC: { label: "Market cap", spoken: "market cap", explain: "Fill price × current circulating supply" },
  Price: { label: "Price", spoken: "price", explain: "Dollars paid for one coin" },
} as const;

type TradeFigures = Readonly<{ href?: string; value: string; worth: TradeWorthUnit; at: string | null }>;

export function CompactTradeRow({ figures, ...props }: RowProps & Readonly<{ figures?: TradeFigures }>) {
  return figures ? <MarketTradeRow {...props} figures={figures} /> : <InlineTradeRow {...props} />;
}

function MarketTradeRow({ observe, position, side, tags, trader, profile, figures, sellReturn, wallet = null, timestampMs, tokens, quote, digest, explorer, entering, leaving }: RowProps & Readonly<{
  figures: TradeFigures;
}>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const onInspect = useTradeInspector();
  useEffect(() => {
    if (!open) return;
    onInspect(true);
    return () => onInspect(false);
  }, [open, onInspect]);
  return <li ref={observe} data-stat={position} className={styles.tradeRow} data-live-trade={entering ? side : undefined} data-leaving={leaving || undefined} inert={leaving} aria-hidden={leaving || undefined}>
    <KitButton variant="text" className={styles.tradeSummary} aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
      <b data-side={side}>{side === "sell" ? "Sell" : "Buy"}</b>
      <span className="sr">{profile ? `@${profile.callsign}` : wallet ? `Wallet ending ${wallet.slice(-4)}` : "Unknown"}</span>
      <TradeWorth {...figures} />
      <ControlChevron />
    </KitButton>
    {figures.href
      ? <Link className={styles.tradeAge} href={figures.href} prefetch={false} title="Open this trade"><MarketAge at={timestampMs} /></Link>
      : <span className={styles.tradeAge}><MarketAge at={timestampMs} /></span>}
    <span className={styles.tradeIdentity}>
      <TraderAvatar profile={profile} wallet={wallet} tags={tags} compact />
      {trader}
    </span>
    {digest && explorer && <Transaction digest={digest} explorer={explorer} iconOnly />}
    <div id={id} aria-hidden={!open} inert={!open} className={styles.reveal}>
      <div className={styles.receiptClip}>
        <div className={styles.receipt}>
          <dl className={styles.execution}>
            <div><dt>{side === "sell" ? "Sold" : "Bought"}</dt><dd>{tokens}</dd></div>
            <div><dt>{side === "sell" ? "Received" : "Paid"}</dt><dd>{quote}</dd></div>
            <div title={WORTH_WORDS[figures.worth].explain}><dt>{WORTH_WORDS[figures.worth].label}</dt>
              <dd>{figures.at ?? "—"}</dd>
            </div>
          </dl>
          {sellReturn && <div><span>Return</span><SellReturn value={sellReturn} /></div>}
          <TraderPageRow profile={profile} wallet={wallet} />
        </div>
      </div>
    </div>
  </li>;
}

/** A phone's row has no room for the trader's face, so there the opened trade links to who they are. */
function TraderPageRow({ profile, wallet }: Readonly<{ profile: TraderProfile | null; wallet: string | null }>) {
  const href = profile ? profilePagePath(profile.callsign) : wallet && walletPagePath(wallet);
  if (!href) return null;
  return <div className={styles.traderPage}><span>Trader</span><KitButtonLink href={href} intent size="sm" variant="text">Profile</KitButtonLink></div>;
}

/** The fill's dollars, and the market cap or price it was filled at. The table's width decides which of the two places shows the second. */
function TradeWorth({ value, worth, at }: Pick<TradeFigures, "value" | "worth" | "at">) {
  return <>
    <span className={styles.tradeValue} title={value}>{value}
      {at && <span className={styles.fillCap}> at {at}{worth === "MC" && " MC"}</span>}
    </span>
    <span className={styles.tradeCap}>{at ?? "—"}<span className="sr"> {WORTH_WORDS[worth].spoken}</span></span>
  </>;
}

function MarketAge({ at }: Readonly<{ at: number }>) {
  const now = useCommitClock();
  const age = tradeAge(at, now);
  return <time dateTime={new Date(at).toISOString()} aria-label={now ? `Trade time, ${age.toLowerCase()}` : "Trade time"}>{tradeAge(at, now, true)}</time>;
}

function InlineTradeRow({
  side, trader, profile, sellReturn, wallet = null, timestampMs, tokens, quote, digest, explorer, entering, leaving,
}: RowProps) {
  return <li className={styles.tradeRow} data-live-trade={entering ? side : undefined} data-leaving={leaving || undefined} inert={leaving} aria-hidden={leaving || undefined}>
    <span className={styles.tradeType}>
      <b data-side={side}>{side === "sell" ? "Sell" : "Buy"}</b>{" · "}
      <TradeAge at={timestampMs} />
    </span>
    <span className={styles.trader}>
      <TraderAvatar profile={profile} wallet={wallet} />
      <span className={styles.traderText}>{trader}</span>
    </span>
    <span className={styles.tradeAmount}>
      <span className={styles.tradeLeg}>{tokens}</span>
      {quote != null && <>{" "}<span className={styles.tradeLeg}>for{" "}{quote}</span></>}
      {side === "sell" && sellReturn && <>{" "}<SellReturn value={sellReturn} /></>}
    </span>
    {digest ? <span className={styles.tradeLink}><Transaction digest={digest} explorer={explorer} /></span> : null}
  </li>;
}

/** The only part of a row that redraws each second: one shared clock serves every row's age. */
function TradeAge({ at }: Readonly<{ at: number }>) {
  const now = useCommitClock();
  const age = now === 0 ? undefined : bxAgo(at, now);
  return <DateStamp at={at} label="trade time" displayText={age} triggerLabel={tradeTimeButtonLabel(age)} />;
}

const ageUnits: Partial<Record<string, string>> = { s: "second", m: "minute", h: "hour", d: "day", y: "year" };

function tradeTimeButtonLabel(age?: string) {
  if (!age) return "Trade time";
  if (age === "now") return "Trade time, just now";
  const unit = ageUnits[age.slice(-1)];
  return unit ? `Trade time, ${countWords(Number(age.slice(0, -1)), unit, `${unit}s`)} ago` : "Trade time";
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
