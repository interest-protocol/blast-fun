"use client";

import { detailCoins } from "#web/components/blast-ui/coin-motion.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { CoinPageRanges, type CoinReturns } from "#web/components/charts/kline/chart-coin.ts";
import { CoinPositionSlot } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { createPortal } from "react-dom";
import { CoinTradeRequest, CoinTradeVisibility, type TradeSideRequest } from "#web/components/social/coins/coin-trade-visibility.ts";
import { stackedCoinTicket } from "#web/components/ui-libraries/browser-prefs.ts";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import clsx from "clsx";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { Activity, useId, useState, useCallback, useSyncExternalStore, type ReactNode } from "react";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { InspectValue } from "#web/components/blast-ui/InspectValue.tsx";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { saveListContent, useListContent, type ListVisit } from "#web/components/blast-ui/list-restoration.ts";
import { TradeListRequested } from "#web/components/launchpad/activity/trade-list-requested.ts";
import { SectionBoundary } from "#web/components/launchpad/primitives/SectionBoundary.tsx";
import { CoinMetadataRow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { PriceCurrencySelect } from "#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx";
import { readablePrice, readableUsd } from "#web/lib/market-format.ts";
import { formatChange } from "#web/components/presale-pages/sale-market-format.ts";
import { shareText, STAT_WORD, type CoinStat, type CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";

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
export function CoinIdentityHeader({ coin, name, symbol, status, graduated, mark, actions, children, compact = false, metadataInChart = false }: Readonly<{
  coin: Parameters<typeof CoinMark>[0]["coin"];
  name: string | null;
  symbol: string | null;
  status: string;
  graduated: boolean;
  mark?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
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
          {!metadataInChart && <>{children}<CoinTypeTag coinType={coin.coinType} /></>}
        </span>}
      />
      {actions ? <div className={styles.identityActions}>{actions}</div> : null}
    </div>
  );
}

function CoinIdentityTitle({ name, symbol, mark }: Readonly<{ name: string | null; symbol: string | null; mark?: ReactNode }>) {
  const tickerOnly = symbol && (!name || name.trim().toLowerCase() === symbol.trim().toLowerCase());
  return <span className={styles.coinName} data-has-symbol={symbol ? "" : undefined}>
    {tickerOnly ? <span className="ticker">${symbol}</span> : <InspectValue value={name ?? ""} label="coin name" description={symbol ? `$${symbol}` : undefined} triggerLabel={`${symbol ? `$${symbol}. ` : ""}${name}. Show the full name`}><span className={styles.coinNameText}>{name}</span>{symbol && <span className={clsx("ticker", styles.mobileCoinSymbol)}>${symbol}</span>}</InspectValue>}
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
export type CapFigure = Readonly<{ figure: ReactNode; reserve?: ReactNode }>;

/**
 * `cap`: the market cap leads, the price small beside it in the chosen currency; while the rate is
 * read its figure is a dash. Null once the rate read ends with no rate: the price leads. Left out on
 * a page with no supply, or none in circulation: the price alone.
 * `change`: the move; undefined while it is on its way (beside a market cap its space is held unseen), null when there is none.
 * `coinHeader`: group the headline and put the holder on its own line. A sale chart also accepts a
 * holder but keeps the price and holder together beside its independent currency controls.
 */
export function MarketPriceRow({ price, reserve, priceLabel = "Price", change, activity, showCurrency = true, priceNamesUnit = false, cap, holder, coinHeader = false, timing, reserveCurrency }: Readonly<{
  price: ReactNode; reserve?: ReactNode; priceLabel?: string; change?: PriceMoveLabel | null;
  activity?: ReactNode; showCurrency?: boolean; priceNamesUnit?: boolean; cap?: CapFigure | null; holder?: ReactNode; coinHeader?: boolean; timing?: NumberTiming; reserveCurrency?: string;
}>) {
  const { amountsHidden } = useShellPrefs();
  const displayCurrency = useCoinPriceCurrency();
  const currency = showCurrency ? displayCurrency : null;
  const quoteSymbol = currency?.quoteSymbol ?? reserveCurrency;
  const hasPrice = price != null;
  if (!hasPrice && quoteSymbol == null && !activity) return null;
  return <div className={styles.marketPriceRow} data-unit-shown={showsUnit(currency != null, priceNamesUnit || cap != null, amountsHidden)}>
    {hasPrice || activity ? <div className={styles.marketPrice} {...numberTiming(amountsHidden ? undefined : timing)}>
      {hasPrice && <MarketFigures coinHeader={coinHeader} price={price} reserve={reserve} priceLabel={priceLabel} change={change} cap={cap} holder={holder} />}
      {activity}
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
function MarketFigures({ price, reserve, priceLabel, change, cap, holder, coinHeader }: Readonly<{
  coinHeader: boolean;
  price: ReactNode; reserve?: ReactNode; priceLabel: string; change?: PriceMoveLabel | null; cap?: CapFigure | null; holder?: ReactNode;
}>) {
  const lead = cap ? cap.figure : price;
  const leadReserve = cap ? cap.reserve : reserve;
  const headline = <>
    <span className={coinHeader ? styles.quoteLabel : undefined} data-cap-label={coinHeader && cap ? "" : undefined}>{cap ? "Market cap" : priceLabel}</span>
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
  return <><div className={styles.quote} data-no-price={!cap && price === NO_VALUE}>{headline}</div>{detail}{cap && holder}</>;
}

export function Fact({ label, children, timing, linkHolders }: Readonly<{ label: string; children: ReactNode; timing?: NumberTiming; linkHolders?: boolean }>) {
  const holders = linkHolders && label === "Holders" && typeof children === "string";
  const name = label === "Top 10" ? <InspectValue label="Top 10 concentration" value="Share of supply held by the ten largest holders">{label}</InspectValue> : label;
  return <div data-market-fact={label} {...numberTiming(timing)}><dt>{name}</dt><dd>
    {holders ? <KitButton variant="text" className={styles.holderShortcut} aria-label={"Show " + children + " holders"} onClick={event => {
      const root = event.currentTarget.closest("[data-coin-page], main");
      const tab = root?.querySelector<HTMLElement>('[role="tab"][aria-controls$="-holders-panel"]');
      tab?.click();
      tab?.focus({ preventScroll: true });
      tab?.scrollIntoView({ block: "center" });
    }}>{children}</KitButton> : children}
  </dd></div>;
}

/** One cell of the row: what it is called, what it reads, and when its number last moved. */
export type MarketFact = Readonly<{ label: string; value: ReactNode; timing?: NumberTiming }>;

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
      {available.map(({ label, value, timing: factTiming }) => <Fact key={label} label={label} timing={factTiming} linkHolders={!!given}>{value ?? (given ? ABSENT : null)}</Fact>)}
    </dl>
  </section>;
}

/** One terminal header: identity, live figures and market facts, with copyable metadata below. */
export function CoinChartHeader({ identity, price, stats, pressure, metadata, showCurrency = true }: Readonly<{
  identity: ReactNode; price: ReactNode; stats?: ReactNode; pressure?: ReactNode; metadata: ReactNode; showCurrency?: boolean;
}>) {
  return <div className={styles.terminalHeader} data-coin-chart-header="" data-unit-shown="">
    <div className={styles.headerIdentity}>{identity}</div>
    {metadata && <CoinMetadataRow metadata={metadata} stats={stats} showCurrency={showCurrency} />}
    <div className={styles.headerPrice}>{price}</div>
    {showCurrency && <div className={styles.headerCurrency}><PriceCurrencySelect /></div>}
    {/* The facts and the bar under them share the one area, so the board's reading order holds at
        every width and a coin with no facts row still gets its pressure. */}
    {(stats || pressure) && <div className={styles.headerStats}>{stats}{pressure}</div>}
  </div>;
}

/**
 * The price chart's card; `head` is the price row, so the price and the candles read as one block.
 * `foot` is a phone's line under the chart (the creator, the coin's address, the last trade), so only
 * the name, the price and the controls sit above the candles; a wider screen does not show it.
 */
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

/** Exclusive upper bounds in basis points, from the Coin checks board. */
const CHECK_BANDS: Readonly<Record<"top10" | "dev" | "snipers", readonly [number, number]>> = {
  top10: [2_500, 4_000],
  dev: [500, 1_200],
  // The board's own bands for snipers (note n1): clean under 3%, watch under 8%, risky at or above.
  // Tighter than the creator's because a sniper has already shown what it does with the coin.
  snipers: [300, 800],
};

type CheckState = "ok" | "watch" | "risk";

/**
 * The checks the board names, in its order, less the ones no read answers.
 *
 * Only measured risk checks contribute to the verdict. The New to Blast
 * buyer share is descriptive and has its own coverage and UTC boundary.
 * Mint authority stays with supply in Tokenomics.
 */
const CHECK_KEYS = ["top10", "dev", "snipers", "liq"] as const;

/** "top 10", "top 10 and dev", "top 10, dev and liq": the checks a verdict is drawn from, named. */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "nothing";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const VERDICT: Readonly<Record<CheckState, string>> = { ok: "Clean", watch: "Mixed", risk: "Risky" };

function bandOf(key: (typeof CHECK_KEYS)[number], stat: CoinStat): CheckState | undefined {
  if (stat.none) return undefined;
  if (key === "dev" && stat.sold) return "risk";
  const band = key === "liq" ? undefined : CHECK_BANDS[key];
  if (!band) return undefined;
  return stat.value < band[0] ? "ok" : stat.value < band[1] ? "watch" : "risk";
}

/**
 * The checks panel: the shares that decide whether a coin is worth the risk, and one word for all
 * of them.
 *
 * Every figure comes from `coinStatsOf`, the builder Home's own rows use, so a share reads the same
 * here as it does on the board a visitor just came from, down to the "old" marker when the feed is
 * behind and the sentence a screen reader hears. The verdict is the worst state among the checks
 * that have a figure: with nothing measured there is no word at all, because "Clean" over a coin
 * nobody has looked at is a lie told confidently.
 *
 * The word is true of the checks drawn under it and claims nothing wider, so it is spoken with
 * their names: "Clean on top 10 and dev". A count would have a trader asking which two, which is
 * the shape of the block leaking out through a number; the names say the same thing without the
 * question, and stay right when a third band arrives.
 */
export function ChecksPanel({ stats, buyerCheck }: Readonly<{ stats: CoinStats; buyerCheck?: ReactNode }>) {
  const rows = CHECK_KEYS.flatMap((key) => {
    const stat = stats[key];
    return stat ? [[key, stat, bandOf(key, stat)] as const] : [];
  });
  if (rows.length === 0) return null;
  const judged = rows.filter(([, , state]) => state !== undefined);
  const states = judged.map(([, , state]) => state);
  const worst: CheckState | undefined = states.includes("risk") ? "risk" : states.includes("watch") ? "watch" : states[0] ? "ok" : undefined;
  return <section className={clsx(styles.card, styles.checks)} data-coin-surface="" aria-labelledby="coin-checks">
    <div className={styles.checksHead}>
      <h2 id="coin-checks">Checks</h2>
      {worst ? <span role="group" aria-label={`${VERDICT[worst]} on ${listed(judged.map(([key]) => STAT_WORD[key].toLowerCase()))}`} className={styles.verdict} data-state={worst}>{VERDICT[worst]}</span> : null}
    </div>
    <dl className={styles.checkRows}>
      {rows.map(([key, stat, state]) => <div key={key} data-state={state ?? "none"}>
        <dt>{STAT_WORD[key]}</dt>
        {/* A check with no figure draws a dash, not a blank: on a sale's coin the reason lived only
            in a hover title and a hidden span, so the row read as an empty cell to anyone on a
            phone, where there is no hover at all. */}
        <dd title={stat.none ? stat.say : undefined}>{stat.sold ? "Sold" : stat.none ? <span aria-hidden="true">&mdash;</span> : stat.text}<span className={styles.said}>{stat.say}</span></dd>
      </div>)}
      {buyerCheck}
    </dl>
  </section>;
}

export function ChartCard({ head, foot, children }: Readonly<{ head?: ReactNode; foot?: ReactNode; children: ReactNode }>) {
  return <section className={styles.marketChart} aria-label="Price chart">
    {head}{children}
    {foot ? <div className={styles.chartFoot} data-chart-foot="">{foot}</div> : null}
  </section>;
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
export function CoinTradingActivity({ trades, holders, posts, top, vestings, holderSummary, defaultTab, visitKey = null, visit, coin = false, lazy = false }: Readonly<{
  visitKey?: string | null;
  visit?: ListVisit<ActivityTab>;
  vestings?: ReactNode;
  holderSummary?: (open: () => void, holders: ReactNode) => ReactNode;
  trades: ReactNode; holders: ReactNode; posts?: ReactNode; top?: ReactNode; defaultTab: ActivityTab; coin?: boolean; lazy?: boolean;
}>) {
  const phone = usePhoneLayout();
  const [tab, setTab] = useState<ActivityTab>(defaultTab);
  const id = useId();
  const [visited, setVisited] = useState(() => new Set([defaultTab]));
  function activate(key: ActivityTab) {
    if (coin) setVisited(previous => previous.has(key) ? previous : new Set(previous).add(key));
    setTab(key);
  }
  function select(key: ActivityTab) {
    activate(key);
    if (visitKey) saveListContent(visitKey, key);
  }
  function showVestings() {
    select("vestings");
    document.getElementById(id + "-vestings")?.focus({ preventScroll: true });
  }
  const panels = {
    holders, posts, top, vestings,
    trades: <TradeListRequested value={!coin || visited.has("trades")}>{trades}</TradeListRequested>,
  };
  const tabs = ACTIVITY_TABS.filter(([key]) => key === "trades" || panels[key] != null);
  // Keep the tab through a remount or reload of this visit. A new entry uses the route default.
  useListContent(visitKey, tab, saved => {
    if (tabs.some(([key]) => key === saved)) activate(saved);
  }, { visit });
  return <section className={styles.card} aria-label="Trading activity" data-coin-surface={coin ? "" : undefined}>
    {coin ? <UnderlineTabs<ActivityTab> label="Trading activity" className={vestings ? styles.vestingTabs : undefined} instant panelGroup={id}
      tabs={tabs.map(([key]) => key)} names={ACTIVITY_NAMES}
      shortNames={phone ? { top: "Traders" } : undefined} tab={tab} onTab={select} />
      : <Segmented label="Trading activity" size="md" options={tabs} value={tab} onChange={select}
        stretch={phone} wrap={top != null} tabs tabId={(key) => `${id}-${key}`} panelId={(key) => `${id}-${key}-panel`} />}
    {tabs.map(([key]) => <div className={styles.activityPanel} tabIndex={0} data-activity-panel={key} key={key} hidden={tab !== key} id={`${id}-${key}-panel`} role="tabpanel" aria-labelledby={`${id}-${key}`}>
      {tab === "trades" && key === "trades" && !holders && holderSummary?.(showVestings, null)}
      {((coin ? visited.has(key) : tab === key) || !(lazy || key === "vestings" || key === "posts" || key === "top" || (coin && key === "holders"))) && <Activity mode={tab === key || key === "trades" || key === "holders" ? "visible" : "hidden"}><SectionBoundary subject={key}>
        {key === "holders" && holderSummary ? holderSummary(showVestings, holders) : panels[key]}
      </SectionBoundary></Activity>}
    </div>)}
  </section>;
}

/** Give the plot and trade controls the same space regardless of the coin's data source. */
export function CoinTerminal({ identity, metadata, price, foot, chart, returns, overview, activity }: Readonly<{
  identity: ReactNode; metadata: ReactNode; price: ReactNode; foot: ReactNode;
  chart: ReactNode; returns: CoinReturns; overview: ReactNode; activity: ReactNode;
}>) {
  const phone = usePhoneLayout();
  return <>
    <ChartCard head={<CoinChartHeader identity={identity} price={price} showCurrency={false} metadata={phone ? null : metadata} />} foot={foot}>
      <CoinPageRanges value={returns}>{chart}</CoinPageRanges>
      {overview}
    </ChartCard>
    {activity}
    {phone && <CoinMetadataRow metadata={metadata} />}
  </>;
}

export function CoinTradePlacement({ execution, checks, symbol }: Readonly<{ execution: ReactNode; checks?: ReactNode; symbol: string | null }>) {
  const phone = usePhoneLayout();
  const stacked = useSyncExternalStore(stackedCoinTicket.subscribe, stackedCoinTicket.snapshot, () => false);
  const docked = phone || stacked;
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<TradeSideRequest | null>(null);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  // The portal stays mounted when its destination changes or the sheet closes.
  const placeExecution = useCallback((destination: HTMLElement | null) => {
    if (!destination) return;
    const panel = host ?? destination.ownerDocument.createElement("div");
    destination.append(panel);
    if (!host) setHost(panel);
  }, [host]);

  const action = (side: TradeSideRequest["side"]) => <KitButton aria-haspopup="dialog" onClick={event => {
    event.currentTarget.focus({ preventScroll: true });
    setRequest({ side });
    setOpen(true);
  }} size="lg" variant={side === "sell" ? "default" : "primary"}>
    {side === "buy" ? "Buy" : "Sell"}
  </KitButton>;
  return <>
    {docked && (
      <>
        <div className={styles.tradeDock} data-coin-trade-dock="">
          {action("buy")}{action("sell")}
        </div>
        <TradeSheet open={open} title={symbol ? `Trade $${symbol}` : "Trade"} onClose={() => setOpen(false)}>
          <div ref={placeExecution} data-coin-execution="" />
        </TradeSheet>
      </>
    )}
    {!phone && (
      <aside className={styles.aside} id="coin-trade" tabIndex={-1}>
        <div className={styles.pinZone}>
          {!docked && <section aria-label="Trade" data-coin-surface="" className={styles.card} ref={hydrated ? placeExecution : undefined}>
            {hydrated ? null : execution}
          </section>}
          <CoinPositionSlot />
          {checks}
        </div>
      </aside>
    )}
    {host ? createPortal(<CoinTradeVisibility value={!docked || open}>
      <CoinTradeRequest value={docked && open ? request : null}>{execution}</CoinTradeRequest>
    </CoinTradeVisibility>, host) : null}
  </>;
}

/**
 * The window's buying against its selling: dollars on each side, and the wallets behind them.
 *
 * The dollars are summed as numbers because they size a bar, not a trade. Every figure the bar
 * prints keeps the exact string the read sent.
 */
export function windowPressure(activity: HomeCoin["activity"] | null) {
  if (!activity) return null;
  const side = (rows: ReadonlyArray<{ usd: string | null }>) => ({
    usd: rows.reduce((sum, row) => sum + (row.usd === null ? 0 : Number(row.usd)), 0),
    priced: rows.filter((row) => row.usd !== null).length,
    unpriced: rows.filter((row) => row.usd === null).length,
  });
  const bought = side(activity.bought);
  const sold = side(activity.sold);
  // A side that traded but cannot be priced is not a side that traded nothing. Counting its null
  // prices as zero printed "100% buying / 4 wallets selling 0%" over a window where four wallets
  // sold -- a false number on a figure people act on. With nothing to weigh it against, the split
  // is not a fact, so the bar is not drawn at all.
  const mute = (one: typeof bought) => one.unpriced > 0 && one.priced === 0;
  if (mute(bought) || mute(sold)) return null;
  if (bought.usd + sold.usd <= 0) return null;
  return {
    bought: bought.usd,
    sold: sold.usd,
    buyers: activity.buyers,
    sellers: activity.sellers,
    unpriced: bought.unpriced + sold.unpriced,
    // The window these figures are of, named from the read itself rather than from whatever range
    // the chart is showing. A trader reading "net +$4.1K" under a 1W chart will take it for the
    // week unless the line says otherwise, and the read answers one window, not the chart's.
    window: activity.window,
  };
}

/** Keep the same columns across launch types. The first three are visible on phones. */
export function coinMarketFacts({ liquidity, volume, buyers, holders, top, fdv, waiting, timing, fdvTiming, holdersFirst }: Readonly<{
  liquidity: ReactNode; volume: ReactNode; buyers?: number | null; holders?: number | null;
  top?: number | null; fdv: ReactNode; waiting?: ReactNode; holdersFirst: boolean;
  timing?: MarketFact["timing"]; fdvTiming?: MarketFact["timing"];
}>): readonly MarketFact[] {
  const buyerCount = { label: "Buyers", value: buyers?.toLocaleString("en-US") ?? waiting };
  const holderCount = { label: "Holders", value: holders === null ? null : holders?.toLocaleString("en-US") };
  return [
    { label: "Liquidity", value: liquidity },
    { label: "24h volume", value: volume, timing },
    ...(holdersFirst ? [holderCount, buyerCount] : [buyerCount, holderCount]),
    { label: "Top 10", value: shareText(top) ?? waiting },
    { label: "FDV", value: fdv, timing: fdvTiming },
  ];
}
