"use client";

import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/lib/format.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import clsx from "clsx";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { ChevronIcon } from "../../../Icons.tsx";
import { IntentLink } from "../../../NavigationLink.tsx";
import { positionOf, restorePosition, type Position } from "../../../list-restoration.ts";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "../../../Skeleton.tsx";
import { CopyAddress } from "../../../CopyAddress.tsx";
import { OUTDATED, UNAVAILABLE_NOTE, UNPRICED_NOTE, type HomeWallet } from "../../../portfolio.ts";
import { kitSlots } from "../../../kit/board-slots.ts";
import { Delta, type DeltaDir } from "../../../kit/Delta.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { RollingTotal } from "../../../RollingFigure.tsx";
import { verifiedText } from "../../../verified-text.ts";
import { splitCents } from "../desktop/DesktopPortfolio.tsx";
import { BalancesEye } from "./BalancesEye.tsx";
import { SellAllButton, type SellAllOffer } from "./SellAll.tsx";
import { FoldedBalances, useFoldedBalances } from "./FoldedBalances.tsx";
import styles from "./PortfolioWallet.module.css";

/**
 * One line of the wallet sheet: "140.10" SUI, worth "$507.16". Every coin you hold gets a line, so
 * the lines add up to the total over them instead of leaving the rest of it unexplained.
 */
export type PortfolioWalletBalance = Readonly<{
  /** The exact coin type for a holding, or a summary row's own key. */
  key: string;
  /** The ticker as shown ("SUI", "JOEY"), or what the line stands for ("Other coins"). */
  symbol: string;
  /** Our coin list's check or the team's, as on every other list. */
  verified?: boolean;
  verifiedCommunity?: boolean;
  /** The wallet's own SUI or USDC, which the board draws from its local marks. */
  pay?: PayCoin;
  /** The coin's own logo; without one its letter tile stands in. */
  logo?: string | null;
  name?: string;
  href?: string;
  presaleId?: string | null;
  amount: string;
  usd: string | null;
  gain?: Readonly<{ pct: string; dir: DeltaDir }>;
  /** A word in the gain's place, for coins that have none to measure: never beside a `gain`. */
  note?: string;
  /** Worth less than ten cents, so it folds with the others like it. */
  dust?: true;
}>;

export type PortfolioWalletProps = Readonly<{
  /** Everything you hold in dollars ("$14,251.38"), or null when no value is known. */
  total: string | null;
  hasUnpricedAssets?: boolean;
  /** The last refresh failed, so the total is an older one. It says so in the move's place. */
  outdated?: boolean;
  activeWallet?: HomeWallet;
  /** Today's move ("+$96"), null while unknown. */
  today: Readonly<{ text: string; dir: DeltaDir }> | null;
  /** Presale funds counted in the total but not in available wallet coins. */
  presaleFunds?: string;
  holdingsPending?: boolean;
  /** Nothing is read yet: every line is a stand-in. */
  loading?: boolean;
  balances: readonly PortfolioWalletBalance[];
  /** What the `dust` balances add up to ("$0.17"). */
  smallTotal?: string;
  /** No destination when the wallet is already over this coin. */
  onOpenCoin?: (href: string | null, position?: Position) => void;
  returnPosition?: Position;
  /** Sell all, over the coins you hold; left out when nothing can be sold. */
  sellAll?: SellAllOffer;
  /** The wallet sheet's funding actions (Deposit, Withdraw, Bridge). */
  children?: ReactNode;
  orders?: ReactNode;
}>;

const COINS = [0, 1, 2];
const CASH_AND_COINS = [...COINS, 3, 4];

function WalletTotal({ total, starred, loading }: Readonly<{ total: string | null; starred: boolean; loading: boolean }>) {
  if (loading) return <span className="wl-v num"><SkeletonRegion inline label="Loading portfolio"><SkeletonText>$000.00</SkeletonText></SkeletonRegion></span>;
  const [whole, cents] = splitCents(total ?? NO_VALUE);
  return (
    <span aria-hidden={total === null || total === HIDDEN_AMOUNT || undefined} className="wl-v num">
      <RollingTotal of={total ?? undefined} text={whole} />{cents ? <span className="rf-c"><RollingTotal of={total ?? undefined} text={cents} /></span> : null}{starred ? "*" : null}
    </span>
  );
}

function WalletScope({ wallet, loading }: Readonly<{ wallet: HomeWallet | undefined; loading: boolean }>) {
  if (!wallet && !loading) return null;
  return (
    <div className={styles.walletScope}>
      {wallet ? <CopyAddress copyLabel="Copy active wallet address" name={wallet.label} value={wallet.address} /> : <SkeletonText>0x0000…0000</SkeletonText>}
    </div>
  );
}

function PendingRows({ rows }: Readonly<{ rows: readonly number[] }>) {
  return (
    <SkeletonRegion label="Loading wallet holdings">
      {rows.map((row) => (
        <div aria-hidden="true" className="wl-bal" key={row}>
          <SkeletonBox className={styles.mark} round />
          <span className="wl-id">
            <span className="wl-sym"><SkeletonText>COIN</SkeletonText></span>
            <span className="wl-amt"><SkeletonText>0,000.00</SkeletonText></span>
          </span>
          <span className="wl-val"><SkeletonText>$000.00</SkeletonText></span>
        </div>
      ))}
    </SkeletonRegion>
  );
}

/** The line under the total: the day's move, its place while the wallet loads (`held`: and after it, in a sheet that opened loading), or that the total is an older one. */
function WalletMove({ loading, held, outdated, today }: Readonly<{ loading: boolean; held: boolean; outdated: boolean; today: PortfolioWalletProps["today"] }>) {
  if (loading) return <span aria-hidden="true" className="k-delta" data-dir="flat"><SkeletonText>+0.0% 24h</SkeletonText></span>;
  if (outdated) return <span className="k-delta" data-dir="flat">{OUTDATED}</span>;
  if (today) return <Delta dir={today.dir} num text={`${today.text} 24h`} />;
  return held ? <span aria-hidden="true" className="k-delta">{"\u00a0"}</span> : null;
}

function BalanceRow({ balance, onOpenCoin }: Readonly<{ balance: PortfolioWalletBalance; onOpenCoin: PortfolioWalletProps["onOpenCoin"] }>) {
  const link = useRef<HTMLAnchorElement>(null);
  const content = (
    <>
      {balance.pay ? (
        /* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */
        <img alt="" height={32} src={PAY_COIN_ICON[balance.pay]} width={32} />
      ) : (
        <Tile decorative size="sm" src={balance.logo} symbol={balance.symbol} toneKey={balance.key} />
      )}
      <span className="wl-id">
        <span className={clsx("wl-sym", styles.symbol)}>
          <span>{balance.symbol}</span>
          {verifiedText(balance) ? <VerifiedMark community={balance.verifiedCommunity} /> : null}
          {balance.href ? <ChevronIcon className={styles.chevron} strokeWidth={2} /> : null}
        </span>
        <span className="wl-amt">{balance.amount}</span>
      </span>
      {/* Two fixed lines each side, so a coin with a move is exactly as tall as one without. */}
      <span className={clsx("num", styles.figures)}>
        <span className="wl-val" data-none={balance.usd === null ? "" : undefined}>{balance.usd}</span>
        {balance.gain ? <Delta label={`Gain ${balance.gain.pct}`} dir={balance.gain.dir} text={balance.gain.pct} /> : null}
        {balance.note ? <span className="wl-amt">{balance.note}</span> : null}
      </span>
    </>
  );
  const { href, name, symbol, logo, presaleId, verified, verifiedCommunity } = balance;
  if (!href) return <div className={kitSlots.walletBalance}>{content}</div>;
  return (
    <IntentLink ref={link} className={kitSlots.walletBalance} data-list-row={balance.key} href={href}
      destinationCoin={{ symbol, name: name ?? symbol, address: balance.key, logo: logo ?? null, presaleId, verified, verifiedCommunity }}
      onNavigate={(event) => {
        const destination = presaleId ? presalePath(presaleId) : href;
        const path = window.location.pathname;
        if (path === destination || path === href || path === `/coin/${balance.key}`) {
          event.preventDefault();
          onOpenCoin?.(null);
          return;
        }
        const list = link.current?.parentElement;
        onOpenCoin?.(destination, list ? positionOf(list, link.current, list) : undefined);
      }}>
      {content}
      {name && name.toLowerCase() !== symbol.toLowerCase() ? <span className="vh">{name}</span> : null}
    </IntentLink>
  );
}

/** Every balance in order: Sell all before the first coin (or before the line they all fold behind), and the ones under ten cents behind one line. */
function BalanceRows({ balances, onOpenCoin, onSellAll, openAt, sellAll, smallTotal }: Pick<PortfolioWalletProps, "balances" | "onOpenCoin" | "sellAll" | "smallTotal"> & Readonly<{
  onSellAll?: () => void; openAt?: string | null;
}>) {
  const { shown, opened, fold } = useFoldedBalances(balances, openAt);
  const firstHeld = shown.findIndex((balance) => !balance.pay);
  const clear = sellAll && onSellAll ? <SellAllButton {...sellAll} onOpen={onSellAll} phone /> : null;
  return <>
    {shown.map((balance, index) => <Fragment key={balance.key}>
      {index === firstHeld ? clear : null}
      <BalanceRow balance={balance} onOpenCoin={onOpenCoin} />
    </Fragment>)}
    {fold && firstHeld < 0 ? clear : null}
    {fold && smallTotal !== undefined ? <FoldedBalances {...fold} total={smallTotal} /> : null}
    {opened.map((balance) => <BalanceRow balance={balance} key={balance.key} onOpenCoin={onOpenCoin} />)}
  </>;
}

/**
 * The phone wallet sheet's total, 24-hour move, and balances.
 */
export function PortfolioWallet({ total, hasUnpricedAssets, outdated = false, activeWallet, today, presaleFunds, balances, smallTotal, onOpenCoin, returnPosition, sellAll, holdingsPending, loading = false, orders, children, onSellAll }: PortfolioWalletProps & Readonly<{ onSellAll?: () => void }>) {
  // Reserve the pending rows for this opening only. A known small wallet still opens compact.
  const [reserveRows] = useState(Boolean(holdingsPending));
  const list = useRef<HTMLDivElement>(null);
  const pending = loading || holdingsPending;
  useLayoutEffect(() => {
    const root = list.current;
    if (!root || !returnPosition || pending) return;
    const frame = requestAnimationFrame(() => restorePosition(root, returnPosition, root));
    return () => cancelAnimationFrame(frame);
  }, [returnPosition, pending]);
  const note = loading ? null : total === null ? UNAVAILABLE_NOTE : hasUnpricedAssets ? UNPRICED_NOTE : null;
  return (
    <>
      <div className="wl-tot">
        <h2 className="vh" id="wl-t">Wallet</h2>
        <div className={styles.total}>
          <WalletTotal loading={loading} starred={note !== null || outdated} total={total} />
          <BalancesEye className={styles.eye} />
        </div>
        <WalletMove held={reserveRows} loading={loading} outdated={outdated} today={today} />
      </div>
      {note ? <p className={clsx("k-row-sub", styles.note)}>* {note}</p> : null}
      <WalletScope loading={loading} wallet={activeWallet} />
      {presaleFunds ? <p className={clsx("k-row-sub", styles.note)}>{presaleFunds}</p> : null}
      <div ref={list} className={clsx("wl-bals", styles.balances, reserveRows && styles.reserved)}>
        {orders}
        <BalanceRows balances={balances} onOpenCoin={onOpenCoin} onSellAll={onSellAll} openAt={returnPosition?.row} sellAll={sellAll} smallTotal={smallTotal} />
        {holdingsPending ? <PendingRows rows={loading ? CASH_AND_COINS : COINS} /> : null}
      </div>
      {children}
    </>
  );
}
