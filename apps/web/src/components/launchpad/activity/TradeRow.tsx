"use client";

import clsx from "clsx";
import { createContext, useContext, type ReactNode } from "react";
import { explorerTransactionUrl as socialTransactionUrl } from "@blast/core/lib/explorer.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import type { SocialExplorer } from "@blast/core/modules/social/contracts/settings.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { RECENT_TRADES_LIMIT, type TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { exactAtoms, exactText, groupDigits, numShortExact, type Exact } from "@blast/core/web/exact-amount.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { useWalletFilter } from "#web/components/blast-ui/blocks/coin/inspect-wallet.ts";
import { TraderLink } from "#web/components/blast-ui/blocks/coin/TraderLink.tsx";
import { ConceptCorner, type WalletConcept } from "#web/components/blast-ui/blocks/coin/wallet-concepts.tsx";
import { tagNames, tagSentence } from "#web/components/blast-ui/blocks/coin/wallet-tags.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { SkeletonBox, SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { explorerTransactionUrl } from "../transaction/explorer";
import { tradeAge } from "./trade-age.ts";
import type { TradeDid } from "./trade-did.ts";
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

/** The market cap a trade was filled at, or its price for a coin whose supply is unknown. */
export type TradeWorthUnit = "MC" | "Price";
export const WORTH_NAMES: Readonly<Record<TradeWorthUnit, Readonly<{ label: string; explain: string }>>> = {
  MC: { label: "Market cap", explain: "Fill price × current circulating supply" },
  Price: { label: "Price", explain: "Dollars paid for one coin" },
};

export type TradeRowState = Readonly<{ entering: boolean; leaving: boolean; /** One of the coin's largest trades lately. */ big: boolean }>;

/** Which optional parts a list's rows share, so a row with a part missing keeps every column in place. */
export type TradeColumnSet = Readonly<{ did: boolean; trader: boolean; symbol: string | null; worth: TradeWorthUnit }>;
export const TradeColumns = createContext<TradeColumnSet>({ did: false, trader: true, symbol: null, worth: "MC" });

/** Shows a trade on the chart. Null on a page without one. */
export const ShowOnChart = createContext<((trade: Readonly<{ position: string; timestampMs: number; side: "buy" | "sell" }>) => void) | null>(null);

export type TradeAmount = Readonly<{ atoms: bigint | string | null | undefined; decimals: number | null; symbol: string; fee?: bigint }>;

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
  profile: TraderProfile | null;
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

/** `132.7K`, `376`, `0.0125`: short, and never zero for an amount above it. */
function shortAmount({ atoms, decimals }: TradeAmount): string {
  const amount = exactAtoms(atoms, decimals);
  if (!amount) return "—";
  return amount.n >= 1_000n * 10n ** BigInt(amount.scale) ? numShortExact(amount) : compactFigure(atoms?.toString(), decimals) ?? "—";
}

function exactAmount({ atoms, decimals, symbol, fee }: TradeAmount): string {
  const text = (value: Exact | null) => value ? groupDigits(exactText(value)) + " " + symbol : "";
  const amount = text(exactAtoms(atoms, decimals));
  return fee && amount ? amount + " (fee " + text(exactAtoms(fee, decimals)) + ")" : amount;
}

/** The whole trade in one sentence: the row's tooltip and what it is called to assistive tech. */
function tradeSentence({ side, coins, paid, gross }: Pick<TradeRowProps, "side" | "coins" | "paid" | "gross">): string {
  const sold = side === "sell";
  const amount = exactAmount(coins);
  const quote = paid ? exactAmount(paid) : "";
  return (sold ? "Sold " : "Bought ") + (amount || "an unknown amount") + (quote && " for " + quote) + (gross ? ", before wallet fees" : "");
}

/**
 * One trade, in every place that lists them: who, buy or sell, the dollars, what it was to them, the coins, the market
 * cap and the age. A narrow list folds the same facts into two lines. Pressing the trader opens them; pressing
 * anywhere else shows the trade on the chart.
 */
export function TradeRow(props: TradeRowProps) {
  const { observe, position, side, value, at, did, coins, wallet, timestampMs, digest, explorer, entering, leaving, big } = props;
  const columns = useContext(TradeColumns);
  const show = useContext(ShowOnChart);
  const open = useWalletFilter(wallet);
  const sentence = tradeSentence(props);
  return <li ref={observe} data-stat={position} data-side={side} title={show ? undefined : sentence} className={styles.row} data-live-trade={entering ? side : undefined}
    data-selected={(wallet && open?.address === wallet.toLowerCase() && columns.trader) || undefined}
    data-leaving={leaving || undefined} inert={leaving} aria-hidden={leaving || undefined}>
    {show && <ButtonBase className={styles.spot} title={sentence} aria-label={sentence + ". Show on chart"}
      onClick={() => show({ position, timestampMs, side })} />}
    {columns.trader && <Trader {...props} />}
    <b className={styles.type} data-folded={(columns.did && did !== null) || undefined}>{side === "sell" ? "Sell" : "Buy"}</b>
    <span className={styles.value} data-big={big || undefined}><span>{value}</span>{big && <span className="sr-only"> Big trade</span>}</span>
    {columns.did && <span className={styles.did} title={did ? [did.word, did.note].filter(Boolean).join(" ") : undefined}>
      {did && <><b>{did.word}</b>{did.note && <> <span data-tone={did.tone}>{did.note}</span></>}</>}
    </span>}
    <span className={styles.amount}>{shortAmount(coins)}<span className="sr-only"> {coins.symbol}</span></span>
    <span className={styles.worth}>{at ?? "—"}<span className="sr-only"> {WORTH_NAMES[columns.worth].label.toLowerCase()}</span></span>
    <Age at={timestampMs} href={digest} explorer={explorer} />
  </li>;
}

function Trader({ wallet, profile, tags = [], tagged = tagSentence(tags), gross }: Pick<TradeRowProps, "wallet" | "profile" | "tags" | "tagged" | "gross">) {
  const name = profile?.callsign ?? (wallet ? shortAddress(wallet) : "Unknown trader");
  const who = <>
    <span className={styles.face} title={tagged || undefined}>
      <AvatarBall decorative name={profile?.callsign ?? wallet ?? "?"} src={profile?.avatarUrl} size="xs" empty={!profile && !wallet}
        tone={profile ? buyerTone(profile.callsign) : undefined} />
      <ConceptCorner concepts={tags} />
      {tagged && <span className="sr-only">{tagNames(tags)} </span>}
    </span>
    <span className={styles.name} title={profile ? "@" + profile.callsign : wallet ?? undefined}>{name}</span>
    {gross && <small title="Swap amounts before wallet fees">Gross</small>}
  </>;
  return <TraderLink className={styles.trader} address={wallet} name={name}
    href={profile ? profilePagePath(profile.callsign) : wallet && walletPagePath(wallet)}>{who}</TraderLink>;
}

/** The only part of a row that redraws each second: one shared clock serves every row's age. On a wide list it opens the transaction. */
function Age({ at, href: digest, explorer }: Readonly<{ at: number; href: string | null; explorer: TradeExplorer }>) {
  const now = useCommitClock();
  const href = useTransactionUrl(digest, explorer);
  const time = <time dateTime={new Date(at).toISOString()} aria-label={now ? tradeAge(at, now) : "Trade time"}>{tradeAge(at, now, true)}</time>;
  return href
    ? <a className={styles.age} href={href} rel="noopener noreferrer" target="_blank" title={new Date(at).toLocaleString() + ". View transaction"}>{time}</a>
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

/** The box a list of trades sits in: it measures its own width, and its rows fold by it. */
export function TradeRows({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  const columns = useContext(TradeColumns);
  return <div className={clsx(styles.table, className)} data-did={columns.did || undefined} data-trader={columns.trader || undefined}>{children}</div>;
}

export const tradeListClass = styles.list;

export function TradeListSkeleton({ count = RECENT_TRADES_LIMIT }: Readonly<{ count?: number }> = {}) {
  return <TradeRows>
    <SkeletonRows label="Reading trades" count={count} className={clsx(styles.list, styles.loading)} rowClassName={styles.row}>
      <span className={styles.trader}><span className={styles.face}><SkeletonBox className={styles.ball} round /></span><SkeletonText>0x615d…fffb</SkeletonText></span>
      <span className={styles.type}><SkeletonText>Buy</SkeletonText></span>
      <span className={styles.value}><SkeletonText>$16.18</SkeletonText></span>
      <span className={styles.amount}><SkeletonText>132.7K</SkeletonText></span>
      <span className={styles.worth}><SkeletonText>$4.67M</SkeletonText></span>
      <span className={styles.age}><SkeletonText>2m</SkeletonText></span>
    </SkeletonRows>
  </TradeRows>;
}
