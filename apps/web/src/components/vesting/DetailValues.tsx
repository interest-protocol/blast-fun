"use client";

import { createContext, use } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import {
  compactAmount,
  exactAmount,
  readableDate,
} from "./detail-format";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { MAX_DATE_MS } from "#web/lib/vesting/schedule-display.ts";
import styles from "./VestingDetail.module.css";

/** The reader hides their amounts and this schedule is theirs: the page shows none. What they sign still does. */
export const AmountsMasked = createContext(false);

export function TokenAmount({
  value,
  decimals,
  symbol,
  label,
  compact = true,
}: Readonly<{
  value: bigint | string;
  decimals: number | null;
  symbol: string;
  label: string;
  compact?: boolean | "gain";
}>) {
  if (use(AmountsMasked)) return <span className={styles.token}><span>{HIDDEN_AMOUNT}</span><span className={styles.symbol}>{symbol}</span></span>;
  const exact = exactAmount(value, decimals);
  const short =
    compact === "gain" ? "+" + compactVestingAmount(value, decimals)
    : compact ? compactAmount(value, decimals) : exact;
  const text = (
    <span className={styles.token}>
      <span className={compact ? styles.numeric : styles.exactNumber}>
        {short}
      </span>
      <span className={styles.symbol}>{symbol}</span>
    </span>
  );
  return short === exact ? (
    text
  ) : (
    <CopyValue value={`${exact} ${symbol}`} label={label}>
      {text}
    </CopyValue>
  );
}

export function ExactDate({ value, clock = false }: Readonly<{ value: bigint | string; clock?: boolean }>) {
  const ms = BigInt(value);
  return ms > MAX_DATE_MS
    ? <span className={styles.date}>{readableDate(value)}</span>
    : <DateStamp at={ms} clock={clock} className={styles.date} label="vesting time" />;
}

export function Identifier({
  value,
  label,
  href,
  explorer = "the explorer",
  isWallet = false,
  compact = false,
}: Readonly<{
  value: string;
  label: string;
  href?: string;
  /** The name of the explorer `href` opens (the viewer's choice in Settings). */
  explorer?: string;
  isWallet?: boolean;
  compact?: boolean;
}>) {
  const short = compact ? (isWallet ? "You" : value.slice(0, 4) + "…" + value.slice(-3)) : value.includes("::")
    ? `${value.slice(0, 4)}…::${value.split("::").slice(-2).join("::")}`
    : `${value.slice(0, 8)}…${value.slice(-6)}`;
  return (
    <span className={styles.identifier} data-coin-type={value.includes("::") || undefined}>
      <CopyValue value={value} label={label}><span className={styles.shortIdentifier}>{short}</span></CopyValue>
      {isWallet && !compact ? <small>Your wallet</small> : null}
      {href ? (
        <IconButtonLink
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          size="lg"
          aria-label={`View ${label} on ${explorer} (opens in new tab)`}
          title={`View ${label} on ${explorer}`}
        >
          <ExternalIcon />
        </IconButtonLink>
      ) : null}
    </span>
  );
}
