import type { SmartMoneyFill, SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { venueName } from "@blast/core/lib/format.ts";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { useDevicePrefs } from "../../device-prefs.ts";
import { Tile } from "../../kit/Tile.tsx";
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

export function SaleRow({ sale, nowMs }: Readonly<{ sale: SmartMoneyFill; nowMs: number }>) {
  const { explorer } = useDevicePrefs();
  const url = explorerTransactionUrl(explorer, sale.digest);
  const at = new Date(sale.timestampMs);
  const gain = pnlFigure(sale.profitUsd);
  const magnitude = usd(sale.profitUsd?.replace(/^-/, "") ?? null);
  const sign = gain.tone === "up" ? "+" : gain.tone === "down" ? "−" : "";
  const cost = usd(sale.costUsd);
  const proceeds = usd(sale.usd);
  const exact = at.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  return <details className={styles.sale}>
    <summary>
      <Tile decorative toneKey={sale.coin} symbol={sale.symbol} src={sale.icon} />
      <span><b>{sale.symbol}</b><small>{venueName(sale.venue)}</small></span>
      <time dateTime={at.toISOString()} title={exact}>{activityTime(at, nowMs)}</time>
      <span className={styles.amount} data-tone={gain.tone ?? undefined}>
        <b>{sign}{magnitude}</b><small>{percent(sale.returnPct)}</small>
      </span>
    </summary>
    <div className={styles.detail}>
      <span>{exact}</span>
      {cost && <span>Cost <b>{cost}</b></span>}
      {proceeds && <span>Proceeds <b>{proceeds}</b></span>}
      <IntentLink href={coinPagePath(sale.coin)}>View coin</IntentLink>
      {url ? <a href={url} target="_blank" rel="noopener noreferrer">Transaction ↗</a> : null}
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

/** Full lifetime figures from the PnL reader, never a sum of paginated sales. */
export function CoinResults({ pnl, callsign, own }: Readonly<{ pnl: SocialPnl; callsign: string; own: boolean }>) {
  if (!pnl.history_complete || pnl.wallet_sync.status !== "ready") return null;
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
