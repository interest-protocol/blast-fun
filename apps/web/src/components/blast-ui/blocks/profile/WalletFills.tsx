"use client";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { useState, type ReactNode } from "react";
import { CoinVerifiedMark } from "../../CoinVerifiedMark.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { Virtuoso, type Components } from "react-virtuoso";
import { KitMenu, KitMenuItem, KitMenuPopup, KitMenuTrigger } from "../../kit/KitPopover.tsx";
import { CheckIcon, FilterIcon } from "../../Icons.tsx";
import { receiptCoins } from "./receipt-coins.ts";
import { receiptDay, type receiptTimeline } from "./wallet-research.ts";
import type { RoutedReceipt } from "@blast/core/web/contracts/routed-trades.ts";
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

type Disclosure = { open: boolean; change: (open: boolean) => void };

function FillRow({ fill, address, iconUrl = null, disclosure }: Readonly<{ disclosure?: Disclosure; fill: Fill; address?: string; iconUrl?: string | null }>) {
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
    <details open={disclosure?.open} onToggle={event => disclosure?.change(event.currentTarget.open)}>
      <summary className={styles.summary}>
        <CoinMark showInitial size={32} coin={{ key: fill.coin_type, symbol: fill.symbol, iconUrl }} />
        <span className={styles.coin}>
          <b><span className={styles.side} data-side={buy ? "buy" : "sell"}>{buy ? "Buy" : "Sell"}</span> {fill.symbol}</b>
          <time title={exact} dateTime={iso}>{iso ? receiptDay(date.valueOf()) + " " + iso.slice(11, 16) : "—"}</time>
        </span>
        <span className={styles.value}>
          <b {...{ elementtiming: "wallet-trade" }}>{paid} {quote}</b>
          <span>{fill.settlement === "gross" && "Gross · "}{dollars(fill.usd_value)}</span>
        </span>
      </summary>
      <div className={styles.detail}>
        <time dateTime={iso}>{exact}</time>
        <span>{fill.settlement === "wallet" ? "Wallet amount" : "Gross trade amount"} · {fill.venue ? venueName(fill.venue) : "Venue unknown"}</span>
        <div>{buy ? "Bought" : "Sold"} <b>{quantity(fill.coin_atoms, fill.decimals, true)} {fill.symbol}</b></div>
        <div>{buy ? "Paid" : "Received"} <b>{quantity(fill.quote_atoms, fill.quote_decimals, true)} {quote}</b></div>
        {fill.usd_value === null ? <span>USD price unavailable at trade time.</span> : <span>Execution value · ${fill.usd_value}</span>}
        {address && <CopyAddress value={address} label="Trader" copyLabel="Copy trader address" inline />}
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

type Asset = RoutedReceipt["input"];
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
function Destination({ trade }: Readonly<{ trade: RoutedReceipt }>) {
  const { payer, recipient } = trade;
  if (recipient === null) return <span>Recipient unknown. The router reported output, but no matching credit was found.</span>;
  return <>
    {"evidence" in trade && trade.evidence === "extra_credit" && <>
      <div>Wallet debit before gas · {units({ ...trade.input, atoms: trade.paid_atoms }, true)}</div>
      <div>Separate credit · {units(trade.extra_credit, true)}{!coreCoin(trade.extra_credit.coin_type) && <> · {assetName(trade.extra_credit)}</>}</div>
      <CopyAddress value={trade.extra_recipient} label="Credit to" copyLabel="Copy credit recipient" inline />
    </>}
    {recipient === payer ? <span>This wallet received the output.</span> : <>
      {recipient === zero ? <span>Destination · 0x0</span> : <>
        <CopyAddress value={recipient} label="Destination" copyLabel="Copy destination address" inline />
        <IntentLink href={walletPagePath(recipient)}>View recipient</IntentLink>
      </>}
      <span>The payer received none of the output.</span>
    </>}
  </>;
}

function destinationLabel(trade: RoutedReceipt) {
  const { payer, recipient } = trade;
  if (recipient === null) return "Recipient unknown";
  if (recipient === payer) return "To this wallet";
  return recipient === zero ? "To 0x0" : "To " + recipient.slice(0, 6) + "…" + recipient.slice(-4);
}

function routedSide({ recipient, input, output }: RoutedReceipt) {
  if (recipient === null) return "Route";
  if (input.coin_type === SUI_POOL_QUOTE.coinType) return "Buy";
  return output.coin_type === SUI_POOL_QUOTE.coinType ? "Sell" : "Swap";
}

function RoutedRow({ trade, embedded = false, disclosure }: Readonly<{ disclosure?: Disclosure; trade: RoutedReceipt; embedded?: boolean }>) {
  const { explorer } = useDevicePrefs();
  const url = explorerTransactionUrl(explorer, trade.digest);
  const { payer, recipient, input, output, timestamp } = trade;
  const direct = payer === recipient;
  const exact = timestamp.replace("T", " ").replace("Z", " UTC");
  const gas = trade.net_gas_mist;
  const rebate = gas.startsWith("-");
  const side = routedSide(trade);
  const asset = side === "Sell" ? input : output;
  const name = symbol(asset);
  const detail = <details open={disclosure?.open} onToggle={event => disclosure?.change(event.currentTarget.open)}>
      <summary className={styles.summary}>
        <CoinMark showInitial size={32} coin={{ key: asset.coin_type, symbol: name, iconUrl: null }} />
        <span className={styles.coin}>
          <b><span className={styles.side} data-side={side.toLowerCase()}>{side}</span> {name}</b>
          <time title={exact} dateTime={timestamp}>{receiptDay(Date.parse(timestamp)) + " " + timestamp.slice(11, 16)}</time>
        </span>
        <span className={styles.value}>
          <b {...{ elementtiming: "wallet-trade" }}>{units(input)}</b>
          <span>{destinationLabel(trade)}{"evidence" in trade && trade.evidence === "extra_credit" && " · Extra credit"}</span>
        </span>
      </summary>
      <div className={styles.detail}>
        <time dateTime={timestamp}>{exact}</time>
        <div>{"evidence" in trade ? "Router input" : "Paid"} <b>{units(input, true)}</b></div>
        <div>{recipient === null ? "Router output" : direct ? "Received" : "Delivered"} <b>{units(output, true)}</b></div>
        <div>{rebate ? "Net rebate" : "Net gas"} <b>{quantity(rebate ? gas.slice(1) : gas, 9, true)} SUI</b></div>
        <span>Trading fee unavailable</span>
        <CopyAddress value={payer} label="Payer" copyLabel="Copy payer address" inline />
        <Destination trade={trade} />
        <div className={styles.pair}>{assetName(input)} → {assetName(output)}</div>
      </div>
    </details>;
  if (embedded) return detail;
  return <li className={styles.row}>
    {detail}
    {url && <TransactionLink href={url} label={`View ${side} receipt at ${exact}`} />}
  </li>;
}

export function RoutedFills({ trades }: Readonly<{ trades: readonly RoutedReceipt[] }>) {
  return <div className={styles.wrap}>
    <div className={styles.head}><span>Trade · UTC</span><span>Paid · Destination</span></div>
    <ul className={styles.list}>{trades.map((trade) => <RoutedRow key={trade.digest} trade={trade} />)}</ul>
  </div>;
}

type Groups = ReturnType<typeof receiptTimeline>;
const PREVIEW_ROWS = 12;
const rows: Components<Groups[number], number, HTMLUListElement> = {
  List: function List({ children, style, ref }) {
    const hydrated = useHydrated();
    return <ul className={styles.list} style={hydrated ? style : undefined} ref={ref}>{children}</ul>;
  },
  Item: function Item({ children, style, context, "data-index": index, "data-item-index": itemIndex, "data-known-size": size }) {
    const hydrated = useHydrated();
    return <li style={hydrated ? style : undefined} aria-posinset={index + 1} aria-setsize={context}
      data-index={index} data-item-index={itemIndex} data-known-size={size}>{children}</li>;
  },
};

type ListProps = Readonly<{ address: string; groups: Groups; icons?: ReadonlyMap<string, string | null> }>;

function ReceiptRows({ address, groups, icons }: ListProps) {
  const hydrated = useHydrated();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  if (!groups.length) return null;
  function disclosure(key: string) {
    return { open: expanded.has(key), change: (open: boolean) => setExpanded(current => {
      if (current.has(key) === open) return current;
      const next = new Set(current);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    }) };
  }
  function receipt(_: number, group: Groups[number]) {
    return <>
        <ul className={styles.list}>
          {group.fills.map(fill => <FillRow key={fill.id} disclosure={disclosure("fill:" + fill.id)} address={address} fill={fill} iconUrl={icons?.get(fill.coin_type)} />)}
          {group.route && !group.fills.length && <RoutedRow disclosure={disclosure("route:" + group.digest)} trade={group.route} />}
        </ul>
        {group.route && group.fills.length > 0 && <div className={styles.proof}>
          Same receipt · Route details
          <RoutedRow disclosure={disclosure("route:" + group.digest)} trade={group.route} embedded />
        </div>}
    </>;
  }
  if (!hydrated || typeof ResizeObserver === "undefined") {
    const visible = hydrated ? groups : groups.slice(0, PREVIEW_ROWS);
    return <ul className={styles.list}>{visible.map((group, i) =>
      <li key={group.digest}>{receipt(i, group)}</li>)}</ul>;
  }
  return <Virtuoso data={groups} useWindowScroll components={rows} context={groups.length}
    initialItemCount={Math.min(groups.length, PREVIEW_ROWS)} increaseViewportBy={480}
    computeItemKey={(_, group) => group.digest} itemContent={receipt} />;
}

function ReceiptHeading({ count, more, coverage }: Readonly<{ count: number; more?: boolean; coverage?: ReactNode }>) {
  if (!count) return coverage;
  const unit = count === 1 && !more ? "receipt" : "receipts";
  return <div className={styles.head}>
    <div className={styles.count}><h2 {...{ elementtiming: "wallet-receipts" }}>{count.toLocaleString("en-US")}{more ? "+" : ""} {unit} · UTC</h2>{coverage}</div>
    <span>Amount</span>
  </div>;
}

function CoinFilter({ coins, value, change, icons }: Readonly<{
  coins: ReturnType<typeof receiptCoins>; value: string; change: (type: string) => void; icons: ListProps["icons"];
}>) {
  const selected = coins.get(value);
  function mark(coin: NonNullable<typeof selected>) {
    return <CoinMark size={22} showInitial coin={{ key: coin.type, symbol: coin.symbol, iconUrl: icons?.get(coin.type) ?? null }} />;
  }
  function verified(type: string) {
    const coin = coreCoin(type);
    if (coin && "verifiedTeam" in coin && coin.verifiedTeam) return <CoinVerifiedMark size="sm" tip={false} />;
    if (coin && "verifiedCommunity" in coin && coin.verifiedCommunity) return <CoinVerifiedMark size="sm" community tip={false} />;
    return null;
  }
  return <KitMenu>
    <KitMenuTrigger className={styles.pick} aria-label={`Filter loaded receipts by coin · ${selected?.label ?? "All coins"}`}>
      {selected ? mark(selected) : <FilterIcon />}
      <span>{selected?.label ?? "All coins"}</span>
    </KitMenuTrigger>
    <KitMenuPopup className={styles.menu} aria-label="Coins">
      <KitMenuItem icon={<FilterIcon />} end={!selected && <CheckIcon />} onClick={() => change("")}>All coins</KitMenuItem>
      {Array.from(coins.values(), coin => <KitMenuItem className={styles.item} key={coin.type}
        icon={mark(coin)} end={<>{coin.receipts.length}{coin === selected && <CheckIcon />}</>} onClick={() => change(coin.type)}>
        <span title={coin.type}>{coin.label}</span>{verified(coin.type)}
      </KitMenuItem>)}
    </KitMenuPopup>
  </KitMenu>;
}

export function ReceiptList({ address, groups: all, icons, source, coverage, children, scope, more }: ListProps & Readonly<{
  source?: ReactNode; coverage?: ReactNode; children?: ReactNode; scope?: string; more?: boolean;
}>) {
  const [previous, setPrevious] = useState(scope);
  const [type, select] = useState("");
  const coins = receiptCoins(all);
  const selected = coins.size > 1 ? coins.get(type) : undefined;
  const groups = selected?.receipts ?? all;
  if (scope !== previous || (type && !selected)) {
    setPrevious(scope);
    select("");
  }
  const filter = coins.size > 1 && <CoinFilter coins={coins} value={selected?.type ?? ""} icons={icons} change={select} />;
  return <div className={styles.wrap}>
    {(source || filter) && <div className={styles.filters}>
      {source}
      {filter}
    </div>}
    <div className={styles.controls}>{children}</div>
    <ReceiptHeading count={groups.length} more={more} coverage={coverage} />
    <ReceiptRows key={[scope, type].join(".")} groups={groups} address={address} icons={icons} />
  </div>;
}
