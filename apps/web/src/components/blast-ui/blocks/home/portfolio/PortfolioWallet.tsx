import type { ReactNode } from "react";

import { Delta, type DeltaDir } from "../../../kit/Delta.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButtonLink } from "../../../kit/KitButton.tsx";
import { splitCents } from "../desktop/DesktopPortfolio.tsx";

/** One wallet coin as the sheet lists it: "140.10" SUI, worth "$507.16". */
export type PortfolioWalletBalance = Readonly<{ symbol: PayCoin; amount: string; usd: string | null }>;

export type PortfolioWalletProps = Readonly<{
  /** Everything you hold in dollars ("$14,251.38"): the cents show small and grey. */
  total: string;
  /** Today's move ("+$96"), null while unknown. */
  today: Readonly<{ text: string; dir: DeltaDir }> | null;
  balances: readonly PortfolioWalletBalance[];
  /** Your profile, where the whole portfolio lives. */
  profileHref: string;
  /** The wallet sheet's own row between the balances and the Portfolio link (Deposit, Withdraw, Bridge). */
  children?: ReactNode;
}>;

/**
 * The phone wallet sheet's money (Mobile.dc.html `.wl-tot`, `.wl-bals`, `.wl-pf`): the total with
 * today's move, the SUI and USDC you hold, and the way to the full portfolio. The sheet itself and
 * its funding row belong to the wallet; this fills it.
 */
export function PortfolioWallet({ total, today, balances, profileHref, children }: PortfolioWalletProps) {
  const [whole, cents] = splitCents(total);
  return (
    <>
      <div className="wl-tot">
        <h2 className="vh" id="wl-t">Wallet</h2>
        <span className="wl-v num">{whole}{cents ? <span className="rf-c">{cents}</span> : null}</span>
        {today ? <Delta dir={today.dir} num text={`${today.text} today`} /> : null}
      </div>
      <div className="wl-bals">
        {balances.map((balance) => (
          <div className="wl-bal" key={balance.symbol}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */}
            <img alt="" height={32} src={PAY_COIN_ICON[balance.symbol]} width={32} />
            <span className="wl-sym">{balance.symbol}</span>
            <span className="num">{balance.amount}{balance.usd ? <span>{balance.usd}</span> : null}</span>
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
