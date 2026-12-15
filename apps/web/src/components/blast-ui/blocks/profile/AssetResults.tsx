"use client";

import { NO_VALUE } from "@blast/core/web/format.ts";
import { useState } from "react";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { PnlCardButton } from "./PnlCardButton.tsx";
import { tradeReturn } from "./trade-result.ts";
import { canCreatePnlCard, pnlFigure } from "./pnl-model.ts";
import styles from "./Profile.module.css";

const FILTERS = [{ value: "all", label: "All" }, { value: "open", label: "Open" }, { value: "closed", label: "Closed" }] as const;

function positionStatus(asset: SocialPnl["assets"][number]) {
  // A tracked amount is capped at the current holding. A zero needs a reconciled
  // coin before it proves an exit, even if another coin has missing history.
  if (asset.tracked_balance !== "0") return "Open";
  return asset.unrealized_usd === "0.00" ? "Closed" : "";
}

function resultFigure(label: string, value: string | null) {
  const { text } = pnlFigure(value);
  return text === NO_VALUE ? null : <span>{label} <b>{text}</b></span>;
}

/** Keep fully sold assets discoverable even when they no longer have a balance. */
export function AssetResults({ assets, complete, owner }: Readonly<{ owner?: string; assets: SocialPnl["assets"]; complete: boolean }>) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");
  const [open, setOpen] = useState(false);
  const rows = assets.filter(asset => filter === "all" || positionStatus(asset).toLowerCase() === filter);
  return <details className={styles.results} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>PnL by coin</summary>
    {open ? <>
      <div className={styles.profilePair}>
        <Seg aria-label="PnL positions" items={FILTERS} size="lg" fit value={filter} onValueChange={setFilter} />
        <span>Since launch</span>
      </div>
      {!rows.length ? <div className={styles.profilePair}>No matching trades.</div> : null}
      {rows.map(asset => <div className={styles.assetRow} key={asset.coin_type}>
        <Link className={styles.assetName} href={asset.launch_id ? coinPagePath(asset.coin_type) : presalePath(asset.presale_id!)}><b>{asset.symbol}</b><span>{positionStatus(asset)}</span></Link>
        {resultFigure("Realized", asset.realized_usd)}
        {resultFigure("Unrealized", asset.unrealized_usd)}
        {resultFigure("Total", asset.total_usd)}
        {owner && complete && asset.basis_usd !== null && canCreatePnlCard(asset) ? <PnlCardButton coin label={"Coin card for " + asset.symbol} snapshot={() => ({
          callsign: owner, asset, figures: asset, period: "Since launch",
          returnText: asset.invested_usd ? tradeReturn(BigInt(asset.total_usd!.replace(".", "")), BigInt(asset.invested_usd.replace(".", ""))) : null,
        })} /> : null}
      </div>)}
    </> : null}
  </details>;
}
