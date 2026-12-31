"use client";

import { useContext, useState } from "react";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { FactRows } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { useOwnAmounts } from "#web/components/social/app-home/use-own-wallets.ts";
import { wholeAmount, wholeFee, type TradeAmount } from "./trade-amount.ts";
import { TradeColumns, WORTH_NAMES } from "./trade-columns.ts";
import { didShown, namedByTrade } from "./trade-did.ts";
import { useStillTheirs } from "./trader-names.ts";
import { useTransactionUrl, type TradeRowFacts } from "./TradeRow.tsx";
import { useInspection } from "./trade-view.ts";
import { momentText } from "./trade-filter-words.ts";
import styles from "./TradeDetails.module.css";

/** Every digit, one press to copy. */
function Whole({ label, value }: Readonly<{ label: string; value: string }>) {
  return value ? <CopyValue label={label} value={value}>{value}</CopyValue> : NO_VALUE;
}

/** One trade in full, over the list it was opened from: exact amounts to copy, its link and its transaction. */
export function TradeDetails({ trade, close }: Readonly<{ trade: TradeRowFacts | null; close: () => void }>) {
  // The window still says which trade it was while it closes.
  const [last, setLast] = useState(trade);
  if (trade && trade !== last) setLast(trade);
  const shown = trade ?? last;
  return shown && <KitWindow open={trade !== null} onOpenChange={open => { if (!open) close(); }}>
    <KitWindowPopup title={shown.side === "sell" ? "Sell" : "Buy"} sub={momentText(shown.timestampMs)}><Facts trade={shown} /></KitWindowPopup>
  </KitWindow>;
}

const tradeLink = (page: string, position: string) => window.location.origin + page + "?activity=" + encodeURIComponent(position);
const feesOf = (coins: TradeAmount, paid: TradeAmount | null) => [wholeFee(coins), paid && wholeFee(paid)].filter(Boolean).join(" and ");

function Facts({ trade: { side, value, usd, at, coins, paid, did, profile, wallet, digest, explorer, gross, position, timestampMs } }: Readonly<{ trade: TradeRowFacts }>) {
  const { hides, owns } = useOwnAmounts(), hidden = hides(wallet);
  const { worth } = useContext(TradeColumns), sold = side === "sell";
  const page = useInspection()?.page, transaction = useTransactionUrl(digest, explorer);
  // The row it was opened from may have lost its name since, or its owner stopped showing what they hold.
  const maker = useStillTheirs({ wallet, timestampMs }, profile);
  const shown = didShown(did, { hidden, named: maker === undefined || namedByTrade(maker, owns(wallet)) });
  const amount = (label: string, amount: TradeAmount) => hidden ? HIDDEN_AMOUNT : <Whole label={label} value={wholeAmount(amount)} />;
  const known = [
    { label: "What they did", value: [shown.word, shown.note].filter(Boolean).join(" ") },
    { label: "Trade fee", value: hidden ? "" : feesOf(coins, paid) },
    { label: "Amounts", value: gross ? "Before wallet fees" : "" },
  ];
  return <div className={styles.details}>
    <FactRows aria-label="Trade details" rows={[
      { label: sold ? "Sold" : "Bought", value: amount("amount", coins) },
      ...(paid ? [{ label: sold ? "Received" : "Paid", value: amount(sold ? "amount received" : "amount paid", paid) }] : []),
      ...(usd ? [{ label: "Value", value: hidden ? HIDDEN_AMOUNT : value }] : []),
      { label: WORTH_NAMES[worth].label, value: at },
      ...known.filter(({ value }) => value),
    ]} />
    <div className={styles.links}>
      {page && <CopyValue label="link to this trade" value={tradeLink(page, position)}>Copy link</CopyValue>}
      {transaction && <KitButtonLink href={transaction} rel="noopener noreferrer" size="md" target="_blank">View transaction<ExternalIcon /></KitButtonLink>}
    </div>
  </div>;
}
