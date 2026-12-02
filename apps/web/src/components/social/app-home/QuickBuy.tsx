"use client";

import clsx from "clsx";
import Link from "next/link";
import { useId, useState } from "react";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { SwapIcon } from "#web/components/blast-ui/Icons.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { portfolioPath } from "#web/components/blast-ui/portfolio-navigation.ts";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { TextField } from "#web/components/blast-ui/TextField.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";

import { coinFigure, pnlText } from "../coin-home/home-model";
import { PresaleMark } from "../post/PostMedia";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { DEFAULT_QUICK_AMOUNT, isQuickAmount, quickAmountOf, SLIPPAGE_CHOICES, type QuickPay } from "./app-home-model";
import { BoltIcon, type QuickBuy } from "./AppHomeRow";
import styles from "./AppHome.module.css";

const PAY: Readonly<Record<QuickPay, Readonly<{ symbol: string; decimals: number }>>> = { sui: { symbol: "SUI", decimals: 9 }, usdc: { symbol: "USDC", decimals: 6 } };

/** The pay coin's wallet balance as the shell's portfolio read has it; null when unknown or signed out. */
function useBalances(): Readonly<Record<QuickPay, string | null>> {
  const balances = useShellPortfolioContext().portfolio?.balances ?? null;
  const of = (pay: QuickPay) => balances ? coinFigure(balances[pay].atoms, PAY[pay].symbol, PAY[pay].decimals) : null;
  return { sui: of("sui"), usdc: of("usdc") };
}

function QuickFields({ quick, onChange }: Readonly<{ quick: QuickBuy; onChange: (quick: QuickBuy) => void }>) {
  const [draft, setDraft] = useState(quick.amount);
  const balances = useBalances();
  const id = useId();
  return <div className={styles.quickFields}>
    <Segmented
      label="Pay with" onChange={(pay: QuickPay) => { setDraft(DEFAULT_QUICK_AMOUNT[pay]); onChange({ ...quick, pay, amount: DEFAULT_QUICK_AMOUNT[pay] }); }} stretch value={quick.pay}
      options={(["sui", "usdc"] as const).map((pay) => [pay, <span className={styles.payChoice} key={pay}>{PAY[pay].symbol}{balances[pay] ? <span className={clsx("num", styles.balance)}>{balances[pay]}</span> : null}</span>] as const)}
    />
    <label className={styles.amountField} htmlFor={id}>Amount
      <TextField
        aria-invalid={!isQuickAmount(quickAmountOf(draft)) || undefined} autoComplete="off" id={id} inputMode="decimal" value={draft}
        onChange={(event) => {
          const typed = event.target.value;
          setDraft(typed);
          const next = quickAmountOf(typed);
          if (isQuickAmount(next)) onChange({ ...quick, amount: next });
        }}
      />
    </label>
    <Segmented
      label="Slippage" onChange={(slippageBps: number) => onChange({ ...quick, slippageBps })} stretch value={quick.slippageBps}
      options={SLIPPAGE_CHOICES.map((bps) => [bps, <span className="num" key={bps}>{bps / 100}%</span>] as const)}
    />
  </div>;
}

/** The ⚡ amount every quick buy spends: a popover on a desktop, a sheet on a phone. */
export function QuickBuyMenu({ quick, onChange }: Readonly<{ quick: QuickBuy; onChange: (quick: QuickBuy) => void }>) {
  const phone = usePhoneLayout();
  const [open, setOpen] = useState(false);
  const title = useId();
  const label = <><BoltIcon /><span className="num">{quick.amount}</span> {PAY[quick.pay].symbol}</>;
  if (phone) return <>
    <Button aria-expanded={open} aria-haspopup="dialog" aria-label={`Quick buy, ${quick.amount} ${PAY[quick.pay].symbol}`} className={styles.quickChip} onClick={() => setOpen(true)} size="chip">{label}</Button>
    <Sheet labelledBy={title} onRequestClose={() => setOpen(false)} open={open}>
      <SheetClose onClick={() => setOpen(false)} />
      <SheetHeading id={title} title="Buy" />
      <QuickFields onChange={onChange} quick={quick} />
    </Sheet>
  </>;
  return <Popover.Root>
    <Popover.Trigger render={<Button aria-label={`Quick buy, ${quick.amount} ${PAY[quick.pay].symbol}`} className={styles.quickChip} size="chip">{label}</Button>} />
    <PopoverSurface positioner={{ align: "start", side: "top", sideOffset: 8, collisionPadding: 12, className: styles.layer }} popup={{ className: styles.popup }}>
      <Popover.Title className={styles.popupTitle}>Buy</Popover.Title>
      <QuickFields onChange={onChange} quick={quick} />
    </PopoverSurface>
  </Popover.Root>;
}

/** The desktop footer: the ⚡ amount and Swap, then the three largest holdings with their PnL; `+N` opens the portfolio. */
export function QuickBuyFooter({ quick, onChange }: Readonly<{ quick: QuickBuy; onChange: (quick: QuickBuy) => void }>) {
  const coins = useShellPortfolioContext().portfolio?.coins ?? [];
  const run = useShellActions();
  const more = coins.length - 3;
  return <footer className={styles.footer}>
    <QuickBuyMenu onChange={onChange} quick={quick} />
    <Button onClick={() => run("openTrade")} size="chip"><SwapIcon className={styles.bolt} />Swap</Button>
    {coins.length ? <ul className={styles.holdings}>
      {coins.slice(0, 3).map((coin) => {
        const pnl = pnlText(coin.pnl_usd);
        return <li key={coin.coin_type}>
          <Link className={styles.holding} href={coinPagePath(coin.coin_type)} prefetch={false}>
            <PresaleMark coinType={coin.coin_type} presaleId={coin.presale_id ?? coin.coin_type} size={20} src={coin.icon_url ?? null} />
            <span>{coin.symbol}</span>
            {pnl ? <span className={clsx("num", pnl.tone === "up" && styles.up, pnl.tone === "down" && styles.down)}><span className="sr-only">PnL </span>{pnl.text}</span> : null}
          </Link>
        </li>;
      })}
      {more > 0 ? <li><Link aria-label={`${more} more in your portfolio`} className={styles.holding} href={portfolioPath("coins")} prefetch={false}>+{more}</Link></li> : null}
    </ul> : null}
  </footer>;
}
