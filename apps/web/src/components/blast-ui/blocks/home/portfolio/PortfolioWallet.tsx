"use client";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import clsx from "clsx";
import { Fragment, useState, type ReactNode } from "react";

import { SkeletonBox, SkeletonRegion, SkeletonText } from "../../../Skeleton.tsx";
import { CopyAddress } from "../../../CopyAddress.tsx";
import { UNAVAILABLE_NOTE, UNAVAILABLE_USD, UNPRICED_NOTE, type HomeWallet } from "../../../portfolio.ts";
import { Delta, type DeltaDir } from "../../../kit/Delta.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { verifiedText } from "../../../verified-text.ts";
import { splitCents } from "../desktop/DesktopPortfolio.tsx";
import { BalancesEye } from "./BalancesEye.tsx";
import { SellAllButton, type SellAllOffer } from "./SellAll.tsx";
import styles from "./PortfolioWallet.module.css";

/**
 * One line of the wallet sheet: "140.10" SUI, worth "$507.16". Every coin you hold gets a line, so
 * the lines add up to the total over them instead of leaving the rest of it unexplained.
 */
export type PortfolioWalletBalance = Readonly<{
  /** The row's own key: a coin type, or a pay coin's symbol. */
  key: string;
  /** The ticker as shown ("SUI", "JOEY"), or what the line stands for ("Other coins"). */
  symbol: string;
  /** Our coin list's check or the team's, as on every other list. */
  verified?: boolean;
  verifiedCommunity?: boolean;
  /** The wallet's own SUI or USDC, which the board draws from its local marks. */
  pay?: PayCoin;
  /** The coin's own logo; without one its letter tile stands in. */
  icon?: string | null;
  amount: string;
  usd: string | null;
  gain?: Readonly<{ pct: string; dir: DeltaDir }>;
  /** A word in the gain's place, for coins that have none to measure: never beside a `gain`. */
  note?: string;
}>;

export type PortfolioWalletProps = Readonly<{
  /** Everything you hold in dollars ("$14,251.38"), or null when no value is known. */
  total: string | null;
  hasUnpricedAssets?: boolean;
  activeWallet?: HomeWallet;
  /** Today's move ("+$96"), null while unknown. */
  today: Readonly<{ text: string; dir: DeltaDir }> | null;
  /** Presale funds counted in the total but not in available wallet coins. */
  presaleFunds?: string;
  holdingsPending?: boolean;
  balances: readonly PortfolioWalletBalance[];
  /** Sell all, over the coins you hold; left out when nothing can be sold. */
  sellAll?: SellAllOffer;
  /** The wallet sheet's funding actions (Deposit, Withdraw, Bridge). */
  children?: ReactNode;
  orders?: ReactNode;
}>;

/**
 * The phone wallet sheet's total, 24-hour move, and balances.
 */
export function PortfolioWallet({ total, hasUnpricedAssets, activeWallet, today, presaleFunds, balances, sellAll, holdingsPending, orders, children, onSellAll }: PortfolioWalletProps & Readonly<{ onSellAll?: () => void }>) {
  // Reserve the pending rows for this opening only. A known small wallet still opens compact.
  const [reserveRows] = useState(Boolean(holdingsPending));
  const [whole, cents] = splitCents(total ?? UNAVAILABLE_USD);
  const firstHeld = balances.findIndex((balance) => !balance.pay);
  const note = total === null ? UNAVAILABLE_NOTE : hasUnpricedAssets ? UNPRICED_NOTE : null;
  return (
    <>
      <div className="wl-tot">
        <h2 className="vh" id="wl-t">Wallet</h2>
        <div className={styles.total}>
          <span aria-hidden={total === null || total === HIDDEN_AMOUNT || undefined} className="wl-v num">
            {whole}{cents ? <span className="rf-c">{cents}</span> : null}{note ? "*" : null}
          </span>
          <BalancesEye className={styles.eye} />
        </div>
        {today ? <Delta dir={today.dir} num text={`${today.text} 24h`} /> : null}
      </div>
      {note ? <p className={clsx("k-row-sub", styles.note)}>* {note}</p> : null}
      {activeWallet ? (
        <div className={styles.walletScope}>
          {activeWallet ? <CopyAddress copyLabel="Copy active wallet address" name={activeWallet.label} value={activeWallet.address} /> : null}
        </div>
      ) : null}
      {presaleFunds ? <p className={clsx("k-row-sub", styles.note)}>{presaleFunds}</p> : null}
      <div className={clsx("wl-bals", styles.balances, reserveRows && styles.reserved)}>
        {orders}
        {balances.map((balance, index) => <Fragment key={balance.key}>
          {sellAll && onSellAll && index === firstHeld ? <SellAllButton {...sellAll} onOpen={onSellAll} phone /> : null}
          <div className="wl-bal">
            {balance.pay ? (
              /* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */
              <img alt="" height={32} src={PAY_COIN_ICON[balance.pay]} width={32} />
            ) : (
              <Tile decorative size="sm" src={balance.icon} symbol={balance.symbol} toneKey={balance.key} />
            )}
            <span className="wl-id">
              <span className="wl-sym">{balance.symbol}{verifiedText(balance) ? <> <VerifiedMark community={balance.verifiedCommunity} /></> : null}</span>
              <span className="wl-amt">{balance.amount}</span>
            </span>
            {/* Two fixed lines each side, so a coin with a move is exactly as tall as one without. */}
            <span className={clsx("num", styles.figures)}>
              <span className="wl-val" data-none={balance.usd === null ? "" : undefined}>{balance.usd}</span>
              {balance.gain ? <Delta label={`Gain ${balance.gain.pct}`} dir={balance.gain.dir} text={balance.gain.pct} /> : null}
              {balance.note ? <span className="wl-amt">{balance.note}</span> : null}
            </span>
          </div>
        </Fragment>)}
        {holdingsPending ? <SkeletonRegion label="Loading wallet holdings">
          {[0, 1, 2].map((row) => (
            <div aria-hidden="true" className="wl-bal" key={row}>
              <SkeletonBox className={styles.mark} round />
              <span className="wl-id">
                <span className="wl-sym"><SkeletonText>COIN</SkeletonText></span>
                <span className="wl-amt"><SkeletonText>0,000.00</SkeletonText></span>
              </span>
              <span className="wl-val"><SkeletonText>$000.00</SkeletonText></span>
            </div>
          ))}
        </SkeletonRegion> : null}
      </div>
      {children}
    </>
  );
}
