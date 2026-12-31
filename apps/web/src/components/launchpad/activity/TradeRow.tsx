"use client";

import clsx from "clsx";
import { useContext, useState, type ReactNode } from "react";
import { explorerTransactionUrl as socialTransactionUrl } from "@blast/core/lib/explorer.ts";
import type { SocialExplorer } from "@blast/core/modules/social/contracts/settings.ts";
import { RECENT_TRADES_LIMIT } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { useWalletFilter } from "#web/components/blast-ui/blocks/coin/inspect-wallet.ts";
import { PersonCell, PersonSkeleton } from "#web/components/blast-ui/blocks/coin/PersonCell.tsx";
import type { WalletConcept } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { explorerTransactionUrl } from "../transaction/explorer";
import { tradeAge } from "./trade-age.ts";
import { shortAmount, wholeAmount, wholeFee, type TradeAmount } from "./trade-amount.ts";
import { OpenTrade, ShowOnChart, TradeColumns, WORTH_NAMES } from "./trade-columns.ts";
import { TradeDetails } from "./TradeDetails.tsx";
import { didShown, type TradeDid } from "./trade-did.ts";
import { whoShows, type Who } from "./who-shows.ts";
import { momentText } from "./trade-filter-words.ts";
import styles from "./TradeRow.module.css";

export type TransactionExplorer = Readonly<{ environment: string; explorer: Readonly<{ baseUrl: string }> }>;
export type TradeExplorer = TransactionExplorer | SocialExplorer | null;

/** The transaction's page on the explorer the viewer chose. The builder compares `environment` with "non-production" only; any other value is held to https. */
export function useTransactionUrl(digest: string | null, explorer: TradeExplorer): string | null {
  const { explorer: choice } = useDevicePrefs();
  if (!digest || !explorer) return null;
  return (typeof explorer === "string"
    ? socialTransactionUrl(explorer, digest)
    : explorerTransactionUrl(explorer as Parameters<typeof explorerTransactionUrl>[0], digest, choice)) || null;
}

export type TradeRowState = Readonly<{ entering: boolean; leaving: boolean; /** One of the coin's largest trades lately. */ big: boolean }>;

export type TradeRowProps = TradeRowState & Readonly<{
  /** Tells the list that this row, the trade at `position`, is on screen. */
  observe?: (row: HTMLElement | null) => (() => void) | undefined;
  position: string;
  side: "buy" | "sell";
  /** The trade's dollars, or its amount in the quote coin where the dollars are not known. */
  value: string;
  /** Those dollars, exact; null where they are not known. */
  usd: string | null;
  /** The market cap or price it was filled at. */
  at: string | null;
  did: TradeDid | null;
  /** What was bought or sold, and what was paid for it. */
  coins: TradeAmount;
  paid: TradeAmount | null;
  profile: Who;
  /** Another name for them: the wallet's own `.sui` name. */
  name?: string | null;
  /** The trader's wallet, when the row knows it. */
  wallet: string | null;
  tags?: readonly WalletConcept[];
  /** Why it carries them, with its own figures where they are known. Left out: what each tag means. */
  tagged?: string;
  timestampMs: number;
  digest: string | null;
  explorer: TradeExplorer;
  /** The amounts are the swap's own, before fees the wallet paid beside it. */
  gross?: boolean;
}>;

/** The trade itself, without how its list shows it. */
export type TradeRowFacts = Omit<TradeRowProps, keyof TradeRowState | "observe">;

function exactAmount(amount: TradeAmount): string {
  const whole = wholeAmount(amount), fee = wholeFee(amount);
  return fee && whole ? whole + " (fee " + fee + ")" : whole;
}

/** The whole trade in one sentence: the row's tooltip and what it is called to assistive tech. */
function tradeSentence({ side, coins, paid, gross }: Pick<TradeRowProps, "side" | "coins" | "paid" | "gross">, hidden: boolean): string {
  const sold = side === "sell";
  if (hidden) return (sold ? "Sold " : "Bought ") + coins.symbol + ", amount hidden";
  const amount = exactAmount(coins);
  const quote = paid ? exactAmount(paid) : "";
  return (sold ? "Sold " : "Bought ") + (amount || "an unknown amount") + (quote && " for " + quote) + (gross ? ", before wallet fees" : "");
}

/** What the trade was to its trader, and what they hold after it. */
function Did({ word, note, tone }: ReturnType<typeof didShown> & Readonly<{ tone: TradeDid["tone"] }>) {
  if (!word && !note) return <span className={styles.did} />;
  return <span className={styles.did} title={[word, note].filter(Boolean).join(" ")}>
    {word && <b>{word}</b>}{note && <> <span data-tone={tone}>{note}</span></>}
  </span>;
}

/** The dollars, and the word for a big one. A press opens the trade in full. */
function Value({ value, big, hidden, onOpen }: Readonly<{ value: ReactNode; big: boolean; hidden: boolean; onOpen: (() => void) | null }>) {
  const said = <><span>{hidden ? HIDDEN_AMOUNT : value}</span>{big && !hidden && <span className="sr-only"> Big trade</span>}</>;
  const marked = big && !hidden || undefined;
  return onOpen
    ? <ButtonBase className={styles.value} data-big={marked} aria-haspopup="dialog" title="Trade details" onClick={onOpen}>{said}<span className="sr-only">. Trade details</span></ButtonBase>
    : <span className={styles.value} data-big={marked}>{said}</span>;
}

function Coins({ coins, hidden }: Readonly<{ coins: TradeAmount; hidden: boolean }>) {
  return <span className={styles.amount}>{hidden ? HIDDEN_AMOUNT : shortAmount(coins)}<span className="sr-only"> {coins.symbol}</span></span>;
}

/** Why they carry a tag may say what this trade came to, which the viewer hides, or what they held after it, which they do not show: then it says only what the tag means. */
function Trader({ wallet, profile, name, tags, tagged, gross, hidden }: TradeRowProps & Readonly<{ hidden: boolean }>) {
  const { owns } = useOwnAmounts(), { figures } = whoShows(profile, owns(wallet)), plain = hidden || !figures;
  return <span className={styles.trader}><PersonCell wallet={wallet} profile={profile ?? null} name={name} tags={tags} tagged={plain ? undefined : tagged}>
    {gross && <small title="Swap amounts before wallet fees">Gross</small>}
  </PersonCell></span>;
}

/** The trader whose panel is open: their rows stand out in a list of everybody. */
function useIsOpen(wallet: string | null): boolean {
  const open = useWalletFilter(wallet);
  return !!wallet && open?.address === wallet.toLowerCase();
}

/**
 * One trade, in every place that lists them: who, buy or sell, the dollars, what it was to them, the coins, the market
 * cap and the age. A narrow list folds the same facts into two lines. Pressing the trader opens them; pressing
 * anywhere else shows the trade on the chart. The viewer's own amounts hide with their balances.
 */
export function TradeRow(props: TradeRowProps) {
  const { observe, position, side, at, did, coins, wallet, timestampMs, digest, explorer, entering, leaving } = props;
  const { hides, owns } = useOwnAmounts();
  const hidden = hides(wallet), own = owns(wallet), open = useIsOpen(wallet);
  const columns = useContext(TradeColumns);
  const show = useContext(ShowOnChart), openTrade = useContext(OpenTrade);
  const sentence = tradeSentence(props, hidden);
  const shown = didShown(did, { hidden, ...whoShows(props.profile, own) });
  return <li ref={observe} data-stat={position} data-side={side} title={show ? undefined : sentence} className={styles.row} data-live-trade={entering ? side : undefined}
    data-selected={(open && columns.trader) || undefined}
    data-leaving={leaving || undefined} inert={leaving} aria-hidden={leaving || undefined}>
    {show && <ButtonBase className={styles.spot} title={sentence} aria-label={sentence + ". Show on chart"}
      onClick={() => show({ position, timestampMs, side })} />}
    {columns.trader && <Trader {...props} hidden={hidden} />}
    <b className={styles.type} data-folded={(columns.did && shown.word !== null) || undefined}>{side === "sell" ? "Sell" : "Buy"}</b>
    <Value value={props.value} big={props.big} hidden={hidden} onOpen={openTrade && (() => openTrade(props))} />
    {columns.did && <Did {...shown} tone={did?.tone} />}
    <Coins coins={coins} hidden={hidden} />
    <span className={styles.worth}>{at ?? "—"}<span className="sr-only"> {WORTH_NAMES[columns.worth].label.toLowerCase()}</span></span>
    <Age at={timestampMs} href={digest} explorer={explorer} />
  </li>;
}

/** The day and time where the viewer is: only the browser knows it. */

/** The only part of a row that redraws each second: one shared clock serves every row's age. On a wide list it opens the transaction. */
function Age({ at, href: digest, explorer }: Readonly<{ at: number; href: string | null; explorer: TradeExplorer }>) {
  const now = useCommitClock();
  const href = useTransactionUrl(digest, explorer);
  const time = <time dateTime={new Date(at).toISOString()} aria-label={now ? tradeAge(at, now) : "Trade time"}>{tradeAge(at, now, true)}</time>;
  return href
    ? <a className={styles.age} href={href} rel="noopener noreferrer" target="_blank" title={(now ? momentText(at) + ". " : "") + "View transaction"}>{time}</a>
    : <span className={styles.age}>{time}</span>;
}

/** The column names over a wide list. A narrow one says each fact in place. */
export function TradeHead({ children }: Readonly<{ children?: ReactNode }>) {
  const columns = useContext(TradeColumns);
  return <div className={styles.head}>
    <div className={styles.names} aria-hidden="true" data-did={columns.did || undefined} data-trader={columns.trader || undefined}>
      {columns.trader && <span className={styles.trader}>Trader</span>}
      <span className={styles.type}>Type</span>
      <span className={styles.value}>Value</span>
      {columns.did && <span className={styles.did}>What they did</span>}
      <span className={styles.amount}>{columns.symbol ?? "Amount"}</span>
      <span className={styles.worth} title={WORTH_NAMES[columns.worth].explain}>{columns.trader ? WORTH_NAMES[columns.worth].label : columns.worth}</span>
      <span className={styles.age}>Age</span>
    </div>
    {children}
  </div>;
}

/** The box a list of trades sits in: it measures its own width, its rows fold by it, and one trade at a time opens over it. */
export function TradeRows({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  const columns = useContext(TradeColumns);
  const [opened, open] = useState<TradeRowFacts | null>(null);
  return <OpenTrade value={open}>
    <div className={clsx(styles.table, className)} data-did={columns.did || undefined} data-trader={columns.trader || undefined}>{children}</div>
    <TradeDetails trade={opened} close={() => open(null)} />
  </OpenTrade>;
}

export function TradeListSkeleton({ count = RECENT_TRADES_LIMIT }: Readonly<{ count?: number }> = {}) {
  return <TradeRows>
    <SkeletonRows label="Reading trades" count={count} className={clsx(styles.list, styles.loading)} rowClassName={styles.row}>
      <span className={styles.trader}><PersonSkeleton /></span>
      <span className={styles.type}><SkeletonText>Buy</SkeletonText></span>
      <span className={styles.value}><SkeletonText>$16.18</SkeletonText></span>
      <span className={styles.amount}><SkeletonText>132.7K</SkeletonText></span>
      <span className={styles.worth}><SkeletonText>$4.67M</SkeletonText></span>
      <span className={styles.age}><SkeletonText>2m</SkeletonText></span>
    </SkeletonRows>
  </TradeRows>;
}
