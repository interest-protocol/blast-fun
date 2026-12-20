"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { venueName } from "@blast/core/lib/format.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { amtExact, exactAtoms, exactDecimal, exactText, fixedExact, groupDigits, numShortExact } from "@blast/core/web/exact-amount.ts";
import { IntentLink } from "../../NavigationLink.tsx";
import { TransactionLink } from "../../TransactionLink.tsx";
import { useDevicePrefs } from "../../device-prefs.ts";
import styles from "./WalletFills.module.css";

type Fill = WalletTrades["trades"][number];
const localTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function quantity(atoms: string | null, decimals: number | null, full = false) {
  const value = exactAtoms(atoms, decimals);
  if (!value) return full && atoms !== null ? groupDigits(atoms) + " atoms" : "—";
  if (full) return groupDigits(exactText(value));
  return value.n >= 1000n * 10n ** BigInt(value.scale) ? numShortExact(value) : amtExact(value, "floor");
}

function dollars(raw: string | null) {
  const value = exactDecimal(raw);
  if (!value) return "—";
  if (value.n >= 1000n * 10n ** BigInt(value.scale)) return "$" + numShortExact(value);
  const text = fixedExact(value, 2);
  return value.n > 0n && text === "0.00" ? "<$0.01" : "$" + text;
}

function FillRow({ fill }: Readonly<{ fill: Fill }>) {
  const { explorer } = useDevicePrefs();
  const url = explorerTransactionUrl(explorer, fill.digest);
  const date = new Date(Number(fill.timestamp_ms));
  const iso = Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
  const exact = iso ? iso.replace("T", " ").replace("Z", " UTC") : "Time unavailable";
  const buy = fill.kind === "trade_buy";
  const quote = fill.quote_symbol ?? fill.quote_type.split("::").at(-1);
  const traded = quantity(fill.coin_atoms, fill.decimals);
  const paid = quantity(fill.quote_atoms, fill.quote_decimals);
  return <li className={styles.row}>
    <details>
      <summary className={styles.summary}>
        <strong className={styles.side} data-side={buy ? "buy" : "sell"}>{buy ? "Buy" : "Sell"}{fill.settlement === "gross" && <small>Gross</small>}</strong>
        <span className={styles.coin}>
          <b>{fill.symbol}</b>
          <time title={exact} dateTime={iso}>{iso ? localTime.format(date) : "—"}</time>
        </span>
        <span className={styles.value}>
          <b>{paid} {quote}</b>
          <span>{dollars(fill.usd_value)}</span>
        </span>
      </summary>
      <div className={styles.detail}>
        <time dateTime={iso}>{exact}</time>
        <span>{fill.settlement === "wallet" ? "Wallet amount" : "Gross trade amount"} · {fill.venue ? venueName(fill.venue) : "Venue unknown"}</span>
        <div>{buy ? "Bought" : "Sold"} <b>{quantity(fill.coin_atoms, fill.decimals, true)} {fill.symbol}</b></div>
        <div>{buy ? "Paid" : "Received"} <b>{quantity(fill.quote_atoms, fill.quote_decimals, true)} {quote}</b></div>
        {fill.usd_value === null && <span>USD price unavailable at trade time.</span>}
        <IntentLink href={coinPagePath(fill.coin_type)}>View {fill.symbol}</IntentLink>
      </div>
    </details>
    {url && <TransactionLink href={url} label={`View ${traded} ${fill.symbol} transaction at ${exact}`} />}
  </li>;
}

/** Each row is an indexed fill. A shared transaction digest can include multiple fills. */
export function WalletFills({ trades }: Readonly<Pick<WalletTrades, "trades">>) {
  return <div className={styles.wrap}>
    <div className={styles.head}><span>Trade · Local time</span><span>Quote · USD</span></div>
    <ul className={styles.list}>{trades.map((fill) => <FillRow key={fill.id} fill={fill} />)}</ul>
  </div>;
}
