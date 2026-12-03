"use client";

import { Dialog } from "@base-ui/react/dialog";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { DeltaDir } from "../../../kit/Delta.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { KeyChip } from "../../../kit/KeyChip.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Spinner } from "../../../kit/Spinner.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import { PortfolioSell, type PortfolioSellPct, type PortfolioSellView } from "../portfolio/PortfolioSell.tsx";
import styles from "./DesktopPortfolio.module.css";
import { keyShortcuts } from "./hotkeys.ts";

/** A move as shown, with its update count: a new count flashes the figure green or red once. */
export type DesktopMove = Readonly<{
  /** "$96.40", with no sign: the direction gives it. */
  amount: string;
  dir: DeltaDir;
  /** The update count; its parity replays the flash. 0 or absent: no flash. */
  tick?: number;
  /** Which way the last update went (the flash's colour); `dir` when absent. */
  fx?: DeltaDir;
}>;

/** One coin you hold, for the portfolio sheet. Every figure is already formatted. */
export type DesktopPortfolioCoin = Readonly<{
  key: string;
  symbol: string;
  name: string;
  logo?: string | null;
  tone?: TileTone;
  /** The coin type, so two coins with one ticker get their own tint. */
  toneKey?: string;
  href: string;
  /** "$1.2M"; left out when unknown. */
  marketCap?: string | null;
  /** What it is worth now ("$1,234.50"). */
  value: string;
  /** What you paid ("$800.00"); left out when the cost is unknown. */
  cost?: string | null;
  /** Your gain on it: the amount and the percent ("+54.3%"); null when unknown. */
  gain: (DesktopMove & Readonly<{ pct: string }>) | null;
  /** The one-tap buy: "Quick buy 2 SUI of Stone Cut", in flight, or not possible (no amount, no funds). */
  buy: Readonly<{ label: string; busy?: boolean; disabled?: boolean }>;
  /** Its sell row, while open (Sell pressed). */
  selling?: PortfolioSellView | null;
}>;

export type DesktopPortfolioProps = Readonly<{
  /** The whole portfolio in dollars ("$14,251.95"): the cents show small and grey. */
  total: string;
  /** Today's change; null while unknown (the figure stays out). */
  today: DesktopMove | null;
  /** The key that opens the sheet ("P"). */
  hotkey: string;
  /** Your coins, biggest first; null while they load (one loading row), empty for the empty line. */
  coins: readonly DesktopPortfolioCoin[] | null;
  profileHref: string;
  onDeposit: () => void;
  onWithdraw: () => void;
  onBridge: () => void;
  /** Sell pressed: opens that coin's sell row, or closes it when open. */
  onSell: (key: string) => void;
  onBuy: (key: string) => void;
  /** A preset picked in the open sell row. */
  onSellPct?: (key: string, pct: PortfolioSellPct) => void;
  /** "Sell $X" pressed. */
  onSellGo?: (key: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

function sign(dir: DeltaDir): string {
  return dir === "up" ? "+" : dir === "down" ? "−" : "";
}

function flash(move: DesktopMove): string {
  const dir = move.fx ?? move.dir;
  return move.tick && dir !== "flat" ? `${dir}-${move.tick % 2 ? "a" : "b"}` : "";
}

/** "$14,251.95" → ["$14,251", ".95"]: the board shows the cents small. */
export function splitCents(total: string): readonly [string, string] {
  const cents = /\.\d+$/.exec(total)?.[0] ?? "";
  return [total.slice(0, total.length - cents.length), cents];
}

/** "1 coin", "7 coins". */
export function coinCount(count: number): string {
  return count === 1 ? "1 coin" : `${count} coins`;
}

/**
 * The dock's left side: the portfolio total with today's change (press it, or its key, to raise
 * the portfolio sheet), then Deposit, Withdraw and Bridge. The sheet lists every coin you hold
 * with Sell and a one-tap Buy; it rises from the dock, so `children` is the rest of the dock and
 * the sheet mounts beside it.
 */
export function DesktopPortfolio({ portfolio, children }: Readonly<{ portfolio: DesktopPortfolioProps | null; children: (left: ReactNode) => ReactNode }>) {
  const [own, setOwn] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  if (!portfolio) return <div className={styles.host}>{children(null)}</div>;
  const shown = portfolio.open ?? own;
  const selling = portfolio.coins?.find((coin) => coin.selling);
  const setOpen = (open: boolean, details?: Dialog.Root.ChangeEventDetails) => {
    // Escape closes an open sell row first, then the sheet (the board's order).
    if (!open && details?.reason === "escape-key" && selling) {
      details.cancel();
      portfolio.onSell(selling.key);
      document.querySelector<HTMLElement>(`#pf-sheet [data-pt="${CSS.escape(selling.symbol)}"] .pf-sb`)?.focus();
      return;
    }
    setOwn(open);
    portfolio.onOpenChange?.(open);
  };
  return (
    <div className={styles.host} ref={setHost}>
      <Dialog.Root modal={false} onOpenChange={setOpen} open={shown}>
        {children(<Left portfolio={portfolio} shown={shown} />)}
        <Dialog.Portal container={host}>
          <Sheet portfolio={portfolio} />
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function Left({ portfolio, shown }: Readonly<{ portfolio: DesktopPortfolioProps; shown: boolean }>) {
  const { total, today, hotkey } = portfolio;
  const [whole, cents] = splitCents(total);
  const move = today ? `, ${today.dir === "flat" ? "flat" : today.dir} ${today.amount} today` : "";
  return (
    <div className="pf-l">
      {/* Base UI's dialog trigger carries the board's classes; the kit has no portfolio button. */}
      <Dialog.Trigger aria-keyshortcuts={keyShortcuts(hotkey)} aria-label={`Portfolio ${total}${move}. ${shown ? "Close" : "Open"}`} className="pf-b" id="pf-b">
        <KeyChip placement="above">{hotkey}</KeyChip>
        <span aria-hidden="true" className="num pf-v">{whole}<small>{cents}</small></span>
        {today ? (
          <span aria-hidden="true" className="k-delta num pf-d" data-dir={today.dir} data-fx={flash(today)}>
            {sign(today.dir)}{today.amount} today
          </span>
        ) : null}
        <svg aria-hidden="true" className="pf-chev" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
          <path d="m6 15 6-6 6 6" />
        </svg>
      </Dialog.Trigger>
      <div aria-label="Move funds" className="pf-io" role="group">
        <IconButton aria-label="Deposit" onClick={portfolio.onDeposit} size="xs" title="Deposit" tone="muted">
          <FundsIcon d="M12 4v12M6.5 10.5 12 16l5.5-5.5M5 20h14" />
        </IconButton>
        <IconButton aria-label="Withdraw" onClick={portfolio.onWithdraw} size="xs" title="Withdraw" tone="muted">
          <FundsIcon d="M12 16V4M6.5 9.5 12 4l5.5 5.5M5 20h14" />
        </IconButton>
        <IconButton aria-label="Bridge" onClick={portfolio.onBridge} size="xs" title="Bridge" tone="muted">
          <FundsIcon d="M3 17h18M5 17v-4a7 7 0 0 1 14 0v4M9 17v-3M15 17v-3" />
        </IconButton>
      </div>
    </div>
  );
}

function FundsIcon({ d }: Readonly<{ d: string }>) {
  return (
    <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d={d} />
    </svg>
  );
}

function Sheet({ portfolio }: Readonly<{ portfolio: DesktopPortfolioProps }>) {
  const close = useRef<HTMLButtonElement>(null);
  const { coins } = portfolio;
  return (
    // The board lands on Close when the sheet rises; Base UI hands focus back to the total after.
    <Dialog.Popup className="pf-sheet" id="pf-sheet" initialFocus={close} render={<section />}>
      <div className="pf-hd">
        <Dialog.Title className="pf-h" render={<h2 />}>Portfolio</Dialog.Title>
        <span className="pf-n num">{coins ? coinCount(coins.length) : ""}</span>
        <Link className="pf-all" href={portfolio.profileHref}>
          Profile
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
        </Link>
        <Dialog.Close aria-label="Close portfolio" className="pf-x" ref={close}>
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </Dialog.Close>
      </div>
      <div aria-hidden="true" className="pf-th"><span>Coin</span><span>Value</span><span>Gain</span><span /></div>
      <ul aria-label="Your coins" className="pf-list">
        {coins === null ? (
          <li className={`pf-r ${styles.state}`} role="status">
            <Spinner />
            <span className="vh">Loading your coins</span>
          </li>
        ) : coins.length === 0 ? (
          <li className={`pf-r k-row-sub ${styles.state}`}>No coins yet. Your first buy lands here.</li>
        ) : coins.map((coin) => <Row coin={coin} key={coin.key} portfolio={portfolio} />)}
      </ul>
    </Dialog.Popup>
  );
}

function Row({ coin, portfolio }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps }>) {
  const { gain, selling } = coin;
  const { onSell, onBuy } = portfolio;
  const said = gain ? `, ${gain.dir === "flat" ? "flat" : gain.dir} ${gain.amount}` : "";
  const sell = useRef<HTMLButtonElement>(null);
  const wasBusy = useRef(false);
  // A sale that ends closes the row; focus goes back to its Sell, as the board's does.
  useEffect(() => {
    if (wasBusy.current && !selling?.busy) sell.current?.focus();
    wasBusy.current = selling?.busy ?? false;
  }, [selling?.busy]);
  return (
    <li className="pf-r" data-pt={coin.symbol} data-sell={selling ? "true" : "false"}>
      <div className="pf-row">
        <Link aria-label={`${coin.name}, worth ${coin.value}${said}. Open coin`} className="pf-c" href={coin.href}>
          <Tile decorative src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey ?? coin.symbol} />
          <span aria-hidden="true" className="pf-cn">
            <b>{coin.name}</b>
            <span>${coin.symbol}{coin.marketCap ? ` · ${coin.marketCap}` : ""}</span>
          </span>
        </Link>
        <span aria-hidden="true" className="pf-val num">
          <b>{coin.value}</b>
          {coin.cost ? <span>In {coin.cost}</span> : null}
        </span>
        <span aria-hidden="true" className="pf-g num" data-dir={gain?.dir} data-fx={gain ? flash(gain) : ""}>
          {gain ? <><b>{sign(gain.dir)}{gain.amount}</b><span>{gain.pct}</span></> : null}
        </span>
        <span className={`pf-a ${styles.actions}`}>
          <KitButton aria-expanded={Boolean(selling)} aria-label={`Sell ${coin.name}`} className="pf-sb" onClick={() => onSell(coin.key)} ref={sell} size="xs" variant="line">Sell</KitButton>
          <QuickBuy busy={coin.buy.busy} disabled={coin.buy.disabled} form="desktop" label={coin.buy.label}
            onClick={() => {
              if (!coin.buy.busy) onBuy(coin.key);
            }} />
        </span>
      </div>
      {selling ? (
        <PortfolioSell name={coin.name} onGo={() => portfolio.onSellGo?.(coin.key)} onPct={(pct) => portfolio.onSellPct?.(coin.key, pct)} sell={selling} />
      ) : null}
    </li>
  );
}
