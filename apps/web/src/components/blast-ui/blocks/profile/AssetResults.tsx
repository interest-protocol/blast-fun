"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { useId, useState } from "react";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";
import { Tile } from "../../kit/Tile.tsx";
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
  const { text, tone } = pnlFigure(value);
  return text === NO_VALUE ? null : <span>{label} <b data-tone={tone ?? undefined}>{text}</b></span>;
}

function AssetRow({ asset, owner }: Readonly<{ asset: SocialPnl["assets"][number]; owner?: string }>) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const total = pnlFigure(asset.total_usd);
  const realized = resultFigure("Realized", asset.realized_usd);
  const unrealized = resultFigure("Unrealized", asset.unrealized_usd);
  return <div className={styles.assetRow}>
    <Link className={styles.assetName} href={asset.launch_id ? coinPagePath(asset.coin_type) : presalePath(asset.presale_id!)}>
      <Tile decorative loading="lazy" size="sm" symbol={asset.symbol} src={asset.icon_url} toneKey={asset.coin_type} />
      <span><b>{asset.symbol}</b>{positionStatus(asset)}</span>
    </Link>
    <b className={styles.assetTotal} data-tone={total.tone ?? undefined}>{total.text === NO_VALUE ? null : total.text}</b>
    {realized || unrealized ? <>
      <DisclosureButton iconOnly size="md" aria-label={"PnL details for " + asset.symbol}
        aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} />
      <div id={id} hidden={!expanded} className={styles.assetBreakdown}>
        {realized}
        {unrealized}
        {expanded && owner && asset.basis_usd !== null && canCreatePnlCard(asset) ? <PnlCardButton coin label={"Coin card for " + asset.symbol} snapshot={() => ({
          callsign: owner, asset, figures: asset, period: "Since launch",
          returnText: asset.invested_usd ? tradeReturn(BigInt(asset.total_usd!.replace(".", "")), BigInt(asset.invested_usd.replace(".", ""))) : null,
        })} /> : null}
      </div>
    </> : null}
  </div>;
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
        <Seg className={toolbar.control} aria-label="PnL positions" items={FILTERS} size="lg" fit value={filter} onValueChange={setFilter} />
        <span>Since launch</span>
      </div>
      {!rows.length ? <div className={styles.profilePair}>No matching trades.</div> : null}
      {rows.map(asset => <AssetRow key={asset.coin_type} asset={asset} owner={complete ? owner : undefined} />)}
    </> : null}
  </details>;
}
