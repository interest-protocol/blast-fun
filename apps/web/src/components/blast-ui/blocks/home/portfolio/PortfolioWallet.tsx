import type { ReactNode } from "react";

import { Delta, type DeltaDir } from "../../../kit/Delta.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButtonLink } from "../../../kit/KitButton.tsx";
import { Tile } from "../../../kit/Tile.tsx";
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
}>;

export type PortfolioWalletProps = Readonly<{
  /** Everything you hold in dollars ("$14,251.38"): the cents show small and grey. */
  total: string;
  /** Today's move ("+$96"), null while unknown. */
  today: Readonly<{ text: string; dir: DeltaDir }> | null;
  /**
   * Some of what you hold has no price, so the total is a subtotal: the sheet says " · Partial"
   * after it and explains which assets were excluded. Absent when the total is complete.
   */
  partial?: string;
  /** Presale funds counted in the total but not in available wallet coins. */
  presaleFunds?: string;
  balances: readonly PortfolioWalletBalance[];
  /** Your profile, where the whole portfolio lives. */
  profileHref: string;
  /** The wallet sheet's own row between the balances and the Portfolio link (Deposit, Withdraw, Bridge). */
  children?: ReactNode;
}>;

/**
 * The phone wallet sheet's money (Mobile.dc.html `.wl-tot`, `.wl-bals`, `.wl-pf`): the total with
 * today's move, every coin you hold, and the way to the full portfolio. The sheet itself and its
 * funding row belong to the wallet; this fills it.
 */
export function PortfolioWallet({ total, today, partial, presaleFunds, balances, profileHref, children }: PortfolioWalletProps) {
  const [whole, cents] = splitCents(total);
  return (
    <>
      <div className="wl-tot">
        <h2 className="vh" id="wl-t">Wallet</h2>
        <span className="wl-v num">
          {whole}{cents ? <span className="rf-c">{cents}</span> : null}
          {partial ? <span className="rf-c"> · Partial</span> : null}
        </span>
        {today ? <Delta dir={today.dir} num text={`${today.text} today`} /> : null}
      </div>
      {partial ? <p className={`k-row-sub ${styles.partialNote}`}>{partial}</p> : null}
      {presaleFunds ? <p className="k-row-sub">{presaleFunds}</p> : null}
      <div className="wl-bals">
        {balances.map((balance) => (
          <div className="wl-bal" key={balance.key}>
            {balance.pay ? (
              /* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */
              <img alt="" height={32} src={PAY_COIN_ICON[balance.pay]} width={32} />
            ) : (
              <Tile decorative size="sm" src={balance.icon} symbol={balance.symbol} toneKey={balance.key} />
            )}
            <span className={`wl-sym ${styles.sym}`}>{balance.symbol}</span>
            <span className={`num ${styles.figures}`}>{balance.amount}{balance.usd ? <span>{balance.usd}</span> : null}</span>
          </div>
        ))}
      </div>
      {children}
      <KitButtonLink className="wl-pf" href={profileHref} variant="text"
        icon={<svg aria-hidden="true" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="18"><path d="M3 3v18h18M7 15l4-4 3 3 6-6" /></svg>}>
        Portfolio
      </KitButtonLink>
    </>
  );
}
