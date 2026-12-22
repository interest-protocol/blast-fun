"use client";

import { detailCoins } from "#web/components/blast-ui/coin-motion.ts";
import clsx from "clsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { Activity, Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { WHOLE_MAP } from "#web/components/blast-ui/blocks/coin/map-view.ts";
import { useMapLocation } from "./map-location.ts";
import { GroupVisits } from "./GroupVisits.tsx";
import { CurrentMap } from "./CurrentMap.tsx";
import { useCoinLinks, useInView } from "./coin-linked-holders.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { HoldersShortcut } from "#web/components/blast-ui/blocks/coin/HoldersShortcut.tsx";
import { CurveSplit } from "./CurveSplit.tsx";
import { RecipientAddress } from "./RecipientAddress.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { saveListContent, useListContent, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";
import { TradeListRequested } from "#web/components/launchpad/activity/trade-list-requested.ts";
import { SectionBoundary } from "#web/components/launchpad/primitives/SectionBoundary.tsx";
export { ChartCard } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { PriceCurrencySelect } from "#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx";
import { readablePrice, readableUsd } from "#web/lib/market-format.ts";
import { formatChange } from "#web/components/presale-pages/sale-market-format.ts";
import { checkLabel, checkNote, judgedChecks, type CheckStats } from "./coin-risk.ts";
import { TOP10_NOTE, type CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { SupplyBar } from "#web/components/blast-ui/blocks/coin/SupplyBar.tsx";
import { HoldersMapSwitch, LinkedCheckRow, type HoldersView } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { linkedCheckState, withFewHolders, type LinkedUnits, type LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { BuyerCheck } from "./CoinTopTraders.tsx";

import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

export function CoinCover({ cover }: Readonly<{ cover: Readonly<{ url: string; width: number; height: number }> }>) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === cover.url) return null;
  return <a className={styles.aboutCover} data-coin-cover="" aria-label="Open full cover" target="_blank" rel="noopener noreferrer" href={cover.url}>
    {/* Uploaded covers are sanitized WebP files. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img alt="" src={cover.url} referrerPolicy="no-referrer" width={cover.width} height={cover.height} loading="lazy" decoding="async" onError={() => setFailed(cover.url)} ref={(image) => {
      // A cached failure can finish before hydration attaches the error handler.
      if (image?.complete && image.naturalWidth === 0) setFailed(cover.url);
    }} />
  </a>;
}

/** `compact`: on a phone, one row of mark, name, stage and actions; the page shows the byline's creator and address elsewhere. */
export function CoinIdentityHeader({ coin, name, symbol, status, graduated, mark, actions, children, trailing, compact = false, metadataInChart = false }: Readonly<{
  coin: Parameters<typeof CoinMark>[0]["coin"];
  name: string | null;
  symbol: string | null;
  status: string;
  graduated: boolean;
  mark?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  /** After the coin type: the byline's last item, so a late width change moves nothing after it. */
  trailing?: ReactNode;
  compact?: boolean;
  metadataInChart?: boolean;
}>) {
  return (
    <div className={styles.identity} data-coin-identity="" ref={node => { if (node && coin.coinType) detailCoins.set(node, coin.coinType); }} data-compact={compact || undefined}>
      <span className={styles.heroMark}><CoinMark detail coin={coin} size={55} /></span>
      <PageHeader
        title={<CoinIdentityTitle name={name} symbol={symbol} mark={mark} />}
        sub={<span className={styles.byline}>
          {status ? <span className="status" data-tone={graduated ? "live" : "upcoming"}>{status}</span> : null}
          {!metadataInChart && <>{children}<CoinTypeTag coinType={coin.coinType} />{trailing}</>}
        </span>}
      />
      {actions ? <div className={styles.identityActions}>{actions}</div> : null}
    </div>
  );
}

function CoinIdentityTitle({ name, symbol, mark }: Readonly<{ name: string | null; symbol: string | null; mark?: ReactNode }>) {
  const tickerOnly = symbol && (!name || name.trim().toLowerCase() === symbol.trim().toLowerCase());
  return <span className={styles.coinName} data-has-symbol={symbol ? "" : undefined}>
    {tickerOnly ? <span className="ticker">${symbol}</span> : <CopyValue value={name ?? ""} label="coin name" description={symbol ? `$${symbol}` : undefined} triggerLabel={`${symbol ? `$${symbol}. ` : ""}${name}. Copy the full name`}><span className={styles.coinNameText}>{name}</span>{symbol && <span className={clsx("ticker", styles.mobileCoinSymbol)}>${symbol}</span>}</CopyValue>}
    <small className="coinNamed">
      {symbol && !tickerOnly ? <span className={clsx("ticker", styles.secondaryCoinSymbol)}>${symbol}</span> : null}
      {mark}
    </small>
  </span>;
}

type NumberTiming = Readonly<{ pending: boolean; asOf?: number | null; maxAgeMs?: number }>;

function numberTiming(timing: NumberTiming | undefined) {
  return {
    "data-timing-state": timing && (timing.pending ? "pending" : "settled"),
    "data-timing-as-of": timing?.asOf ?? undefined,
    "data-timing-max-age-ms": timing?.maxAgeMs,
  };
}

export function CoinPriceFigure({ price, tradeId, quoteSymbol, quoteMark }: Readonly<{
  price: string; tradeId: string | null; quoteSymbol?: string; quoteMark?: ReactNode;
}>) {
  const { amountsHidden } = useShellPrefs();
  if (amountsHidden) return <>{HIDDEN_AMOUNT}</>;
  const formatted = readablePrice(price);
  return <span className={styles.priceFigure}>
    <LiveFigureCue tradeId={tradeId} value={price}>
      {quoteSymbol ? <span className={styles.amount}>{formatted}{quoteMark ?? <span>{quoteSymbol}</span>}</span> : `$${formatted}`}
    </LiveFigureCue>
  </span>;
}

/** A market cap in USD, short ($84.2K), cued when the shown figure moves; hidden with the trader's amounts. */
export function CoinCapFigure({ cap, tradeId }: Readonly<{ cap: string; tradeId: string | null }>) {
  const { amountsHidden } = useShellPrefs();
  if (amountsHidden) return <>{HIDDEN_AMOUNT}</>;
  const label = readableUsd(cap);
  return <span className={styles.priceFigure}><LiveFigureCue tradeId={tradeId} value={label}>{label}</LiveFigureCue></span>;
}

/** The last confirmed price, kept while the live price waits for a newer checkpoint. */
export function useLastPrice(price: string | null | undefined): string | null {
  const [last, setLast] = useState(price ?? null);
  if (price != null && price !== last) setLast(price);
  return price ?? last;
}

function PriceSlot({ price, reserve }: Readonly<{ price: ReactNode; reserve?: ReactNode }>) {
  if (reserve == null) return <strong>{price}</strong>;
  return <div className={styles.priceHold}><strong>{price}</strong><strong aria-hidden="true">{reserve}</strong></div>;
}

/** Marks a row that shows the unit (the currency switch, or a visible figure), so a chart beside it may drop its unit title. */
function showsUnit(switchShown: boolean, priceNamesUnit: boolean, amountsHidden: boolean): "" | undefined {
  return switchShown || (priceNamesUnit && !amountsHidden) ? "" : undefined;
}

/**
 * `reserve` is the last confirmed figure. While `price` waits with "—", the
 * row keeps that figure's space, unseen, so the content below does not move.
 * `priceNamesUnit`: the price is a figure that shows its unit ($ or the quote symbol), not a placeholder.
 */
export type PriceMoveLabel = Readonly<{ value: ReactNode; direction?: "up" | "down" }>;

/** A move's size with no direction: held unseen in a move's slot while its figure waits, so nothing below shifts when it lands. */
const HELD_CHANGE: PriceMoveLabel = { value: <>{formatChange(0)} <span>24h</span></> };

/**
 * The price's move, green or red; hidden with the trader's amounts. `held`: kept unseen while an
 * older price holds the slot. With no `change`, a move-sized slot is held unseen while it waits.
 */
export function PriceChange({ change, held }: Readonly<{ change?: PriceMoveLabel | null; held?: true }>) {
  const { amountsHidden } = useShellPrefs();
  if (amountsHidden) return null;
  const hold = held || !change ? true : undefined;
  const shown = change ?? HELD_CHANGE;
  return <span className={styles.priceChange} data-direction={shown.direction} data-held={hold} aria-hidden={hold}>{shown.value}</span>;
}

/** The headline's market cap: its figure, and the last confirmed one held unseen while it waits. */
/** `explain`: which supply the cap counts and how it differs from FDV, opened from the "Market cap" label. */
export type CapFigure = Readonly<{ figure: ReactNode; reserve?: ReactNode; explain?: string }>;

/**
 * `cap`: the market cap leads, the price small beside it in the chosen currency; while the rate is
 * read its figure is a dash. Null once the rate read ends with no rate: the price leads. Left out on
 * a page with no supply, or none in circulation: the price alone.
 * `change`: the move; undefined while it is on its way (beside a market cap its space is held unseen), null when there is none.
 * `coinHeader`: group the headline and put the holder on its own line. A sale chart also accepts a
 * holder but keeps the price and holder together beside its independent currency controls.
 */
export function MarketPriceRow({ price, reserve, priceLabel = "Price", change, activity, showCurrency = true, priceNamesUnit = false, cap, holder, facts, coinHeader = false, timing, reserveCurrency, delayed = false }: Readonly<{
  price: ReactNode; reserve?: ReactNode; priceLabel?: string; change?: PriceMoveLabel | null;
  activity?: ReactNode; showCurrency?: boolean; priceNamesUnit?: boolean; cap?: CapFigure | null; holder?: ReactNode; coinHeader?: boolean; timing?: NumberTiming; reserveCurrency?: string;
  /** A coin header's market facts under the cap (`HeaderFacts`): liquidity, the day's volume, holders, ATH. */
  facts?: ReactNode;
  /** The figures stay but live data stopped: an amber word stands in a label's place, so nothing moves. */
  delayed?: boolean;
}>) {
  const { amountsHidden } = useShellPrefs();
  const displayCurrency = useCoinPriceCurrency();
  const currency = showCurrency ? displayCurrency : null;
  const quoteSymbol = currency?.quoteSymbol ?? reserveCurrency;
  const hasPrice = price != null;
  if (!hasPrice && quoteSymbol == null && !activity) return null;
  return <div className={styles.marketPriceRow} data-unit-shown={showsUnit(currency != null, priceNamesUnit || cap != null, amountsHidden)}>
    {hasPrice || activity ? <div className={styles.marketPrice} data-delayed={delayed || undefined} {...numberTiming(amountsHidden ? undefined : timing)}>
      {hasPrice && <MarketFigures coinHeader={coinHeader} price={price} reserve={reserve} priceLabel={priceLabel} change={change} cap={cap} holder={holder} facts={facts} />}
      {activity}
      {coinHeader && <span className="sr-only" role="status">{delayed ? "Prices delayed" : ""}</span>}
    </div> : null}
    {quoteSymbol != null && <CurrencyControls coinHeader={coinHeader} currency={currency} quoteSymbol={quoteSymbol} />}
  </div>;
}

function CurrencyControls({ coinHeader, currency, quoteSymbol }: Readonly<{
  coinHeader: boolean; currency: ReturnType<typeof useCoinPriceCurrency>; quoteSymbol: string;
}>) {
  const currencyHeld = !currency;
  return <div className={styles.priceControls} aria-hidden={currencyHeld || undefined}>
      {coinHeader && currency ? <PriceCurrencySelect /> : <Segmented
        label="Price currency" size="sm"
        options={[["usd", "USD"], ["quote", quoteSymbol]]}
        value={currency?.currency ?? "usd"} onChange={(choice) => currency?.setCurrency(choice)}
        disabled={currencyHeld}
        optionDisabled={(choice) => choice === "usd" && currency?.rate === null && !currency.reading}
      />}
    </div>;
}

/** Reserve a pending move beside a cap. A confirmed absence (null) needs no space. */
function HeadlineChange({ cap, change, reserve }: Readonly<{
  cap?: CapFigure | null; change?: PriceMoveLabel | null; reserve?: ReactNode;
}>) {
  if (!change && !(cap && change === undefined)) return null;
  return <PriceChange change={change} held={reserve == null ? undefined : true} />;
}

/** The headline figure, its move and the secondary price. */
/** "Market cap" (opening what it counts, when the figure says) over a cap, the price's own label otherwise. */
function FigureLabel({ cap, priceLabel }: Readonly<{ cap?: CapFigure | null; priceLabel: string }>) {
  if (!cap) return priceLabel;
  return cap.explain ? <Explained note={cap.explain}>Market cap</Explained> : "Market cap";
}

function MarketFigures({ price, reserve, priceLabel, change, cap, holder, facts, coinHeader }: Readonly<{
  coinHeader: boolean;
  price: ReactNode; reserve?: ReactNode; priceLabel: string; change?: PriceMoveLabel | null; cap?: CapFigure | null; holder?: ReactNode; facts?: ReactNode;
}>) {
  const lead = cap ? cap.figure : price;
  const leadReserve = cap ? cap.reserve : reserve;
  const headline = <>
    <span className={coinHeader ? styles.quoteLabel : undefined} data-cap-label={coinHeader && cap ? "" : undefined}>
      <FigureLabel cap={cap} priceLabel={priceLabel} />
    </span>
    <PriceSlot price={lead} reserve={leadReserve} />
    <HeadlineChange cap={cap} change={change} reserve={leadReserve} />
  </>;
  const detail = cap !== undefined && <span className={styles.capPrice} data-cap-price="" aria-hidden={cap ? undefined : true}>
    {cap && <>
      <span className={coinHeader ? undefined : "sr-only"}>Price </span>
      <PriceSlot price={price} reserve={reserve} />
      {!coinHeader && holder}
    </>}
  </span>;
  if (!coinHeader) return <>{headline}{detail}</>;
  return <><div className={styles.quote} data-no-price={!cap && price === NO_VALUE}>{headline}</div>{detail}{facts}{cap && holder}</>;
}

export function Fact({ label, children, timing, linkHolders, note }: Readonly<{ label: string; children: ReactNode; timing?: NumberTiming; linkHolders?: boolean; note?: string }>) {
  const holders = linkHolders && label === "Holders" && typeof children === "string";
  const explained = note ?? (label === "Top 10" ? TOP10_NOTE : undefined);
  const name = explained ? <Explained note={explained}>{label}</Explained> : label;
  return <div data-market-fact={label} {...numberTiming(timing)}><dt>{name}</dt><dd>
    {holders ? <HoldersShortcut count={children} /> : children}
  </dd></div>;
}

/** One cell of the row: what it is called, what it reads, and when its number last moved. */
export type MarketFact = Readonly<{ label: string; value: ReactNode; timing?: NumberTiming; /** What the label means, opened from it. */ note?: string }>;

/** A fact whose figure has not arrived: the cell keeps its place without a number in it. */
export const ABSENT = <><span aria-hidden="true">&mdash;</span><span className="sr">No figure</span></>;

export function MarketOverview({
  fdv, fdvFigure, fdvTiming, holders, holdersFigure, volume, volumeFigure, supply, venue, tradeId = null, timing, facts: given,
}: Readonly<{
  fdv?: string | null; fdvFigure?: ReactNode; fdvTiming?: NumberTiming;
  holders?: number | null; holdersFigure?: ReactNode;
  volume?: string | null; volumeFigure?: ReactNode;
  supply?: ReactNode;
  venue?: string | null; tradeId?: string | null;
  timing?: NumberTiming;
  /**
   * The row this screen wants, in its own order, in place of the facts below. The coin page reads
   * Liquidity, 24h volume, Buyers, Holders and Top; a sale reads its own. Same row, same cells, so
   * the two screens cannot drift apart in how a figure is drawn -- only in which figures they show.
   */
  facts?: readonly MarketFact[];
}>) {
  const fdvLabel = fdv == null ? null : readableUsd(fdv);
  const fdvValue = fdvLabel === null ? fdvFigure : <LiveFigureCue tradeId={tradeId} value={fdvLabel}>{fdvFigure ?? fdvLabel}</LiveFigureCue>;
  const holdersValue = holders == null ? holdersFigure : holders.toLocaleString("en-US");
  const volumeValue = volumeFigure ?? (volume == null ? null : readableUsd(volume));
  const facts: readonly MarketFact[] = given ?? [
    { label: "FDV", value: fdvValue, timing: fdvTiming },
    { label: "Holders", value: holdersValue },
    { label: "Volume 24h", value: volumeValue },
    { label: "Supply", value: supply },
    { label: "DEX", value: venue ? <DexIdentity venue={venue} iconOnly size={18} /> : null },
  ];
  // A screen that names its own row holds that row's shape: a cell whose figure has not arrived
  // (`undefined`) keeps its place and draws a dash, so the row is the same width before and after a
  // read lands and the chart under it never moves. Only a cell this coin can never fill (`null`)
  // goes. The default row keeps dropping both, which is what a sale's row has always done with a
  // DEX it has no venue for, and what the screens built on it are written against.
  const available = given ? given.filter(({ value }) => value !== null) : facts.filter(({ value }) => value != null);
  if (available.length === 0) return null;
  return <section className={clsx(styles.card, styles.marketStats)} aria-label="Market overview" {...numberTiming(timing)}>
    <dl className={styles.stats}>
      {available.map(({ label, value, timing: factTiming, note }) => <Fact key={label} label={label} note={note} timing={factTiming} linkHolders={!!given}>{value ?? (given ? ABSENT : null)}</Fact>)}
    </dl>
  </section>;
}

/** The window's buying against its selling, as the board draws it under the plot. */
export type Pressure = Readonly<{ bought: number; sold: number; buyers: number; sellers: number; unpriced: number; window: string }>;

/**
 * Which way the window leaned, in one line a trader can read without arithmetic.
 *
 * The bar is dollars, the counts beside it are wallets: a window can be bought by one wallet and
 * sold by forty and still lean green, and that is the thing worth seeing, so both are on the screen
 * rather than one standing in for the other.
 *
 * A window with no priced trade draws no bar, because an empty bar reads as "balanced" when the
 * truth is "not known" -- but it keeps the band's height, so the chart above does not drop 30px
 * when a late read lands. Reserved and empty, never collapsed.
 */
/**
 * Dollars bought less dollars sold, with its own sign: "Net +$4.1K", "Net \u2212$920".
 *
 * A true minus sign, not a hyphen, because this sits beside percentages in the same line and a
 * hyphen reads as a dash between two figures. A net of nothing is "Net $0", not "Net +$0": a
 * window that bought and sold the same did not lean, and a plus sign would say it leaned up.
 */
function netText(pressure: Pressure): string {
  const net = pressure.bought - pressure.sold;
  const size = readableUsd(String(Math.abs(net)));
  return net === 0 ? `Net ${size}` : `Net ${net > 0 ? "+" : "\u2212"}${size}`;
}

export function PressureBar({ pressure }: Readonly<{ pressure: Pressure | null }>) {
  const { amountsHidden } = useShellPrefs();
  // Reserved by building the same band, not by a height typed in: an empty track (no fill, so it
  // cannot read as "balanced") and a blank row of the same shape, so the two states measure alike
  // whatever the font does.
  //
  // The same shape means all three cells, not one blank span. With one, the filled row and the
  // reserved row agreed only as long as the filled one stayed a single line; measured at 390px the
  // filled row ran to two and the band grew by 17px when a late read landed. The cells are here and
  // the CSS lays the row out in a fixed number of lines at each width, so neither state can wrap
  // into a height the other does not have.
  if (!pressure) return <div aria-hidden="true" className={styles.pressure} data-empty="">
    <div className={styles.pressureTrack} />
    <p className={styles.pressureRow}>
      {/* Three cells, because the filled row has three and a band at two shapes is a band that
          moves. `pressureReserve` is `dev`'s: under 21rem each side's wallet count wraps to a line
          of its own, so the empty state has to reserve that line on each side or the card is one
          line shorter before its figures land than after. */}
      <span className={styles.pressureBuySide}>&nbsp;<span className={styles.pressureReserve}>&nbsp;</span></span>
      <span className={styles.pressureNet}>&nbsp;</span>
      <span className={styles.pressureSellSide}>&nbsp;<span className={styles.pressureReserve}>&nbsp;</span></span>
    </p>
  </div>;
  const total = pressure.bought + pressure.sold;
  const buyShare = Math.round((pressure.bought / total) * 100);
  return <div className={styles.pressure}>
    {/*
      * Drawn as two rects on a 100-unit viewBox, not a styled span: the CSP drops a style attribute
      * in the server's HTML, so an inline width would leave the bar empty until hydration and then
      * snap. `width` on a rect is a real attribute and arrives with the first paint.
      */}
    <svg className={styles.pressureTrack} viewBox="0 0 100 1" preserveAspectRatio="none" role="img"
      aria-label={`Buying ${buyShare}% of the window's dollars, selling ${100 - buyShare}%`}>
      <rect className={styles.pressureBuy} x="0" y="0" width={buyShare} height="1" />
      <rect className={styles.pressureSell} x={buyShare} y="0" width={100 - buyShare} height="1" />
    </svg>
    <p className={styles.pressureRow}>
      <span className={styles.pressureBuySide}>
        Buying <b>{amountsHidden ? HIDDEN_AMOUNT : readableUsd(String(pressure.bought))}</b><span className={styles.pressureWallets}>{pressure.buyers.toLocaleString("en-US")} {pressure.buyers === 1 ? "wallet" : "wallets"}</span>
      </span>
      {/* The board's middle figure: which way the window leaned, in dollars, and which window it is.
          The amounts either side say how the window split; this says how much it was, and a
          window named here cannot be mistaken for the range the chart happens to be showing. */}
      <span className={styles.pressureNet}>{amountsHidden ? HIDDEN_AMOUNT : netText(pressure)} · {pressure.window}</span>
      <span className={styles.pressureSellSide}>
        <span className={styles.pressureWallets}>{pressure.sellers.toLocaleString("en-US")} {pressure.sellers === 1 ? "wallet" : "wallets"}</span><b>{amountsHidden ? HIDDEN_AMOUNT : readableUsd(String(pressure.sold))}</b> Selling
      </span>
    </p>
    {/* A trade the read could not price is left out of the split rather than counted as nothing, and
        the reader is told how many, so the percentages are a statement about a known sum. */}
    {pressure.unpriced > 0
      ? <p className={styles.pressureNote}>{pressure.unpriced.toLocaleString("en-US")} {pressure.unpriced === 1 ? "trade" : "trades"} left out: no price</p>
      : null}
  </div>;
}

import { RISK_WORD, type RiskState } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";

export type CheckState = RiskState;

function CurveChecks({ curve, coinType }: Readonly<{ curve: NonNullable<CheckStats["curve"]>; coinType?: string }>) {
  const { burns, allocations, caps, quote } = curve;
  const amount = (key: "raised" | "target") => {
    const full = curve.exact?.[key];
    return full && full !== curve[key] ? <Explained note={`${full} ${quote}`}>{curve[key]}</Explained> : curve[key];
  };
  return <div className={styles.curveChecks}>
    <CurveSplit key={coinType} coinType={coinType} curve={curve}>
      {caps && <>
        <h3>Est. market cap · USD</h3>
        <dl className={styles.curveFacts}>
          <div><dt>Before graduation</dt><dd>{caps.end}</dd></div>
          <div><dt>Pool opens</dt><dd>{caps.open}</dd></div>
        </dl>
      </>}
      <h3>Fundraising · {quote}</h3>
      <dl className={styles.curveAmounts}>
        <div><dt>Raised</dt><dd>{amount("raised")}</dd></div>
        <div><dt>Goal</dt><dd>{amount("target")}</dd></div>
      </dl>
      {curve.remaining && <p className={styles.curveRemaining}>{curve.remaining} {quote} left to raise</p>}
      {burns.length > 0 && <dl className={styles.curveFacts}>
        {burns.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
      </dl>}
      {curve.start && <p className={styles.curveComparison} data-state={curve.start.state}>
        <Explained note={`${curve.exact?.virtual ?? curve.virtual} ${quote} sets the starting price. It doesn’t count toward the goal.`}>Starting price</Explained>
        <strong>{curve.start.value}</strong>
      </p>}
      {allocations.length > 0 && <table aria-label="Planned allocation">
        <thead><tr><th>Destination</th><th>Supply</th><th>Funds raised</th></tr></thead>
        <tbody>{allocations.map(({ id, name, address, tokens, quote: share, vested }) =>
          <tr key={id}><th scope="row">{address
            ? <RecipientAddress address={address} dev={name === "Dev"} />
            : name}{vested && " · vested"}</th><td>{tokens}</td><td>{share}</td></tr>)}</tbody>
      </table>}
      {curve.incomplete && <p>Some launch terms are unavailable.</p>}
    </CurveSplit>
  </div>;
}

/**
 * The checks panel: the shares that decide whether a coin is worth the risk, and one word for all
 * of them.
 *
 * Every figure comes from `coinStatsOf`, the builder Home's own rows use, so a share reads the same
 * here as it does on the board a visitor just came from, down to the "old" marker when the feed is
 * behind and the sentence a screen reader hears. The verdict (`coinChecks`) is the worst state among
 * the checks that have a figure.
 *
 * Top 10 leads across the panel with a bar of the supply under it, so how much the biggest wallets
 * hold reads before anything else.
 */
export function ChecksPanel({ stats, coinType, linked }: Readonly<{
  stats: CheckStats;
  /** The coin whose buyers new to Blast the last row reads; without it that row is not drawn. */
  coinType?: string;
  /**
   * The possibly-linked read (`useCheckLinks`), whose band counts toward the verdict once it has a
   * figure. While it is in flight the verdict waits, so it never shows OK and then turns to Risk.
   */
  linked?: Readonly<{ read: LinksRead; rowRef: Ref<HTMLElement>; units: LinkedUnits; open?: boolean; onOpenChange?: (open: boolean) => void }>;
}>) {
  // New to Blast polls while the rows are in view, not only its own row: it draws no row once its
  // read answers without a figure, and a row that is gone would never come back into view.
  const [rowsRef, rowsVisible] = useInView<HTMLDListElement>();
  const read = linked && withFewHolders(linked.read, !!stats.holders);
  const { checks, level } = judgedChecks(stats, read && linkedCheckState(read));
  if (!checks) return null;
  // The linked read polls while the card is in view, not only its row: a failed or uncovered read
  // draws no row, and a row that never mounts would never come into view to ask again.
  return <section ref={linked?.rowRef} className={clsx(styles.card, styles.checks)} data-coin-surface="" aria-labelledby="coin-checks">
    <h2 id="coin-checks" className={styles.riskTitle} data-state={level ?? undefined}>
      {level ? RISK_WORD[level] + " risk" : "Risk"}
    </h2>
    {checks.curve && <CurveChecks curve={checks.curve} coinType={coinType} />}
    <dl ref={rowsRef} className={styles.checkRows}>
      {checks.rows.map(({ key, stat, state }) => <div key={key} data-state={state ?? "none"} data-check={key}>
        <dt><CheckName name={checkLabel(key, stat)} note={checkNote(key, stat)} /></dt>
        {/* Every row here has a figure: `coinChecks` leaves out a check nobody could answer. */}
        <dd><CheckValue text={stat.text} /><span className={styles.said}>{stat.say}</span></dd>
        {key === "top10" && <dd className={styles.supplyCell}>
          <SupplyBar bps={stat.value} wider={stats.top25?.value} state={state} />
          {stats.top25 && <Top25 stat={stats.top25} />}
        </dd>}
      </div>)}
      {linked && read && <LinkedCheckRow read={read} units={linked.units} open={linked.open} onOpenChange={linked.onOpenChange} />}
      {coinType && <BuyerCheck coinType={coinType} visible={rowsVisible} />}
    </dl>
  </section>;
}

/**
 * A row's figure. A two-part figure ("Holds 34.8% · sold") breaks only at its dot, so a narrow
 * phone puts the second part on a line of its own, without the dot, rather than cutting a number in two.
 */
function CheckValue({ text }: Readonly<{ text: string }>) {
  const parts = text.split(" \u00b7 ");
  if (parts.length === 1) return text;
  // "sold 100% of buy" may also break before "of buy": one unbreakable run overflows a half-width cell at 320.
  return <span className={styles.checkParts}>{parts.map((part, i) => {
    const [figure, ...basis] = part.split(" of ");
    return <Fragment key={part}>{i > 0 && " "}<span>
      {i > 0 && <><span className={styles.checkDot}>{"\u00b7"}</span>{" "}</>}
      <span className={styles.checkPart}>{figure}</span>
      {basis.length > 0 && <> <span className={styles.checkPart}>of {basis.join(" of ")}</span></>}
    </span></Fragment>;
  })}</span>;
}

/** The Top 25 share under Top 10's bar. A read that has no figure yet keeps the line with a dash. */
function Top25({ stat }: Readonly<{ stat: CoinStat }>) {
  return <p className={styles.top25} data-top25="" title={stat.none ? stat.say : undefined}>
    <span aria-hidden="true">Top 25</span>
    <span aria-hidden="true">{stat.none ? NO_VALUE : stat.text}</span>
    <span className={styles.said}>{stat.say}</span>
  </p>;
}

export type ActivityTab = "holders" | "trades" | "posts" | "top" | "vestings";
/*
 * Holders leads and is the default at both widths (Jose, 2026-12-11, from a Fomo coin page): "who
 * else is in this, and why" is what a trader opens a coin to find out, and a tape that opens on
 * anonymous trades answers it last.
 *
 * The optional ranking comes from the full coin ledger, including complete exits.
 */
const ACTIVITY_NAMES: Record<ActivityTab, string> = { holders: "Holders", trades: "Trades", top: "Top traders", posts: "Theses", vestings: "Vestings" };
const ACTIVITY_TABS = (Object.keys(ACTIVITY_NAMES) as ActivityTab[]).map(key => [key, ACTIVITY_NAMES[key]] as const);

type HolderMap = Readonly<{
  coinType: string; expected: ExpectedDeployment | null; units: LinkedUnits; dev: string | null;
}>;

/** Holders stays mounted across tab changes. Keep the chosen view, but stop map reads while away. */
function HoldersWithMap({ coinType, expected, units, dev, active, location: { arrival, show }, children }: HolderMap & Readonly<{
  active: boolean; location: ReturnType<typeof useMapLocation>; children: ReactNode;
}>) {
  // List or Map as pressed since the reader arrived. Back or Forward to another address lets that one decide again.
  const [chosen, setChosen] = useState<Readonly<{ visit: number; view: HoldersView }> | null>(null);
  const own = chosen?.visit === arrival.id ? chosen.view : null;
  const view = own ?? (arrival.view ? "map" : "list");
  const shown = active && view === "map";
  const read = useCoinLinks(coinType, expected, shown, dev, shown);
  // A shared map sits under the chart, so its link goes to it once. After List or Map is pressed the page is the reader's.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (arrival.view && arrival.link) top.current?.scrollIntoView({ block: "start" }); }, [arrival]);
  function choose(next: HoldersView) {
    setChosen({ visit: arrival.id, view: next });
    show(next === "map" ? WHOLE_MAP : null);
  }
  return <HoldersMapSwitch ref={top} view={view} onView={choose} read={read} units={units} arrival={own ? { id: arrival.id, view: null } : arrival} onShown={show}
    activity={shown && expected && read.links?.coin === coinType && read.links.balanceHistory !== "snapshot" && !read.failed
      ? <GroupVisits links={read.links} expected={expected} units={units} /> : null}
    balances={shown ? <CurrentMap key={coinType} coinType={coinType} units={units} /> : null}>{children}</HoldersMapSwitch>;
}

/**
 * Theses waits to be asked, always. Its slot reads the theses list *and* mounts the wallet-signing
 * provider on mount, so a hidden mounted tab costs every visitor a request and a signing provider
 * for a tab they did not open. Before Holders led it sat in a closed disclosure and never mounted
 * its contents, so this is not a saving: it is keeping what the page already had.
 *
 * The coin chart reads its latest trade, wallet markers and sell returns from the Trades feed.
 * Keep that feed running behind Holders. Mount the list rows on first visit, then keep the list
 * mounted to preserve its filters and reading position.
 *
 * `defaultTab` has no default on purpose: which destination a screen opens on is a product decision
 * for that screen, and a silent default is how one route drifts from another. The coin page opens
 * on Holders, including graduated presales.
 */
export function CoinTradingActivity({ trades, holders, holderMap, posts, top, vestings, holderSummary, defaultTab, visitKey = null, visit, coin = false, lazy = false }: Readonly<{
  visitKey?: string | null;
  visit?: ListVisit<ActivityTab>;
  vestings?: ReactNode;
  holderMap?: HolderMap;
  holderSummary?: (open: () => void, holders: ReactNode) => ReactNode;
  trades: ReactNode; holders: ReactNode; posts?: ReactNode; top?: ReactNode; defaultTab: ActivityTab; coin?: boolean; lazy?: boolean;
}>) {
  const phone = usePhoneLayout();
  const [tab, setTab] = useState<ActivityTab>(defaultTab);
  const id = useId();
  const [visited, setVisited] = useState(() => new Set([defaultTab]));
  const location = useMapLocation();
  const { arrival } = location;
  const [arrived, setArrived] = useState(0);
  const mapNamed = Boolean(arrival.view && holderMap);
  function activate(key: ActivityTab) {
    if (coin) setVisited(previous => previous.has(key) ? previous : new Set(previous).add(key));
    setTab(key);
  }
  // An address that names a map opens the tab the map is in, whichever tab the page opens on.
  if (arrival.id !== arrived) {
    setArrived(arrival.id);
    if (mapNamed) activate("holders");
  }
  function select(key: ActivityTab) {
    activate(key);
    if (holderMap) location.front(key === "holders");
    if (visitKey) saveListContent(visitKey, key);
  }
  function showVestings() {
    select("vestings");
    document.getElementById(id + "-vestings")?.focus({ preventScroll: true });
  }
  const panels = {
    holders: holderMap ? <HoldersWithMap {...holderMap} active={tab === "holders"} location={location}>{holders}</HoldersWithMap> : holders,
    posts, top, vestings,
    trades: <TradeListRequested value={!coin || visited.has("trades")}>{trades}</TradeListRequested>,
  };
  const tabs = ACTIVITY_TABS.filter(([key]) => key === "trades" || panels[key] != null);
  // The tab the address asked for is this visit's choice, saved before the last one or the route's default is put back.
  useLayoutEffect(() => {
    if (mapNamed && visitKey) saveListContent(visitKey, "holders");
  }, [arrival, mapNamed, visitKey]);
  // Keep the tab through a remount or reload of this visit. A new entry uses the route default.
  useListContent(visitKey, tab, saved => {
    if (tabs.some(([key]) => key === saved)) activate(saved);
  }, { visit });
  return <section className={styles.card} aria-label="Trading activity" data-coin-surface={coin ? "" : undefined}>
    {coin ? <UnderlineTabs<ActivityTab> label="Trading activity" className={vestings ? styles.vestingTabs : undefined} instant panelGroup={id}
      tabs={tabs.map(([key]) => key)} names={ACTIVITY_NAMES}
      shortNames={{ top: "Traders" }} tab={tab} onTab={select} />
      : <Segmented label="Trading activity" size="md" options={tabs} value={tab} onChange={select}
        stretch={phone} wrap={top != null} tabs tabId={(key) => `${id}-${key}`} panelId={(key) => `${id}-${key}-panel`} />}
    {tabs.map(([key]) => <div className={styles.activityPanel} tabIndex={0} data-activity-panel={key} key={key} hidden={tab !== key} id={`${id}-${key}-panel`} role="tabpanel" aria-labelledby={`${id}-${key}`}>
      {tab === "trades" && key === "trades" && !holders && holderSummary?.(showVestings, null)}
      {((coin ? visited.has(key) : tab === key) || !(lazy || key === "vestings" || key === "posts" || key === "top" || (coin && key === "holders"))) && <Activity mode={tab === key || key === "trades" || key === "holders" ? "visible" : "hidden"}><SectionBoundary subject={key}>
        {key === "holders" && holderSummary ? holderSummary(showVestings, panels.holders) : panels[key]}
      </SectionBoundary></Activity>}
    </div>)}
  </section>;
}

/** A check's name, explained when it states a rule (service wallets left out). */
function CheckName({ name, note }: Readonly<{ name: string; note: string | undefined }>) {
  return note ? <Explained note={note}>{name}</Explained> : name;
}

/** A label whose meaning needs a sentence: hover, focus or tap opens it. Nothing to copy. */
function Explained({ note, children }: Readonly<{ note: string; children: string }>) {
  return <KitPopover>
    <KitPopoverTrigger className={styles.explained} openOnHover aria-label={`${children}. ${note}`}>{children}</KitPopoverTrigger>
    <KitPopoverNote side="bottom" align="start">{note}</KitPopoverNote>
  </KitPopover>;
}
