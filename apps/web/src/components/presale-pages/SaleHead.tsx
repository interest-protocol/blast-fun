"use client";

import { useState, type ReactNode } from "react";

import { personName, shortAddress } from "@blast/core/web/format.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import type { SocialSaleMetadata } from "@blast/core/web/contracts/sales.ts";
import { BlastMenu, BlastMenuItem, BlastMenuLinkItem, BlastMenuTrigger } from "#web/components/blast-ui/BlastMenu.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { PencilIcon, ShareIcon, ShieldIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { COPY_TOAST, useToast } from "#web/components/blast-ui/Toasts.tsx";
import coinStyles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { CoinIdentityHeader } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { FollowCoin } from "#web/components/social/watchlist/FollowCoin.tsx";
import { presaleXIntent } from "#web/modules/presale/share/metadata.ts";

import { cx, presaleSlots } from "./cx";
import { EditDetailsSheet, type SaleDetailsState } from "./SaleDetails";
import { shareSale } from "./share-sale.ts";
import { useSaleLink } from "./use-sale-link.ts";

type Sale = SocialPresaleDetail["presale"];

export function SaleShareMenu({ sale, metadata }: Readonly<{ sale: Sale; metadata: SocialSaleMetadata | null }>) {
  const toast = useToast();
  const url = useSaleLink(sale, metadata);
  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast(message, { id: COPY_TOAST });
    } catch {
      toast("Copying isn't allowed here", { id: COPY_TOAST, tone: "error", life: 7000 });
    }
  }
  return (
    <BlastMenu
      className={cx(presaleSlots.discoveryMenu)}
      label="Share"
      placement={() => ({ side: "bottom", align: "end", sideOffset: 6, avoid: "flip", originX: "calc(100% - 18px)" })}
      trigger={<BlastMenuTrigger aria-label="Share" render={<IconButton aria-label="Share" className={coinStyles.projectLink} size="xs"><ShareIcon /></IconButton>} />}
    >
      <BlastMenuItem className={cx(presaleSlots.discoveryOption)} closeOnClick onClick={() => void shareSale(url, sale.name, toast)}>Share…</BlastMenuItem>
      <BlastMenuItem className={cx(presaleSlots.discoveryOption)} closeOnClick onClick={() => copy(url, "Link copied")}>Copy link</BlastMenuItem>
      <BlastMenuLinkItem className={cx(presaleSlots.discoveryOption)} href={presaleXIntent({ ...sale, metadata }, url)} rel="noopener noreferrer" target="_blank">Share on X</BlastMenuLinkItem>
    </BlastMenu>
  );
}

/** The creator's pencil: their cover, words and links. */
export function SaleEdit({ sale, details }: Readonly<{ sale: Sale; details: SaleDetailsState }>) {
  const [editing, setEditing] = useState(false);
  if (!details.editable) return null;
  return <>
    <IconButton aria-haspopup="dialog" aria-label="Edit details" className={coinStyles.projectLink} onClick={() => setEditing(true)} size="xs" title="Edit details"><PencilIcon /></IconButton>
    <EditDetailsSheet details={details} onClose={() => setEditing(false)} open={editing} sale={sale} />
  </>;
}

/** Who made the coin, and that nobody has confirmed their team. The full address is in the page's details. */
function MadeBy({ creator, confirmed }: Readonly<{ creator: SocialPresaleDetail["creator"]; confirmed: boolean }>) {
  const account = creator?.account;
  return <span className={coinStyles.madeBy}>
    {creator ? <span>{confirmed ? "by " : null}{account
      ? <Link href={`/@${account.callsign}`}>{personName(account, "@")}</Link>
      : <CopyAddress className={coinStyles.makerAddress} copyLabel="Copy creator address" fullValueTip inline name={shortAddress(creator.wallet)} value={creator.wallet} />}</span> : null}
    {confirmed ? null : <span data-warns=""><ShieldIcon />team not confirmed</span>}
  </span>;
}

/** A raising sale's head: the ticker, one quiet line under it and its few actions at the far end. The page draws it, and the frame shown before the page. */
export function RaisingHead({ coin, symbol, verified, byline, actions }: Readonly<{
  coin: Parameters<typeof CoinIdentityHeader>[0]["coin"];
  symbol: string;
  verified: boolean;
  byline: ReactNode;
  actions?: ReactNode;
}>) {
  return <div className={cx("sale-head")}>
    <div className={coinStyles.presaleHead}>
      <CoinIdentityHeader actions={actions} byline={byline} coin={coin} graduated={false} mark={verified ? <CoinVerifiedMark /> : null} name={null} status="" symbol={symbol.replace(/^\$/, "")} />
    </div>
  </div>;
}

export function SaleHead({ detail, details }: Readonly<{ detail: SocialPresaleDetail; details: SaleDetailsState }>) {
  const sale = detail.presale;
  return <RaisingHead
    actions={<>
      <SaleEdit details={details} sale={sale} />
      <SaleShareMenu metadata={details.metadata} sale={sale} />
      <FollowCoin coinType={sale.sale_token} quoteType={sale.quote_type} sale={sale} symbol={sale.symbol} />
    </>}
    byline={<MadeBy confirmed={sale.verified_team} creator={detail.creator} />}
    coin={{ key: sale.presale_id, coinType: sale.sale_token || undefined, iconUrl: sale.icon_url, round: false }}
    symbol={sale.symbol}
    verified={sale.verified_team}
  />;
}
