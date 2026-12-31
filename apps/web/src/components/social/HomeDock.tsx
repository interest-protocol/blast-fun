"use client";

import { BoltIcon, SwapIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitPopoverTrigger, type KitPopoverTriggerProps } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { DockBalanceSkeleton, DockPriceSkeleton, DockSkeleton } from "#web/components/blast-ui/DockSkeleton.tsx";
import type { usePayBalances } from "./app-home/use-home-rows.ts";
import { useSwapHotkey } from "./app-home/desktop/desktop-prefs.ts";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { keyShortcuts, tipWithKey } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import styles from "#web/components/blast-ui/HomeDock.module.css";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { PAY_COIN_ICON, quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";

function PayMark({ pay, alt = "" }: { pay: keyof typeof PAY_COIN_ICON; alt?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- Local 14px SVG, as in the Quick Buy sheet.
  return <img alt={alt} src={PAY_COIN_ICON[pay]} width={14} height={14} />;
}

function SuiQuote({ price }: { price: number | null | undefined }) {
  return <span className={styles.quote}>
    {price != null && Number.isFinite(price) && price > 0 && <><PayMark pay="SUI" alt="SUI" /> <b>${price.toFixed(4)}</b></>}
  </span>;
}

type HomeDockProps = {
  guest: boolean;
  suiPrice?: number | null;
  balances?: ReturnType<typeof usePayBalances>;
  ready?: boolean;
  loading?: boolean;
  onPortfolio?: () => void;
  presetTrigger?: KitPopoverTriggerProps;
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

/** The swap window's button, in words, beside the money it spends. */
function SwapButton() {
  const run = useShellActions();
  const hotkey = useSwapHotkey();
  return <KitButton aria-haspopup="dialog" aria-keyshortcuts={keyShortcuts(hotkey)} aria-label="Swap" className={styles.swap} icon={<SwapIcon />}
    onClick={() => run("openHomeSwap")} title={tipWithKey("Swap", hotkey)}>
    <span className={styles.swapWord}>Swap</span>
  </KitButton>;
}

/** In a narrow dock a preset of more characters takes the room of the parts beside it: `long` a little sooner, `very` the balances first. */
const LONG_AMOUNT = 8;
const VERY_LONG_AMOUNT = 10;
const longPreset = ({ length }: string) => length > VERY_LONG_AMOUNT ? "very" : length > LONG_AMOUNT ? "long" : undefined;

export function HomeDock({ onPortfolio, guest, balances, ready, loading = !ready, presetTrigger, presetKey, portfolioKey, suiPrice }: HomeDockProps) {
  const [quick] = usePresetPrefs();
  const pay = quick.pay === "sui" ? "SUI" : "USDC";
  // It holds only a wallet's own figures and preset.
  const pending = !guest && !ready && loading;
  if (!pending && !(ready && presetTrigger)) return null;
  return <div className={styles.kit} data-kit=""><footer className={styles.dock} data-shell-dock="" aria-label="Trading dock">
    {pending && <DockSkeleton />}
    {ready && presetTrigger && <>
      <div className={styles.market}>
        {loading && suiPrice === undefined ? <DockPriceSkeleton /> : <SuiQuote price={suiPrice} />}
      </div>
      <AvailableBalances balances={balances} loading={loading} onPortfolio={onPortfolio} portfolioKey={portfolioKey} />
      <SwapButton />
      <KitPopoverTrigger {...presetTrigger} data-guide-preset="" data-long={longPreset(quick.amount)} aria-keyshortcuts={presetKey && keyShortcuts(presetKey)}
        render={<DisclosureButton size="chip" className={styles.preset} leadingIcon={<BoltIcon className={styles.bolt} />}>
          {/* What one press spends, not a balance: it stays readable while balances are hidden. */}
          <span className={styles.quickLabel}>Buy preset</span> <b>{quick.amount} {pay}</b>
        </DisclosureButton>} />
    </>}
  </footer></div>;
}
