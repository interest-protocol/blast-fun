"use client";

import type { ReactNode } from "react";
import { CopyAddress } from "../../CopyAddress.tsx";
import { ChartLineIcon, LinkIcon } from "../../Icons.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitDialogHeader } from "../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "../../kit/KitSheet.tsx";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { CoinPrice, type CoinPriceValue } from "./CoinPrice.tsx";
import styles from "./CoinPromotions.module.css";

/** What is for sale: its price, and the buying form its button opens. */
type Sale = Readonly<{ price: CoinPriceValue; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }>;

/** The coin's boost on Trending. `until` and `opens` are times in the reader's clock. */
export type BoostStatus = Readonly<{
  /** Set while the coin is boosted: when its paid time ends. */
  until: string | null;
  /** What a boost gives: "#2 to #5 for 24 hours". */
  terms: string;
  /** The button on a coin already boosted: "Add 24h". */
  more: string;
  /** While nothing can be bought: when it can be again. */
  opens: string | null;
  /** Set while the reader's own payment has no answer: the button only asks about it. */
  check?: Readonly<{ busy: boolean; onCheck: () => void }> | null;
  sale: Sale | null;
}>;

/** The coin's own short link. */
export type CoinNameStatus = Readonly<{
  live: Readonly<{ name: string; /** The full link the name copies. */ url: string; until: string }> | null;
  /** A name this coin could have: "x69". */
  example: string;
  /** "one year". */
  length: string;
  sale: Sale | null;
}>;

/**
 * A coin page's Promote card: everything money buys for a coin, open to anyone.
 * Each row says what the coin has now, until when, what it costs, and sells it.
 * A null row is not for sale and has nothing to show; without any row the card goes.
 */
export function CoinPromotions({ symbol, boost, name }: Readonly<{
  symbol: string;
  boost: BoostStatus | "pending" | null;
  name: CoinNameStatus | "pending" | null;
}>) {
  if (boost === null && name === null) return null;
  return <section className={styles.card} data-coin-surface="" id="promote" tabIndex={-1} aria-label={`Promote $${symbol}`}>
    <h2>Promote<span className={styles.note}>Anyone can pay</span></h2>
    <ul className={styles.rows}>
      {boost && <li>{boost === "pending" ? <PendingRow label="Reading this coin’s boost" /> : <BoostRow symbol={symbol} boost={boost} />}</li>}
      {name && <li>{name === "pending" ? <PendingRow label="Reading this coin’s name" /> : <NameRow name={name} />}</li>}
    </ul>
  </section>;
}

function BoostRow({ symbol, boost: { until, terms, more, opens, check, sale } }: Readonly<{ symbol: string; boost: BoostStatus }>) {
  const boosted = until !== null;
  const action = check && !sale?.open
    ? <KitButton size="md" className={styles.buy} disabled={check.busy} onClick={check.onCheck}>Check payment</KitButton>
    : sale && <SaleSheet sale={sale} label={boosted ? more : "Boost"} title={`Boost $${symbol}`} />;
  return <Row icon={<ChartLineIcon />} boosted={boosted} title={boosted ? "Boosted" : "Trending boost"}
    detail={check ? checkDetail(check.busy) : boostDetail({ until, terms, opens })} action={action} />;
}

const checkDetail = (busy: boolean) => busy ? "Confirming your payment" : "Payment not confirmed yet";

/** What the coin has, or what a boost gives; then, while nothing can be bought, when it can be again. */
function boostDetail({ until, terms, opens }: Pick<BoostStatus, "until" | "terms" | "opens">): ReactNode {
  if (until !== null) return <>Until {until}{opens && <span>Add more from {opens}</span>}</>;
  if (opens) return <>All spots are taken<span>Next one opens {opens}</span></>;
  return terms;
}

function NameRow({ name: { live, example, length, sale } }: Readonly<{ name: CoinNameStatus }>) {
  return <Row icon={<LinkIcon />}
    title={live ? <CopyAddress inline title fullValueTip value={live.url} name={live.name} copyLabel="Copy coin link" /> : "Coin name"}
    detail={live ? `Coin name until ${live.until}` : `blast.fun/coin/${example} for ${length}`}
    action={sale && <SaleSheet sale={sale} label={live ? "Get another" : "Get a name"} title="Get a name" />} />;
}

function Row({ icon, title, detail, action, boosted = false }: Readonly<{ icon: ReactNode; title: ReactNode; detail: ReactNode; action: ReactNode; boosted?: boolean }>) {
  return <div className={styles.row} data-boosted={boosted || undefined}>
    <span className={styles.icon}>{icon}</span>
    <span className={styles.text}><b>{title}</b><span className={styles.detail}>{detail}</span></span>
    {action}
  </div>;
}

/** The button carries the price; the form opens in a sheet on phones and a dialog on desktop. One popup for both, so turning the phone keeps a payment on screen. */
function SaleSheet({ sale, label, title }: Readonly<{ sale: Sale; label: string; title: string }>) {
  const phone = usePhoneLayout();
  return <KitSheet open={sale.open} onOpenChange={sale.onOpenChange}>
    <KitSheetTrigger render={<KitButton size="md" className={styles.buy} />}><span className={styles.label}>{label} <span className={styles.price}><CoinPrice price={sale.price} /></span></span></KitSheetTrigger>
    <KitSheetPopup formLayout={phone ? "sheet" : "wideDialog"}>
      {phone ? <KitSheetHeader title={title} /> : <KitDialogHeader title={title} />}
      {sale.children}
    </KitSheetPopup>
  </KitSheet>;
}

function PendingRow({ label }: Readonly<{ label: string }>) {
  return <SkeletonRegion label={label}><SkeletonBox className={styles.pending} /></SkeletonRegion>;
}
