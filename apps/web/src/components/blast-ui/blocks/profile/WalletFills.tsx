"use client";

import type { RoutedTrade } from "@blast/core/web/contracts/routed-trades.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { coreCoin, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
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

function FillRow({ fill, address }: Readonly<{ fill: Fill; address?: string }>) {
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
          <time title={exact} dateTime={iso}>{iso ? iso.slice(5, 16).replace("T", " ") : "—"}</time>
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
        {fill.usd_value === null ? <span>USD price unavailable at trade time.</span> : <span>Execution value · ${fill.usd_value}</span>}
        {address && <span>Trader · {address}</span>}
        <span>Payer and recipient unverified · Fees unavailable</span>
        <IntentLink href={coinPagePath(fill.coin_type)}>View {fill.symbol}</IntentLink>
      </div>
    </details>
    {url && <TransactionLink href={url} label={`View ${traded} ${fill.symbol} transaction at ${exact}`} />}
  </li>;
}

/** Each row is an indexed fill. A shared transaction digest can include multiple fills. */
export function WalletFills({ trades }: Readonly<Pick<WalletTrades, "trades">>) {
  return <div className={styles.wrap}>
    <div className={styles.head}><span>Trade · UTC</span><span>Quote · USD</span></div>
    <ul className={styles.list}>{trades.map((fill) => <FillRow key={fill.id} fill={fill} />)}</ul>
  </div>;
}

type Asset = RoutedTrade["input"];
function symbol(asset: Asset) {
  return coreCoin(asset.coin_type)?.symbol ?? "Unlisted · " + asset.coin_type.slice(0, 6) + "…";
}

function units(asset: Asset, full = false) {
  const coin = coreCoin(asset.coin_type);
  if (!coin) return full ? groupDigits(asset.atoms) + " atoms" : "Raw units";
  return quantity(asset.atoms, coin.decimals, full) + " " + coin.symbol;
}

function assetName(asset: Asset) {
  const coin = coreCoin(asset.coin_type);
  return coin ? <IntentLink href={coinPagePath(asset.coin_type)}>{coin.symbol}</IntentLink> : <span>{asset.coin_type}</span>;
}

const zero = "0x" + "0".repeat(64);
function RoutedRow({ trade, embedded = false }: Readonly<{ trade: RoutedTrade; embedded?: boolean }>) {
  const { explorer } = useDevicePrefs();
  const url = explorerTransactionUrl(explorer, trade.digest);
  const { payer, recipient, input, output, timestamp } = trade;
  const direct = payer === recipient;
  const to = recipient === zero ? "0x0" : recipient.slice(0, 6) + "…" + recipient.slice(-4);
  const exact = timestamp.replace("T", " ").replace("Z", " UTC");
  const gas = trade.net_gas_mist;
  const rebate = gas.startsWith("-");
  const side = input.coin_type === SUI_POOL_QUOTE.coinType ? "Buy" : output.coin_type === SUI_POOL_QUOTE.coinType ? "Sell" : "Swap";
  const detail = <details>
      <summary className={styles.routed}>
        <span className={styles.coin}>
          <b>{side} {symbol(side === "Sell" ? input : output)}</b>
          <time title={exact} dateTime={timestamp}>{timestamp.slice(5, 16).replace("T", " ")}</time>
        </span>
        <span className={styles.value}>
          <b>{units(input)}</b>
          <span>{direct ? "To this wallet" : "To " + to}</span>
        </span>
      </summary>
      <div className={styles.detail}>
        <time dateTime={timestamp}>{exact}</time>
        <div>Paid <b>{units(input, true)}</b></div>
        <div>{direct ? "Received" : "Delivered"} <b>{units(output, true)}</b></div>
        <div>{rebate ? "Net rebate" : "Net gas"} <b>{quantity(rebate ? gas.slice(1) : gas, 9, true)} SUI</b></div>
        <span>Trading fee unavailable</span>
        <span>Payer · {payer}</span>
        {direct ? <span>This wallet received the output.</span> : <>
          {recipient === zero ? <span>Destination · 0x0</span> : <IntentLink href={walletPagePath(recipient)}>Destination · {recipient}</IntentLink>}
          <span>The payer received none of the output.</span>
        </>}
        <div className={styles.pair}>{assetName(input)} → {assetName(output)}</div>
        <span>Checkpoint {groupDigits(String(trade.checkpoint))}</span>
      </div>
    </details>;
  if (embedded) return detail;
  return <li className={styles.row}>
    {detail}
    {url && <TransactionLink href={url} label={`View ${side} receipt at ${exact}`} />}
  </li>;
}

export function RoutedFills({ trades }: Readonly<{ trades: readonly RoutedTrade[] }>) {
  return <div className={styles.wrap}>
    <div className={styles.head}><span>Trade · UTC</span><span>Paid · Destination</span></div>
    <ul className={styles.list}>{trades.map((trade) => <RoutedRow key={trade.digest} trade={trade} />)}</ul>
  </div>;
}

/** One receipt can prove several fills. Keep its route as evidence, never as an extra fill. */
export function receiptTimeline(fills: readonly Fill[], routes: readonly RoutedTrade[]) {
  const groups = new Map<string, { digest: string; time: number; fills: Fill[]; route?: RoutedTrade }>();
  const seen = new Set<string>();
  for (const fill of fills) {
    if (seen.has(fill.id)) continue;
    seen.add(fill.id);
    const group = groups.get(fill.digest) ?? { digest: fill.digest, time: Number(fill.timestamp_ms), fills: [] as Fill[] };
    group.fills.push(fill);
    groups.set(fill.digest, group);
  }
  for (const route of routes) {
    const group = groups.get(route.digest);
    if (!group) groups.set(route.digest, { digest: route.digest, time: Date.parse(route.timestamp), fills: [], route });
    else group.route = route;
  }
  return [...groups.values()].sort((a, b) => b.time - a.time);
}

export function ReceiptList({ address, groups }: Readonly<{ address: string; groups: ReturnType<typeof receiptTimeline> }>) {
  return <div className={styles.wrap}>
    <div className={styles.head}><span>Trade · UTC</span><span>Amount · Receipt</span></div>
    <ul className={styles.list}>{groups.map(group =>
      <li key={group.digest} className={styles.receipt}>
        <ul className={styles.list}>
          {group.fills.map(fill => <FillRow key={fill.id} address={address} fill={fill} />)}
          {group.route && !group.fills.length && <RoutedRow trade={group.route} />}
        </ul>
        {group.route && group.fills.length > 0 && <div className={styles.proof}>
          Same receipt · Route details
          <RoutedRow trade={group.route} embedded />
        </div>}
      </li>)}</ul>
  </div>;
}
