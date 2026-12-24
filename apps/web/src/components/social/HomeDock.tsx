"use client";

import clsx from "clsx";

import { BoltIcon, PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitPopoverTrigger, type KitPopoverTriggerProps } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { DockBalanceSkeleton, DockPriceSkeleton, DockSkeleton } from "#web/components/blast-ui/DockSkeleton.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import type { usePayBalances } from "./app-home/use-home-rows.ts";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { keyShortcuts } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import styles from "#web/components/blast-ui/HomeDock.module.css";
import { RouteLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { PAY_COIN_ICON, quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";

function PayMark({ pay, alt = "" }: { pay: keyof typeof PAY_COIN_ICON; alt?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- Local 14px SVG, as in the Quick Buy sheet.
  return <img alt={alt} src={PAY_COIN_ICON[pay]} width={14} height={14} />;
}

type HomeDockProps = {
  guest: boolean;
  suiPrice?: number | null;
  balances?: ReturnType<typeof usePayBalances>;
  ready?: boolean;
  loading?: boolean;
  onPortfolio?: () => void;
  presetTrigger?: KitPopoverTriggerProps;
  launchKey?: string;
  presetKey?: string;
  portfolioKey?: string;
};

function AvailableBalances({ balances, loading, onPortfolio, portfolioKey }: Pick<HomeDockProps, "balances" | "loading" | "onPortfolio" | "portfolioKey">) {
  const { amountsHidden } = useShellPrefs();
  if (loading && !onPortfolio) return <DockBalanceSkeleton />;
  return <KitButton type="button" variant="text" className={styles.cash} onClick={onPortfolio}
    aria-disabled={!onPortfolio || undefined} aria-keyshortcuts={onPortfolio && portfolioKey ? keyShortcuts(portfolioKey) : undefined}>
    <span className="vh">{onPortfolio ? "Open portfolio" : "Portfolio unavailable"}</span>
    {loading ? <DockBalanceSkeleton inButton /> : <>
      <span className={styles.available}>Available</span>
      {(["sui", "usdc"] as const).map((pay) => ({ pay, ...quickPayCoin(pay) })).map(({ pay, symbol, decimals }) => <span data-balance={symbol} key={pay}>
        <PayMark pay={symbol} />
        {amountsHidden ? "•••" : headerToken(balances?.[pay], decimals)} {symbol}
      </span>)}
    </>}
  </KitButton>;
}

export function HomeDock({ onPortfolio, guest, balances, ready, loading = !ready, presetTrigger, launchKey, presetKey, portfolioKey, suiPrice }: HomeDockProps) {
  const [quick] = usePresetPrefs();
  const pay = quick.pay === "sui" ? "SUI" : "USDC";
  return <div className={styles.kit} data-kit=""><footer className={clsx(styles.place, styles.dock)} data-shell-dock="" aria-label="Trading dock">
    <Link aria-label="Launch" href={LAUNCH_PATH} data-header-launch="" aria-keyshortcuts={launchKey && keyShortcuts(launchKey)} className={styles.launch}><PlusIcon size={16} strokeWidth={3} /> Launch</Link>
    {!guest && !ready && loading && <DockSkeleton />}
    {ready && presetTrigger && <>
      <div className={styles.market}>
        {loading && suiPrice === undefined ? <DockPriceSkeleton /> : <span className={styles.quote}>
          {suiPrice != null && Number.isFinite(suiPrice) && suiPrice > 0 && <><PayMark pay="SUI" alt="SUI" /> <b>${suiPrice.toFixed(4)}</b></>}
        </span>}
      </div>
      <AvailableBalances balances={balances} loading={loading} onPortfolio={onPortfolio} portfolioKey={portfolioKey} />
      <KitPopoverTrigger {...presetTrigger} data-guide-preset="" aria-keyshortcuts={presetKey && keyShortcuts(presetKey)}
        render={<DisclosureButton size="chip" className={styles.preset} leadingIcon={<BoltIcon className={styles.bolt} />}>
          {/* What one press spends, not a balance: it stays readable while balances are hidden. */}
          <span className={styles.quickLabel}>Buy preset</span> <b>{quick.amount} {pay}</b>
        </DisclosureButton>} />
    </>}
  </footer></div>;
}
