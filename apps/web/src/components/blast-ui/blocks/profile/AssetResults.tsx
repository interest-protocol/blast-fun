"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { useState } from "react";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../kit/KitSheet.tsx";
import { KitDialogHeader, KitDialogPopup } from "../../kit/KitDialog.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { Tile } from "../../kit/Tile.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { PnlCardButton } from "./PnlCardButton.tsx";
import { tradeReturn } from "./trade-result.ts";
import { canCreatePnlCard, pnlFigure } from "./pnl-model.ts";
import styles from "./AssetResults.module.css";

const FILTERS = [{ value: "all", label: "All" }, { value: "open", label: "Open" }, { value: "closed", label: "Closed" }] as const;
type Asset = SocialPnl["assets"][number];

function positionStatus(asset: Asset) {
  // A tracked amount is capped at the current holding. A zero needs a reconciled
  // coin before it proves an exit, even if another coin has missing history.
  if (asset.tracked_balance !== "0") return "Open";
  return asset.unrealized_usd === "0.00" ? "Closed" : "";
}

/** One figure in its column: a dash keeps the column when it is unknown. */
function Figure({ label, value, strong = false }: Readonly<{ label: string; value: string | null; strong?: boolean }>) {
  const { text, tone } = pnlFigure(value);
  const Tag = strong ? "b" : "span";
  return <Tag aria-label={`${label} ${text}`} className={strong ? styles.total : styles.fig} data-tone={tone ?? undefined}>{text}</Tag>;
}

/** The phone's second line: the two parts of the total, labelled. */
function SplitPart({ label, value }: Readonly<{ label: string; value: string | null }>) {
  const { text, tone } = pnlFigure(value);
  return <>{label} <span data-tone={tone ?? undefined}>{text}</span></>;
}

function coinCard(asset: Asset, owner: string) {
  return () => ({
    callsign: owner, asset, figures: asset, period: "Since launch" as const,
    returnText: asset.invested_usd ? tradeReturn(BigInt(asset.total_usd!.replace(".", "")), BigInt(asset.invested_usd.replace(".", ""))) : null,
  });
}

/** Every figure on the row itself: no expander between the trader and the numbers (Jose, 2026-12-17). */
function AssetRow({ asset, owner }: Readonly<{ asset: Asset; owner?: string }>) {
  const card = owner && asset.basis_usd !== null && canCreatePnlCard(asset);
  return <li className={styles.row}>
    <Link className={styles.coin} href={asset.launch_id ? coinPagePath(asset.coin_type) : presalePath(asset.presale_id!)}>
      <Tile decorative loading="lazy" size="sm" symbol={asset.symbol} src={asset.icon_url} toneKey={asset.coin_type} />
      <span className={styles.name}><b>{asset.symbol}</b><small>{positionStatus(asset)}</small></span>
    </Link>
    <Figure label="Realized" value={asset.realized_usd} />
    <Figure label="Unrealized" value={asset.unrealized_usd} />
    <Figure label="PnL" value={asset.total_usd} strong />
    <small aria-hidden="true" className={styles.split}><SplitPart label="Realized" value={asset.realized_usd} /> · <SplitPart label="Unrealized" value={asset.unrealized_usd} /></small>
    <span className={styles.card}>{card ? <PnlCardButton coin text="Card" label={"Coin card for " + asset.symbol} snapshot={coinCard(asset, owner)} /> : null}</span>
  </li>;
}

function AssetList({ assets, owner }: Readonly<{ owner?: string; assets: SocialPnl["assets"] }>) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");
  const rows = assets.filter(asset => filter === "all" || positionStatus(asset).toLowerCase() === filter);
  return <>
    <div className={styles.bar}>
      <Seg className={toolbar.control} aria-label="PnL positions" items={FILTERS} fit value={filter} onValueChange={setFilter} />
    </div>
    <div aria-hidden="true" className={styles.head} data-cards={owner ? "" : undefined}>
      <span>Coin</span><span>Realized</span><span>Unrealized</span><span>PnL</span><span />
    </div>
    {rows.length ? <ul className={styles.list} data-cards={owner ? "" : undefined}>
      {rows.map(asset => <AssetRow key={asset.coin_type} asset={asset} owner={owner} />)}
    </ul> : <p className={styles.none}>{NO_VALUE} No {filter === "all" ? "" : filter + " "}positions.</p>}
  </>;
}

/**
 * "PnL by coin": a button that opens every coin's realized, unrealized and total PnL in one
 * sheet, so the long list never pushes the profile down.
 */
export function AssetResults({ assets, owner }: Readonly<{ owner?: string; assets: SocialPnl["assets"] }>) {
  const [open, setOpen] = useState(false);
  const phone = usePhoneLayout();
  const Popup = phone ? KitSheetPopup : KitDialogPopup;
  const Heading = phone ? KitSheetHeader : KitDialogHeader;
  const priced = assets.filter(asset => asset.total_usd !== null || [asset.realized_usd, asset.unrealized_usd].some(value => value !== null && Number(value) !== 0));
  if (!priced.length) return null;
  return <>
    <KitButton className={toolbar.action} aria-haspopup="dialog" onClick={() => setOpen(true)} size="sm" variant="line">PnL by coin</KitButton>
    {open ? <KitSheet open onOpenChange={next => { if (!next) setOpen(false); }}>
      <Popup className={styles.popup} {...(phone ? {} : { wide: true })}>
        <Heading title="PnL by coin" />
        <AssetList assets={priced} owner={owner} />
      </Popup>
    </KitSheet> : null}
  </>;
}
