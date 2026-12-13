import clsx from "clsx";
import type { ReactNode } from "react";

import { CopyAddress } from "../../../CopyAddress.tsx";
import type { HomeWallet } from "../../../portfolio.ts";
import { PARTIAL_BALANCE_NOTE } from "../../../account-balance-model.ts";
import { Delta, type DeltaDir } from "../../../kit/Delta.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButtonLink } from "../../../kit/KitButton.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { PORTFOLIO_PATH } from "../../../nav.ts";
import { splitCents } from "../desktop/DesktopPortfolio.tsx";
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
  /** The wallet's own SUI or USDC, which the board draws from its local marks. */
  pay?: PayCoin;
  /** The coin's own logo; without one its letter tile stands in. */
  icon?: string | null;
  amount: string;
  usd: string | null;
  gain?: Readonly<{ pct: string; dir: DeltaDir }>;
}>;

export type PortfolioWalletProps = Readonly<{
  /** Everything you hold in dollars ("$14,251.38"), or null when no value is known. */
  total: string | null;
  activeWallet?: HomeWallet;
  allWallets?: boolean;
  pricedSubtotal?: boolean;
  /** Today's move ("+$96"), null while unknown. */
  today: Readonly<{ text: string; dir: DeltaDir }> | null;
  /** Presale funds counted in the total but not in available wallet coins. */
  presaleFunds?: string;
  balances: readonly PortfolioWalletBalance[];
  /** The wallet sheet's funding actions (Deposit, Withdraw, Bridge). */
  children?: ReactNode;
}>;

/**
 * The phone wallet sheet's total, 24-hour move, and balances.
 */
export function PortfolioWallet({ total, activeWallet, allWallets, pricedSubtotal, today, presaleFunds, balances, children }: PortfolioWalletProps) {
  const [whole, cents] = total === null ? ["—", ""] : splitCents(total);
  return (
    <>
      <div className="wl-tot">
        <h2 className="vh" id="wl-t">Wallet</h2>
        <span aria-hidden={total === null || undefined} className="wl-v num">
          {whole}{cents ? <span className="rf-c">{cents}</span> : null}
        </span>
        {total === null ? <span className="vh">Balance unavailable</span> : null}
        {today ? <Delta dir={today.dir} num text={`${today.text} 24h`} /> : null}
      </div>
      {activeWallet || allWallets ? (
        <div className={styles.walletScope}>
          {activeWallet ? <CopyAddress copyLabel="Copy active wallet address" name={activeWallet.label} value={activeWallet.address} /> : null}
          {allWallets ? <KitButtonLink href={PORTFOLIO_PATH} size="xs" variant="text">All wallets</KitButtonLink> : null}
        </div>
      ) : null}
      {pricedSubtotal ? <p className={clsx("k-row-sub", styles.note)}>{PARTIAL_BALANCE_NOTE}</p> : null}
      {presaleFunds ? <p className={clsx("k-row-sub", styles.note)}>{presaleFunds}</p> : null}
      <div className={clsx("wl-bals", styles.balances)}>
        {balances.map((balance) => (
          <div className="wl-bal" key={balance.key}>
            {balance.pay ? (
              /* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */
              <img alt="" height={32} src={PAY_COIN_ICON[balance.pay]} width={32} />
            ) : (
              <Tile decorative size="sm" src={balance.icon} symbol={balance.symbol} toneKey={balance.key} />
            )}
            <span className="wl-id">
              <span className="wl-sym">{balance.symbol}</span>
              <span className="wl-amt">{balance.amount}</span>
            </span>
            {/* Two fixed lines each side, so a coin with a move is exactly as tall as one without. */}
            <span className={clsx("num", styles.figures)}>
              <span className="wl-val" data-none={balance.usd === null ? "" : undefined}>{balance.usd ?? "No price"}</span>
              {balance.gain ? <Delta label={`Gain ${balance.gain.pct}`} dir={balance.gain.dir} text={balance.gain.pct} /> : null}
            </span>
          </div>
        ))}
      </div>
      {children}
    </>
  );
}
