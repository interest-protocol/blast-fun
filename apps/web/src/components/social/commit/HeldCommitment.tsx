"use client";

import { groupedExact } from "@blast/core/web/exact-amount.ts";
import { toAtoms } from "@blast/core/modules/social/commit/quote.ts";

import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { FactRows } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { saleQuoteCoin } from "./commit-payment.ts";
import { heldRows } from "./presale-rows.tsx";
import styles from "./commit.module.css";

/** The trader's own commitment, in its own box: how much, what it gets, when it unlocks and how it comes back. */
export function HeldCommitment(held: Parameters<typeof heldRows>[0]) {
  const { sale, committed } = held;
  const quote = saleQuoteCoin(sale);
  const amount = groupedExact({ n: toAtoms(committed, quote.decimals), scale: quote.decimals }, quote.decimals);
  return (
    <section aria-label="Your commitment" className={styles.held} data-held-commitment="">
      <FactRows rows={[
        { label: "You committed", total: true, value: <CoinAmount amount={amount} coinType={quote.coinType} iconUrl={quote.iconUrl} own symbol={quote.symbol} /> },
        ...heldRows(held),
      ]} />
    </section>
  );
}
