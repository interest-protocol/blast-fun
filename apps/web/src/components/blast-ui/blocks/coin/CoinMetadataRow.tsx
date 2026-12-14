"use client";

import { useState, type ReactNode } from "react";
import { InfoIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "../../kit/KitSheet.tsx";
import { PriceCurrencySelect } from "./PriceCurrencySelect.tsx";
import styles from "#web/components/social/bonding/bonding-coin.module.css";

export function CoinMetadataRow({ metadata, stats, showCurrency = false }: Readonly<{
  metadata: ReactNode; stats?: ReactNode; showCurrency?: boolean;
}>) {
  return <div className={styles.headerMetadata} data-coin-actions="">
    {metadata}
    <span className={styles.mobileDetails}><CoinHeaderDetails metadata={metadata} stats={stats} showCurrency={showCurrency} /></span>
  </div>;
}

/** Secondary phone information stays available without taking height from the plot. */
function CoinHeaderDetails({ metadata, stats, showCurrency }: Readonly<{ metadata: ReactNode; stats?: ReactNode; showCurrency: boolean }>) {
  const [open, setOpen] = useState(false);
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger render={<IconButton tone="plain" size="lg" aria-label={showCurrency ? "Token details and price currency" : "Token details"}><InfoIcon /></IconButton>} />
    <KitSheetPopup>
      <KitSheetHeader title="Token details" />
      <div className={styles.headerDetails}>
        {showCurrency && <div className={styles.detailsCurrency}><span>Price currency</span><PriceCurrencySelect /></div>}
        <div className={styles.detailsStats}>{stats}</div>
        <div className={styles.detailsMetadata}>{metadata}</div>
      </div>
    </KitSheetPopup>
  </KitSheet>;
}
