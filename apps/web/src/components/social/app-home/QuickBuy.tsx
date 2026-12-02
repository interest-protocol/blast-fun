"use client";

import Link from "next/link";
import { useId, useState } from "react";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { AudioMenu } from "#web/components/blast-ui/AudioMenu.tsx";
import { Button, IconButtonLink } from "#web/components/blast-ui/Button.tsx";
import { BoltIcon, SwapIcon, TelegramIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { portfolioPath } from "#web/components/blast-ui/portfolio-navigation.ts";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { TextField } from "#web/components/blast-ui/TextField.tsx";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { Change } from "#web/components/blast-ui/blocks/figure/Change.tsx";
import { PayMark } from "#web/components/blast-ui/blocks/trade/PayMark.tsx";
import { compactFigure } from "#web/lib/market-format.ts";
import { SITE_TELEGRAM_URL, SITE_X_URL } from "#web/lib/site.ts";

import { PresaleMark } from "../post/PostMedia";
import { useSoundSwitch } from "../settings/use-sound-switch";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { changeText, DEFAULT_QUICK_AMOUNT, isQuickAmount, quickAmountOf, SLIPPAGE_CHOICES, type QuickBuy, type QuickPay } from "./app-home-model";
import styles from "./AppHome.module.css";

const PAY: Readonly<Record<QuickPay, Readonly<{ symbol: string; decimals: number }>>> = { sui: { symbol: "SUI", decimals: 9 }, usdc: { symbol: "USDC", decimals: 6 } };
/** One-press amounts in each pay coin; any other amount is typed (ours, from the Home board). */
const PRESETS: Readonly<Record<QuickPay, readonly string[]>> = { sui: ["1", "2", "5", "10"], usdc: ["5", "10", "25", "50"] };
/** The dock lists holdings worth at least this much (dust stays in the portfolio). */
const DOCK_MIN_USD = 1;
const DOCK_HOLDINGS = 3;

type QuickProps = Readonly<{ quick: QuickBuy; onChange: (quick: QuickBuy) => void }>;

/** The pay coin's wallet balance, short (`140.1`); null when unknown or signed out. */
function useBalances(): Readonly<Record<QuickPay, string | null>> {
  const balances = useShellPortfolioContext().portfolio?.balances ?? null;
  const of = (pay: QuickPay) => balances ? compactFigure(balances[pay].atoms, PAY[pay].decimals) : null;
  return { sui: of("sui"), usdc: of("usdc") };
}

/** Pay with: each coin's logo over its balance. */
function PayPick({ quick, onChange, stretch = false }: QuickProps & Readonly<{ stretch?: boolean }>) {
  const balances = useBalances();
  return <Segmented
    label="Pay with" onChange={(pay: QuickPay) => onChange({ ...quick, pay, amount: DEFAULT_QUICK_AMOUNT[pay] })} size="sm" stretch={stretch} value={quick.pay}
    options={(["sui", "usdc"] as const).map((pay) => [pay, <span className={styles.payChoice} key={pay}>
      <PayMark pay={pay} size={16} /><span className="num">{balances[pay] ?? PAY[pay].symbol}</span>
      {balances[pay] ? <span className="sr-only"> {PAY[pay].symbol}</span> : null}
    </span>] as const)}
  />;
}

/** The ⚡ amount: one-press presets, a typed amount and slippage; `pay` adds Pay with (the phone sheet, which has no dock). */
function QuickFields({ quick, onChange, pay = false, onDone }: QuickProps & Readonly<{ pay?: boolean; onDone?: () => void }>) {
  const [draft, setDraft] = useState(quick.amount);
  const id = useId();
  const presets = PRESETS[quick.pay];
  const pick = (amount: string) => { setDraft(amount); onChange({ ...quick, amount }); };
  return <div className={styles.quickFields}>
    {pay ? <PayPick onChange={(next) => { setDraft(next.amount); onChange(next); }} quick={quick} stretch /> : null}
    <Segmented
      label="Amount" onChange={pick} size="sm" stretch value={presets.includes(quick.amount) ? quick.amount : ""}
      options={presets.map((amount) => [amount, <span className="num" key={amount}>{amount}</span>] as const)}
    />
    <label className={styles.amountField} htmlFor={id}>
      <span className="sr-only">Amount in {PAY[quick.pay].symbol}</span>
      <BoltIcon className={styles.amountBolt} />
      <TextField
        aria-invalid={!isQuickAmount(quickAmountOf(draft)) || undefined} autoComplete="off" id={id} inputMode="decimal" placeholder="Custom" size="sm" value={draft}
        onChange={(event) => {
          const typed = event.target.value;
          setDraft(typed);
          const next = quickAmountOf(typed);
          if (isQuickAmount(next)) onChange({ ...quick, amount: next });
        }}
      />
      <span aria-hidden="true" className={styles.amountCoin}><PayMark pay={quick.pay} size={16} /></span>
    </label>
    <div className={styles.slippage}>
      <span aria-hidden="true">Slippage</span>
      <Segmented
        label="Slippage" onChange={(slippageBps: number) => onChange({ ...quick, slippageBps })} size="sm" value={quick.slippageBps}
        options={SLIPPAGE_CHOICES.map((bps) => [bps, <span className="num" key={bps}>{bps / 100}%</span>] as const)}
      />
    </div>
    {onDone ? <Button onClick={onDone} size="sm" variant="primary">Done</Button> : null}
  </div>;
}

/** The ⚡ amount every quick buy spends, in its pay coin; it opens a solid popover over the dock. */
function QuickBuyMenu({ quick, onChange }: QuickProps) {
  const [open, setOpen] = useState(false);
  const label = `Quick buy, ${quick.amount} ${PAY[quick.pay].symbol}`;
  return <span className={styles.quickPick}>
    <BoltIcon className={styles.quickBolt} />
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Popover.Trigger render={<Button aria-label={label} className={styles.quickChip} size="chip" title="Quick buy"><span className="num">{quick.amount}</span><PayMark pay={quick.pay} size={14} /></Button>} />
      <PopoverSurface positioner={{ align: "start", side: "top", sideOffset: 10, collisionPadding: 12, className: styles.layer }} popup={{ className: styles.popup }}>
        <Popover.Title className={styles.popupTitle}>Quick buy</Popover.Title>
        <QuickFields onChange={onChange} onDone={() => setOpen(false)} quick={quick} />
      </PopoverSurface>
    </Popover.Root>
  </span>;
}

/**
 * The phone's quick buy: the Profile tab's "Quick buy" opens it (the shell's `openQuickBuy`), as a
 * sheet with Pay with, the amount and slippage.
 */
export function QuickBuySheet({ quick, onChange }: QuickProps) {
  const [open, setOpen] = useState(false);
  const title = useId();
  useShellAction("openQuickBuy", () => setOpen(true));
  return <Sheet labelledBy={title} onRequestClose={() => setOpen(false)} open={open}>
    <SheetClose onClick={() => setOpen(false)} />
    <SheetHeading id={title} title="Quick buy" />
    <QuickFields onChange={onChange} onDone={() => setOpen(false)} pay quick={quick} />
  </Sheet>;
}

/** A holding's move since entry, in percent: value over cost, less one. */
function gainBps(multiple: string | null): number | null {
  if (multiple === null) return null;
  const value = Number(multiple);
  return Number.isFinite(value) ? Math.round((value - 1) * 10_000) : null;
}

/** The trader's three largest holdings worth $1 or more, each with its move since entry; `+N` opens the portfolio. */
function Holdings() {
  const coins = (useShellPortfolioContext().portfolio?.coins ?? []).filter((coin) => Number(coin.value_usd ?? 0) >= DOCK_MIN_USD);
  const more = coins.length - DOCK_HOLDINGS;
  return <ul aria-label="Your coins" className={styles.holdings}>
    {coins.slice(0, DOCK_HOLDINGS).map((coin) => {
      const bps = gainBps(coin.pnl_multiple);
      return <li key={coin.coin_type}>
        <Link className={styles.holding} href={coinPagePath(coin.coin_type)} prefetch={false}>
          <PresaleMark coinType={coin.coin_type} presaleId={coin.presale_id ?? coin.coin_type} size={20} src={coin.icon_url ?? null} />
          <span>{coin.symbol}</span>
          {bps === null ? null : <><span className="sr-only">, since entry </span><Change bps={bps} text={changeText(bps)} /></>}
        </Link>
      </li>;
    })}
    {more > 0 ? <li><Link aria-label={`${more} more in your portfolio`} className={styles.holding} data-more="" href={portfolioPath("coins")} prefetch={false}><span className="num">+{more}</span></Link></li> : null}
  </ul>;
}

/**
 * The desktop dock under Home: your coins at the left; the ⚡ amount, Pay with, Swap, sound and Blast's
 * X and Telegram at the right.
 */
export function QuickBuyDock({ quick, onChange }: QuickProps) {
  const run = useShellActions();
  const setSound = useSoundSwitch();
  return <div className={styles.dockSlot}>
    <footer aria-label="Your coins and quick buy" className={styles.dock}>
      <Holdings />
      <div className={styles.dockEnd}>
        <QuickBuyMenu onChange={onChange} quick={quick} />
        <PayPick onChange={onChange} quick={quick} />
        <Button aria-haspopup="dialog" onClick={() => run("openTrade")} size="sm"><SwapIcon />Swap</Button>
        <div className={styles.dockTools}>
          <AudioMenu onToggle={setSound} />
          <IconButtonLink aria-label="Blast on X (opens in a new tab)" href={SITE_X_URL} rel="noopener noreferrer" size="chip" target="_blank"><XLogo /></IconButtonLink>
          <IconButtonLink aria-label="Blast on Telegram (opens in a new tab)" href={SITE_TELEGRAM_URL} rel="noopener noreferrer" size="chip" target="_blank"><TelegramIcon /></IconButtonLink>
        </div>
      </div>
    </footer>
  </div>;
}
