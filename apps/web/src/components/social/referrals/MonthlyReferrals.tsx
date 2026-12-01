"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import type { ReferralReceipt } from "@blast/core/modules/social/referrals/contracts.ts";
import { exactAtoms, groupedExact } from "@blast/core/web/exact-amount.ts";
import { ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import styles from "./MonthlyReferrals.module.css";

const monthFormatter = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });
const fullMonthFormatter = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export function MonthlyReferrals({ months }: Readonly<{ months: readonly ReferralReceipt[] }>) {
  const { explorer } = useDevicePrefs();
  if (!months.length) return <EmptyState framed title="No referral payments yet" />;

  return (
    <ul className={`card ${styles.months}`} role="list" aria-label="Monthly referral payments">
      {months.map(({ month, payment }) => {
        const assets = payment.assets ?? [{ amount_atoms: payment.amount_atoms, decimals: 9, symbol: "SUI" }];
        const values = assets.flatMap(({ amount_atoms, decimals, symbol }) => {
          const amount = exactAtoms(amount_atoms, decimals);
          return amount ? [`${groupedExact(amount, amount.scale)} ${symbol}`] : [];
        });
        if (!values.length) return null;
        const date = new Date(`${month}-01T00:00:00Z`);
        const label = fullMonthFormatter.format(date);
        const value = values.join(" · ");
        const href = explorerTransactionUrl(explorer, payment.digest);
        return (
          <li key={month} className={styles.month}>
            <time dateTime={month} title={label}>{monthFormatter.format(date)}</time>
            {href ? (
              <ButtonLink
                aria-label={`${label}: ${value} paid. View transaction`}
                href={href}
                rel="noopener noreferrer"
                size="lg"
                target="_blank"
                variant="ghost"
              >
                {value}
              </ButtonLink>
            ) : <span>{value}</span>}
          </li>
        );
      })}
    </ul>
  );
}
