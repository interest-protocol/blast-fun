"use client";

import { detailCoins } from "#web/components/blast-ui/coin-motion.ts";
import clsx from "clsx";
import { useState, type ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { CoveredPictureButton } from "#web/components/blast-ui/blocks/coin/CoveredPicture.tsx";
import { CoinHeadline } from "#web/components/blast-ui/blocks/coin/CoinScrollHeader.tsx";
import { WaitingFigure } from "#web/components/blast-ui/blocks/coin/WaitingFigure.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { LiveFigureCue } from "#web/components/blast-ui/LiveFigureCue.tsx";
import { RollingFigure } from "#web/components/blast-ui/RollingFigure.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { PriceCurrencySelect } from "#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx";
import { readablePrice, readableUsd } from "#web/lib/market-format.ts";
import { formatChange } from "#web/components/blast-ui/blocks/coin/price-change.ts";

import { numberTiming, type NumberTiming } from "./number-timing.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

// A coin page's name and price rows, apart from the page's panels: the frame shown while a coin opens draws them too.

/** A label whose meaning needs a sentence: hover, focus or tap opens it. Nothing to copy. */
export function Explained({ note, rule, children }: Readonly<{ note: string; /** What the label leaves out. A phone's narrow cell says it in the note only. */ rule?: string; children: string }>) {
  const said = rule ? `${children} ${rule}` : children;
  return <KitPopover>
    <KitPopoverTrigger className={styles.explained} openOnHover aria-label={`${said}. ${note}`}>{children}{rule && <span className={styles.labelRule}> {rule}</span>}</KitPopoverTrigger>
    <KitPopoverNote side="bottom" align="start">{note}</KitPopoverNote>
  </KitPopover>;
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
  /** After the coin type and before the dev (`children`), whose picture arrives late and so goes last. */
  trailing?: ReactNode;
  compact?: boolean;
  metadataInChart?: boolean;
}>) {
  return (
    <div className={styles.identity} data-coin-identity="" ref={node => { if (node && coin.coinType) detailCoins.set(node, coin.coinType); }} data-compact={compact || undefined}>
      <span className={styles.heroMark}><CoinMark detail coin={{ ...coin, symbol: symbol ?? undefined }} size={55} /><CoveredPictureButton src={coin.iconUrl} /></span>
      <PageHeader
        title={<CoinIdentityTitle name={name} symbol={symbol} mark={mark} />}
        sub={<span className={styles.byline}>
          {status ? <span className="status" data-tone={graduated ? "live" : "upcoming"}>{status}</span> : null}
          {!metadataInChart && <><CoinTypeTag coinType={coin.coinType} />{trailing}{children}</>}
        </span>}
      />
      {actions ? <div className={styles.identityActions}>{actions}</div> : null}
    </div>
  );
}

function CoinIdentityTitle({ name, symbol, mark }: Readonly<{ name: string | null; symbol: string | null; mark?: ReactNode }>) {
  const tickerOnly = symbol && (!name || name.trim().replace(/^\$/, "").toLowerCase() === symbol.trim().toLowerCase());
  return <span className={styles.coinName} data-has-symbol={symbol ? "" : undefined}>
    {tickerOnly ? <span className="ticker">${symbol}</span> : <CopyValue value={name ?? ""} label="coin name" description={symbol ? `$${symbol}` : undefined} triggerLabel={`${symbol ? `$${symbol}. ` : ""}${name}. Copy the full name`}><span className={styles.coinNameText}>{name}</span>{symbol && <span className={clsx("ticker", styles.mobileCoinSymbol)}>${symbol}</span>}</CopyValue>}
    <small className="coinNamed">
      {symbol && !tickerOnly ? <span className={clsx("ticker", styles.secondaryCoinSymbol)}>${symbol}</span> : null}
      {mark}
    </small>
  </span>;
}

export function CoinPriceFigure({ price, tradeId, quoteSymbol, quoteMark }: Readonly<{
  price: string; tradeId: string | null; quoteSymbol?: string; quoteMark?: ReactNode;
}>) {
  const formatted = readablePrice(price);
  return <LiveFigureCue tradeId={tradeId} value={price}>
    {quoteSymbol
      ? <span className={styles.amount}><RollingFigure amount={Number(price)} cause={tradeId} text={formatted} />{quoteMark ?? <span>{quoteSymbol}</span>}</span>
      : <RollingFigure amount={Number(price)} cause={tradeId} text={`$${formatted}`} />}
  </LiveFigureCue>;
}

/** A market cap in USD, short ($84.2K), cued when the shown figure moves. */
export function CoinCapFigure({ cap, tradeId }: Readonly<{ cap: string; tradeId: string | null }>) {
  const label = readableUsd(cap);
  return <LiveFigureCue tradeId={tradeId} value={label}><RollingFigure amount={Number(cap)} cause={tradeId} text={label} /></LiveFigureCue>;
}

/** The last confirmed price, kept while the live price waits for a newer checkpoint. */
export function useLastPrice(price: string | null | undefined): string | null {
  const [last, setLast] = useState(price ?? null);
  if (price != null && price !== last) setLast(price);
  return price ?? last;
}

/** `price` undefined is a figure on its way: a skeleton in its place. */
function PriceSlot({ price: figure, reserve }: Readonly<{ price: ReactNode; reserve?: ReactNode }>) {
  const price = figure === undefined ? <WaitingFigure sample="00.0K" /> : figure;
  if (reserve == null) return <strong>{price}</strong>;
  return <div className={styles.priceHold}><strong>{price}</strong><strong aria-hidden="true">{reserve}</strong></div>;
}

/** Marks a row that shows the unit (the currency switch, or a visible figure), so a chart beside it may drop its unit title. */
function showsUnit(switchShown: boolean, priceNamesUnit: boolean): "" | undefined {
  return switchShown || priceNamesUnit ? "" : undefined;
}

/**
 * `price` undefined is on its way (a skeleton), "—" is a price the page has no answer for, null draws no price.
 * `reserve` is the last confirmed figure. While `price` waits, the
 * row keeps that figure's space, unseen, so the content below does not move.
 * `priceNamesUnit`: the price is a figure that shows its unit ($ or the quote symbol), not a placeholder.
 */
export type PriceMoveLabel = Readonly<{ value: ReactNode; direction?: "up" | "down" }>;

/** A usual move's size with no direction: held unseen in a move's slot while its figure waits, so nothing beside or below shifts when it lands. */
const HELD_CHANGE: PriceMoveLabel = { value: <>{formatChange(1000)} <span>24h</span></> };

/**
 * The price's move, green or red. `held`: kept unseen while an
 * older price holds the slot. With no `change`, a move-sized slot is held unseen while it waits.
 * `namesDollars`: the move says "USD", for one beside a price in another coin.
 */
export function PriceChange({ change, held, namesDollars = false }: Readonly<{ change?: PriceMoveLabel | null; held?: true; namesDollars?: boolean }>) {
  const hold = held || !change ? true : undefined;
  const shown = change ?? HELD_CHANGE;
  return <span className={styles.priceChange} data-direction={shown.direction} data-held={hold} data-names-dollars={namesDollars || undefined} aria-hidden={hold}>{shown.value}{namesDollars && <span> USD</span>}</span>;
}

/** The headline's market cap: its figure, and the last confirmed one held unseen while it waits. */
/** `explain`: which supply the cap counts and how it differs from FDV, opened from the "Market cap" label. */
export type CapFigure = Readonly<{ figure: ReactNode; reserve?: ReactNode; explain?: string }>;

/**
 * `cap`: the market cap leads, the price small beside it in the chosen currency; while the rate is
 * read its figure is a skeleton. A coin header reserves its cap column even without a rate or supply.
 * Embedded prices without a cap still lead with the price.
 * `change`: the move; undefined while it is on its way (beside a market cap its space is held unseen), null when there is none.
 * `coinHeader`: group the headline, put the move beside the price it is about, and the holder on its own line. A sale chart also accepts a
 * holder but keeps the price and holder together beside its independent currency controls.
 */
export function MarketPriceRow({ price, reserve, priceLabel = "Price", change, activity, showCurrency = true, priceNamesUnit = false, cap, holder, facts, coinHeader = false, timing, reserveCurrency, delayed = false }: Readonly<{
  price: ReactNode; reserve?: ReactNode; priceLabel?: string; change?: PriceMoveLabel | null;
  activity?: ReactNode; showCurrency?: boolean; priceNamesUnit?: boolean; cap?: CapFigure | null; holder?: ReactNode; coinHeader?: boolean; timing?: NumberTiming; reserveCurrency?: string;
  /** A coin header's market facts beside the cap and the price (`HeaderFacts`): the day's volume, liquidity, holders, the high and the supply. */
  facts?: ReactNode;
  /** The figures stay but live data stopped: the status icon says so beside each header, and here a screen reader hears it. */
  delayed?: boolean;
}>) {
  const displayCurrency = useCoinPriceCurrency();
  const currency = showCurrency ? displayCurrency : null;
  const quoteSymbol = currency?.quoteSymbol ?? reserveCurrency;
  const hasPrice = price !== null;
  const headline = cap ?? (coinHeader ? { figure: NO_VALUE } : cap);
  if (!hasPrice && quoteSymbol == null && !activity) return null;
  return <div className={styles.marketPriceRow} data-unit-shown={showsUnit(currency != null, priceNamesUnit || cap != null)}>
    {hasPrice || activity ? <div className={styles.marketPrice} {...numberTiming(timing)}>
      {hasPrice && <MarketFigures coinHeader={coinHeader} delayed={delayed} price={price} reserve={reserve} priceLabel={priceLabel} change={change} cap={headline} holder={holder} facts={facts} />}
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
      {coinHeader && currency ? <PriceCurrencySelect /> : <Seg
        aria-label="Price currency" fit size="sm"
        items={[{ value: "usd", label: "USD", disabled: currency?.rate === null && !currency.reading }, { value: "quote", label: quoteSymbol }]}
        value={currency?.currency ?? "usd"} onValueChange={(choice) => currency?.setCurrency(choice)}
        disabled={currencyHeld}
      />}
    </div>;
}

/** Reserve a pending move beside a cap. A confirmed absence (null) needs no space. */
function HeadlineChange({ cap, change, reserve, namesDollars }: Readonly<{
  cap?: CapFigure | null; change?: PriceMoveLabel | null; reserve?: ReactNode; namesDollars: boolean;
}>) {
  if (!change && !(cap && change === undefined)) return null;
  return <PriceChange change={change} held={reserve == null ? undefined : true} namesDollars={namesDollars} />;
}

/** "Market cap" (opening what it counts, when the figure says) over a cap, the price's own label otherwise. */
function FigureLabel({ cap, priceLabel }: Readonly<{ cap?: CapFigure | null; priceLabel: string }>) {
  if (!cap) return priceLabel;
  return cap.explain ? <Explained note={cap.explain}>Market cap</Explained> : "Market cap";
}

/** The price beside a cap that leads, with what follows it. With no cap its slot stays, empty. */
function PriceBesideCap({ cap, price, reserve, labelled, children }: Readonly<{
  cap: CapFigure | null; price: ReactNode; reserve?: ReactNode; labelled: boolean; children: ReactNode;
}>) {
  return <span className={styles.capPrice} data-cap-price="" aria-hidden={cap ? undefined : true}>
    {cap && <>
      <span className={labelled ? undefined : "sr-only"}>Price </span>
      <PriceSlot price={price} reserve={reserve} />
      {children}
    </>}
  </span>;
}

/** The headline figure, its move and the secondary price. */
function MarketFigures({ price, reserve, priceLabel, change, cap, holder, facts, coinHeader, delayed }: Readonly<{
  coinHeader: boolean; delayed: boolean;
  price: ReactNode; reserve?: ReactNode; priceLabel: string; change?: PriceMoveLabel | null; cap?: CapFigure | null; holder?: ReactNode; facts?: ReactNode;
}>) {
  const lead = cap ? cap.figure : price;
  const leadReserve = cap ? cap.reserve : reserve;
  const figure = <>
    <span className={coinHeader ? styles.quoteLabel : undefined} data-cap-label={coinHeader && cap ? "" : undefined}>
      <FigureLabel cap={cap} priceLabel={priceLabel} />
    </span>
    <PriceSlot price={lead} reserve={leadReserve} />
  </>;
  // Every move is measured in dollars. A header's price may be in the coin it trades against.
  const inQuote = useCoinPriceCurrency()?.currency === "quote";
  const move = <HeadlineChange cap={cap} change={change} reserve={leadReserve} namesDollars={coinHeader && inQuote} />;
  const detail = cap !== undefined && <PriceBesideCap cap={cap} price={price} reserve={reserve} labelled={coinHeader}>{coinHeader ? move : holder}</PriceBesideCap>;
  if (!coinHeader) return <>{figure}{move}{detail}</>;
  return <><div className={styles.quote} data-no-price={!cap && (price === undefined || price === NO_VALUE)}><div className={styles.quoteLead}>{figure}</div>{!cap && move}</div>{detail}{facts}{cap && holder}
    <CoinHeadline delayed={delayed}><PriceSlot price={lead} reserve={leadReserve} />{move}</CoinHeadline></>;
}
