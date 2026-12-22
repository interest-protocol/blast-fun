"use client";

import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import clsx from "clsx";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ReferralReceipt } from "@blast/core/modules/social/referrals/contracts.ts";
import { compareExact, exactAtoms, fixedExact, groupDigits, unitsAt } from "@blast/core/web/exact-amount.ts";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./MonthlyReferrals.module.css";

const monthFormatter = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });
const fullMonthFormatter = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

function payoutAmount(atoms: string, decimals: number) {
  const amount = exactAtoms(atoms, decimals);
  if (!amount) return null;
  const cents = unitsAt(amount, 2, "floor");
  const rounded = compareExact(amount, { n: cents, scale: 2 }) > 0;
  return { rounded, text: groupDigits(fixedExact({ n: rounded ? cents + 1n : cents, scale: 2 }, 2)) };
}

/** `months` is null before the first read: the month cards in skeleton, at their real height. */
export function MonthlyReferrals({ months }: Readonly<{ months: readonly ReferralReceipt[] | null }>) {
  const { explorer } = useDevicePrefs();
  if (months === null) {
    return (
      <SkeletonRegion className={styles.months} label="Loading referral payments">
        {[0, 1, 2].map((row) => (
          <div aria-hidden="true" className={clsx("card", styles.month, styles.summarySkeleton)} key={row}>
            <SkeletonText>December paid</SkeletonText>
          </div>
        ))}
      </SkeletonRegion>
    );
  }
  if (!months.length) return <EmptyState framed icon={<WalletIcon />} title="No referral payments yet" />;

  return (
    <ul className={styles.months} role="list" aria-label="Monthly referral payments">
      {months.map(({ month, payment }) => {
        const assets = payment.assets ?? [{
          coin_type: SUI_COIN_TYPE,
          amount_atoms: payment.amount_atoms,
          decimals: 9,
          symbol: "SUI",
        }];
        const date = new Date(`${month}-01T00:00:00Z`);
        const label = fullMonthFormatter.format(date);
        const href = explorerTransactionUrl(explorer, payment.digest);
        return (
          <li key={month}>
            <details className={clsx("card", styles.month)}>
              <DisclosureSummary aria-label={`${label} paid`} className={styles.summary}>
                <span><time dateTime={month}>{monthFormatter.format(date)}</time> paid</span>
              </DisclosureSummary>
              <div className={styles.panel}>
                <dl className={styles.coins}>
                  {assets.map(({ coin_type, amount_atoms, decimals, symbol }) => {
                    const amount = payoutAmount(amount_atoms, decimals);
                    if (!amount) return null;
                    return (
                      <div key={coin_type}>
                        <dt>
                          <CoinMark coin={{ key: coin_type, coinType: coin_type, iconUrl: null }} size={22} />
                          <span>{symbol}</span>
                        </dt>
                        <dd>
                          {amount.rounded ? <><span aria-hidden="true">≈ </span><span className="sr">Approximately </span></> : null}
                          {amount.text}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                {href ? (
                  <KitButtonLink
                    aria-label={`View ${label} payout transaction`}
                    className={styles.transaction}
                    href={href}
                    rel="noopener noreferrer"
                    size="lg"
                    start
                    target="_blank"
                    variant="text"
                  >
                    View transaction <ExternalIcon />
                  </KitButtonLink>
                ) : null}
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
