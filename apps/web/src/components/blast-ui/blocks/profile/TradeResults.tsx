"use client";

import { useId, useState, type ReactNode } from "react";
import { saleTrace, type SalePoint } from "./sale-trace.ts";
import { DisclosureSummary } from "../../kit/DisclosureButton.tsx";
import list from "./HistoryRow.module.css";
import type { SmartMoneyFill, SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { venueName } from "@blast/core/lib/format.ts";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { useDevicePrefs } from "../../device-prefs.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { activityTime } from "./activity-time.ts";
import { pnlFigure, canCreatePnlCard } from "./pnl-model.ts";
import { pnlCardDescription, pnlCardSvg, type PnlCard } from "./pnl-card.ts";
import { PnlCardButton } from "./PnlCardButton.tsx";
import styles from "./TradeResults.module.css";

function usd(value: string | null) {
  const amount = exactDecimal(value);
  if (!amount) return null;
  const dollars = fixedExact(amount, 2);
  return dollars === "0.00" && amount.n > 0n ? "<$0.01" : "$" + groupDigits(dollars);
}

function percent(value: string | null) {
  if (value === null) return null;
  const amount = exactDecimal(value.replace(/^-/, ""));
  if (!amount) return null;
  const sign = amount.n === 0n ? "" : value.startsWith("-") ? "−" : "+";
  const result = fixedExact(amount, 2);
  return sign + (amount.n && result === "0.00" ? "<0.01" : result) + "%";
}

export function SaleGraph({ symbol, points, action, request }: Readonly<{
  symbol: string;
  points?: readonly SalePoint[] | null;
  action?: string;
  request?: () => void;
}>) {
  const id = useId();
  const [play, setPlay] = useState(0);
  const trace = points ? saleTrace(points) : null;
  const empty = points === null;
  const prompt = empty ? "No price history" : action;
  const caption = trace ? play % 2 ? trace.direction + " · 1h" : "↻ 1h before sale" : prompt;
  const description = trace
    ? "Replay " + symbol + " · " + caption + " · " + trace.direction + " between first and last close before sale"
    : prompt + " · " + symbol;
  return <div className={styles.replay}>
    {trace && <svg viewBox="0 0 160 110" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".32" /><stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </linearGradient></defs>
      <g key={play} className={styles.trace}>
        <path d={trace.line + "V109H" + trace.first.x + "Z"} fill={"url(#" + id + ")"} />
        <path d={trace.line} fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={trace.last.x} cy={trace.last.y} r="4" fill="currentColor" />
      </g>
    </svg>}
    <KitButton variant="text" size="lg" aria-live="polite" aria-label={description}
      aria-disabled={!trace && (empty || !request)} onClick={trace ? () => setPlay(n => n + 1) : request}>
      {caption}
    </KitButton>
  </div>;
}

export function SaleRow({ sale, nowMs, chart, card }: Readonly<{ card?: ReactNode; sale: SmartMoneyFill; nowMs: number; chart?: ReactNode }>) {
  const [chartRequested, setChartRequested] = useState(false);
  const { explorer } = useDevicePrefs();
  const url = explorerTransactionUrl(explorer, sale.digest);
  const at = new Date(sale.timestampMs);
  const gain = pnlFigure(sale.profitUsd);
  const magnitude = usd(sale.profitUsd?.replace(/^-/, "") ?? null);
  const sign = gain.tone === "up" ? "+" : gain.tone === "down" ? "−" : "";
  const cost = usd(sale.costUsd);
  const proceeds = usd(sale.usd);
  const exact = at.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const headline = magnitude && magnitude.length > 8 ? pnlFigure(sale.profitUsd, false, true).text : sign + magnitude;
  return <details className={styles.ticket} onToggle={event => { if (event.currentTarget.open) setChartRequested(true); }}>
    <DisclosureSummary className={list.row}>
      <CoinMark showInitial size={32} coin={{ key: sale.coin, symbol: sale.symbol, iconUrl: sale.icon }} />
      <span className={list.name}>
        <b>{sale.symbol}</b>
        <time dateTime={at.toISOString()} title={exact}>Sold · {activityTime(at, nowMs)}</time>
      </span>
      <span className={styles.amount} data-tone={gain.tone ?? undefined}>
        <b><span className="sr">Realized </span>{magnitude ? headline : "—"}</b>
        <small>{percent(sale.returnPct)}</small>
      </span>
    </DisclosureSummary>
    <div className={styles.receipt}>
      <span>{venueName(sale.venue)} · {exact}</span>
      <span>Cost <b>{cost ?? "—"}</b></span>
      <span>Proceeds <b>{proceeds ?? "—"}</b></span>
      {magnitude && magnitude.length > 8 ? <span className={styles.realized}>Realized <b>{sign}{magnitude}</b></span> : null}
      <IntentLink href={coinPagePath(sale.coin)}>View coin</IntentLink>
      {url ? <a href={url} target="_blank" rel="noopener noreferrer">Transaction ↗</a> : null}
      {card}
      {chartRequested && <div className={styles.chart}>{chart}</div>}
    </div>
  </details>;
}

export function TradeStats({ scores }: Readonly<{ scores: readonly SmartMoneyScore[] }>) {
  if (!scores.length) return null;
  const total = (key: "buys" | "sells" | "wins" | "losses") => scores.reduce((sum, score) => sum + score[key], 0);
  const buys = total("buys"), sells = total("sells"), wins = total("wins"), losses = total("losses");
  if (!(buys || sells)) return null;
  return <div className={styles.stats}>
    <span>{buys} {buys === 1 ? "buy" : "buys"}</span><span>{sells} {sells === 1 ? "sell" : "sells"}</span>
    <span data-tone="up">{wins} {wins === 1 ? "win" : "wins"}</span><span data-tone="down">{losses} {losses === 1 ? "loss" : "losses"}</span>
  </div>;
}

/** Full lifetime figures from the PnL reader, never a sum of paginated sales. Each coin's card follows its own figures. */
export function CoinResults({ pnl, callsign, own }: Readonly<{ pnl: SocialPnl; callsign: string; own: boolean }>) {
  if (pnl.wallet_sync.status !== "ready") return null;
  const assets = pnl.assets.filter(asset => asset.basis_usd !== null && canCreatePnlCard(asset)).slice(0, 2);
  if (!assets.length) return null;
  return <section className={styles.results} aria-label="Results by coin">
    <div className={styles.cards}>{assets.map(asset => {
      const card: PnlCard = { callsign, figures: asset, asset, period: "Since launch" };
      return <details key={asset.coin_type}>
        <summary>
          {/* The supplied card is an inline SVG data URL. It has no remote asset to optimize. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img decoding="async" width={1200} height={675} alt={pnlCardDescription(card)} src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(pnlCardSvg(card))} />
        </summary>
        <div className={styles.detail}>
          <span>Realized <b>{pnlFigure(asset.realized_usd).text}</b></span>
          <span>Unrealized <b>{pnlFigure(asset.unrealized_usd).text}</b></span>
          {own && <PnlCardButton coin label={"Coin card for " + asset.symbol} snapshot={() => card} />}
        </div>
      </details>;
    })}</div>
  </section>;
}
