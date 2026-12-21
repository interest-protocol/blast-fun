"use client";

import { BoltIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitPopoverTrigger, type KitPopoverTriggerProps } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import type { usePayBalances } from "./app-home/use-home-rows.ts";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { keyShortcuts } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import styles from "#web/components/blast-ui/HomeDock.module.css";
import Link from "next/link";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { PAY_COIN_ICON } from "#web/components/blast-ui/kit/icons-coin.tsx";

function PayMark({ pay, alt = "" }: { pay: keyof typeof PAY_COIN_ICON; alt?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- Local 14px SVG, as in the Quick Buy sheet.
  return <img alt={alt} src={PAY_COIN_ICON[pay]} width={14} height={14} />;
}

type HomeDockProps = {
  guest: boolean;
  suiPrice?: number | null;
  balances?: ReturnType<typeof usePayBalances>;
  ready?: boolean;
  onPortfolio?: () => void;
  presetTrigger?: KitPopoverTriggerProps;
  launchKey?: string;
  presetKey?: string;
  portfolioKey?: string;
};

function AvailableBalances({ balances, onPortfolio, portfolioKey, amountsHidden }: Pick<HomeDockProps, "balances" | "onPortfolio" | "portfolioKey"> & { amountsHidden: boolean }) {
  return <KitButton type="button" variant="text" className={styles.cash} onClick={onPortfolio}
    aria-disabled={!onPortfolio || undefined} aria-keyshortcuts={onPortfolio && portfolioKey ? keyShortcuts(portfolioKey) : undefined}>
    <span className="vh">{onPortfolio ? "Open portfolio" : "Portfolio unavailable"}</span>
    <span className={styles.available}>Available</span>
    {(["SUI", "USDC"] as const).map((token) => <span key={token}>
      <PayMark pay={token} />
      {amountsHidden ? "•••" : token === "SUI" ? headerToken(balances?.sui, 9) : headerToken(balances?.usdc, 6)} {token}
    </span>)}
  </KitButton>;
}

export function HomeDock({ onPortfolio, guest, balances, ready, presetTrigger, launchKey, presetKey, portfolioKey, suiPrice }: HomeDockProps) {
  const [quick] = usePresetPrefs();
  const { amountsHidden } = useShellPrefs();
  const pay = quick.pay === "sui" ? "SUI" : "USDC";
  return <div className={styles.kit} data-kit=""><footer className={styles.dock} data-shell-dock="" aria-label="Trading dock">
    <Link aria-label="Launch" href={LAUNCH_PATH} data-header-launch="" aria-keyshortcuts={launchKey && keyShortcuts(launchKey)} className={styles.launch}><span aria-hidden="true">+</span> Launch</Link>
    <div className={styles.market}>
      {!guest && <span className={styles.quote}>
        {suiPrice != null && Number.isFinite(suiPrice) && suiPrice > 0
          ? <><PayMark pay="SUI" alt="SUI" /> <b>${suiPrice.toFixed(4)}</b></>
          : !ready && suiPrice === undefined ? <SkeletonLine label="Loading SUI price" /> : null}
      </span>}
    </div>
    {ready && presetTrigger && <>
      <AvailableBalances balances={balances} onPortfolio={onPortfolio} portfolioKey={portfolioKey} amountsHidden={amountsHidden} />
      <KitPopoverTrigger {...presetTrigger} data-guide-preset="" aria-keyshortcuts={presetKey && keyShortcuts(presetKey)}
        render={<DisclosureButton size="chip" className={styles.preset} leadingIcon={<BoltIcon className={styles.bolt} />}>
          <span className={styles.quickLabel}>Buy preset</span> <b>{amountsHidden ? "•••" : quick.amount} {pay}</b>
        </DisclosureButton>} />
    </>}
  </footer></div>;
}
