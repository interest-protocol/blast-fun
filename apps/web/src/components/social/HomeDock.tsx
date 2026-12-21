"use client";

import { useContext } from "react";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { HomeDockTools } from "#web/components/blast-ui/controls.ts";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import type { usePayBalances } from "./app-home/use-home-rows.ts";
import { GuestSettings } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import styles from "#web/components/blast-ui/HomeDock.module.css";
import Link from "next/link";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { BOLT_PATH, PAY_COIN_ICON } from "#web/components/blast-ui/kit/icons-coin.tsx";

function PayMark({ pay }: { pay: keyof typeof PAY_COIN_ICON }) {
  // eslint-disable-next-line @next/next/no-img-element -- Local 14px SVG, as in the Quick Buy sheet.
  return <img alt="" src={PAY_COIN_ICON[pay]} width={14} height={14} />;
}

export function HomeDock({ onPortfolio, guest, balances, ready, onPreset, launchKey, suiPrice }: {
  guest: boolean;
  suiPrice?: number | null;
  balances?: ReturnType<typeof usePayBalances>;
  ready?: boolean;
  onPortfolio?: () => void;
  onPreset?: (button: HTMLButtonElement) => void;
  launchKey?: string;
}) {
  const [quick] = usePresetPrefs();
  const { amountsHidden } = useShellPrefs();
  const pay = quick.pay === "sui" ? "SUI" : "USDC";
  const tools = useContext(HomeDockTools);
  return <div className={styles.kit} data-kit=""><footer className={styles.dock} data-shell-dock="" aria-label="Trading dock">
    <Link aria-label="Launch" href={LAUNCH_PATH} data-header-launch="" aria-keyshortcuts={launchKey} className={styles.launch}><span aria-hidden="true">+</span> Launch</Link>
    {!guest && <span className={styles.quote}>
      {suiPrice != null && Number.isFinite(suiPrice) && suiPrice > 0
        ? <>SUI <b>${suiPrice.toFixed(4)}</b></>
        : !ready && suiPrice === undefined ? <SkeletonLine label="Loading SUI price" /> : null}
    </span>}
    <div className={styles.dockTools}>{tools}{guest && <GuestSettings />}</div>
    {ready && onPreset && onPortfolio && <>
      <KitButton variant="text" type="button" data-guide-preset="" className={styles.preset} onClick={(event) => onPreset(event.currentTarget)}>
        <span className={styles.quickLabel}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d={BOLT_PATH} /></svg>Quick Buy</span> <b>{amountsHidden ? "•••" : quick.amount} <PayMark pay={pay} /> {pay} ⌃</b>
      </KitButton>
      {balances && !amountsHidden && <KitButton type="button" variant="text" className={styles.cash} onClick={onPortfolio} aria-label="Available balances, open portfolio">
        <span className={styles.available}>Available</span>
        {(["SUI", "USDC"] as const).map((token) => <span key={token}>
          <PayMark pay={token} />
          {token === "SUI" ? headerToken(balances.sui, 9) : headerToken(balances.usdc, 6)} {token}
        </span>)}
      </KitButton>}
    </>}
  </footer></div>;
}
