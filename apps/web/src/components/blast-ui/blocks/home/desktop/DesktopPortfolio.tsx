"use client";

import { Dialog } from "@base-ui/react/dialog";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { ChipGroup } from "../../../kit/Chip.tsx";
import type { DeltaDir } from "../../../kit/Delta.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { WalletIcon } from "../../../kit/icons.tsx";
import { KeyChip } from "../../../kit/KeyChip.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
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

/** The one glyph for a figure that is not known, as the board draws it. */
const NO_FIGURE = "—";

/** One coin you hold, for the portfolio sheet. Every figure is already formatted. */
export type DesktopPortfolioCoin = Readonly<{
  key: string;
  symbol: string;
  name: string;
  logo?: string | null;
  tone?: TileTone;
  /** The coin type, so two coins with one ticker get their own tint. */
  toneKey?: string;
  /** Its coin page. Left out for the wallet's own SUI and USDC: cash has no coin page to open. */
  href?: string;
  /** "$1.2M"; left out when unknown. */
  marketCap?: string | null;
  /** What it is worth now ("$1,234.50"). */
  value: string;
  /** What you paid ("$800.00"); left out when the cost is unknown. */
  cost?: string | null;
  /** How much you hold ("140.10 SUI"), shown under the value when there is no cost to show. */
  amount?: string | null;
  /** Your gain on it: the amount and the percent ("+54.3%"); null when unknown. */
  gain: (DesktopMove & Readonly<{ pct: string }>) | null;
  /**
   * With no gain, what the cell shows instead: never a blank cell. `note` says in one line why
   * there is none, as the cell's tooltip and in the row's spoken name. Defaults to a plain dash.
   */
  gainMissing?: Readonly<{ text?: string; note?: string }>;
  /**
   * The one-tap buy: "Quick buy 2 SUI of Stone Cut", in flight, or not possible (no amount, no
   * funds). `amount` and `coin` put what it spends on the button, as the board does ("⚡ 5 ⬡").
   * Left out for the wallet's own SUI and USDC: they are cash, so that row sells and buys nothing.
   */
  buy?: Readonly<{ label: string; amount?: string; coin?: PayCoin; busy?: boolean; disabled?: boolean }>;
  /** Its sell row, while open (Sell pressed). */
  selling?: PortfolioSellView | null;
}>;

/**
 * The sheet's coin groups (All, Ecosystem, Memes, Stables): one press narrows a long list. The
 * owner filters `coins` to the picked group, so the sheet shows what the chips say it will.
 */
export type DesktopPortfolioTabs = Readonly<{
  items: readonly Readonly<{ id: string; label: string; count: number }>[];
  value: string;
  onValue: (id: string) => void;
}>;

export type DesktopPortfolioProps = Readonly<{
  /** The whole portfolio in dollars ("$14,251.95"): the cents show small and grey. */
  total: string;
  /** The short version shown in the dock at narrower desktop widths. The sheet stays exact. */
  compactTotal?: string;
  /** Today's change; null while unknown (the figure stays out). */
  today: DesktopMove | null;
  /**
   * Some of what you hold has no price, so the total is a subtotal: the dock and the sheet say
   * " · Partial" after it and explain which assets were excluded. Absent when the total is complete.
   */
  partial?: string;
  /** Presale funds counted in the total but not in the coin rows. */
  presaleFunds?: string;
  /** The key that opens the sheet ("P"). */
  hotkey: string;
  /** Your coins, biggest first; null while they load (one loading row), empty for the empty line. */
  coins: readonly DesktopPortfolioCoin[] | null;
  /** The group chips over the list; left out when every coin is in one group. */
  tabs?: DesktopPortfolioTabs;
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
  onOpenChangeComplete?: (open: boolean) => void;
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

/** Today's move in words, for a total's spoken name: ", up $96.40 today". */
function todaySaid(today: DesktopMove | null): string {
  return today ? `, ${today.dir === "flat" ? "flat" : today.dir} ${today.amount} today` : "";
}

/**
 * The dock's left side: the portfolio total with today's change (press it, or its key, to raise
 * the portfolio sheet), then Wallet. The sheet lists every coin you hold with Sell and a one-tap
 * Buy; it opens as a modal centred on the window, portalled to the Blast UI root, so `children` is
 * simply the rest of the dock.
 */
export function DesktopPortfolio({ portfolio, children }: Readonly<{ portfolio: DesktopPortfolioProps | null; children: (left: ReactNode) => ReactNode }>) {
  const [own, setOwn] = useState(false);
  const container = usePortalContainer();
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
    <div className={styles.host}>
      {/*
        * A real modal: centred on the window with the scrim behind it, as every other panel Home
        * opens is. It portals to the Blast UI root rather than to the dock, because the dock's
        * glass is a backdrop-filter and that makes a containing block, which a fixed child would
        * centre itself on instead of the window.
        */}
      <Dialog.Root onOpenChange={setOpen} onOpenChangeComplete={portfolio.onOpenChangeComplete} open={shown}>
        {children(<Left portfolio={portfolio} shown={shown} />)}
        <Dialog.Portal container={container}>
          <Dialog.Backdrop className="k-scrim fixed" data-kit="" />
          <Sheet portfolio={portfolio} />
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function Left({ portfolio, shown }: Readonly<{ portfolio: DesktopPortfolioProps; shown: boolean }>) {
  const { total, compactTotal, today, hotkey, partial } = portfolio;
  const [whole, cents] = splitCents(total);
  const short = compactTotal === total ? undefined : compactTotal;
  return (
    <div className="pf-l">
      {/* Base UI's dialog trigger carries the board's classes; the kit has no portfolio button. */}
      <Dialog.Trigger aria-keyshortcuts={keyShortcuts(hotkey)} aria-label={`Portfolio ${total}${todaySaid(today)}.${partial ? ` ${partial}` : ""} ${shown ? "Close" : "Open"}`} className="pf-b" id="pf-b">
        <KeyChip placement="above">{hotkey}</KeyChip>
        <span aria-hidden="true" className="num pf-v">
          <span className={short ? styles.dockExact : undefined}>{whole}<small>{cents}</small></span>
          {short ? <span className={styles.dockCompact}>{short}</span> : null}
          {partial ? <small className={styles.partial}> · Partial</small> : null}
        </span>
        {today ? (
          <span aria-hidden="true" className="k-delta num pf-d" data-dir={today.dir} data-fx={flash(today)}>
            {sign(today.dir)}{today.amount} today
          </span>
        ) : null}
        <svg aria-hidden="true" className="pf-chev" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
          <path d="m6 15 6-6 6 6" />
        </svg>
      </Dialog.Trigger>
      {/*
        * One way in to moving money. The wallet dialog already carries Deposit, Withdraw and Bridge
        * as its own tabs, so three controls in the dock were three doors into one room: nothing is
        * lost by opening it once, at the tab people want most. The three bare arrows also asked the
        * reader to work out from an arrow's direction whether money was coming in or going out, and
        * the bridge has no direction to read at all; one word says it instead.
        */}
      <div className="pf-io">
        <KitButton icon={<WalletIcon />} onClick={portfolio.onDeposit} size="xs" variant="line">
          Wallet
        </KitButton>
      </div>
    </div>
  );
}

/**
 * What the portfolio is worth, at the top of the sheet: the same total and today's move the dock
 * shows, so the sheet never makes you look back at the dock to read them.
 */
function SheetTotal({ portfolio }: Readonly<{ portfolio: DesktopPortfolioProps }>) {
  const { total, today, partial } = portfolio;
  const [whole, cents] = splitCents(total);
  return (
    <div className={styles.sum}>
      <span aria-hidden="true" className="num">
        {whole}<small>{cents}</small>
        {partial ? <small className={styles.partial}> · Partial</small> : null}
      </span>
      {today ? (
        <span aria-hidden="true" className={`k-delta num ${styles.today}`} data-dir={today.dir} data-fx={flash(today)}>
          {sign(today.dir)}{today.amount} today
        </span>
      ) : null}
      <span className="vh">{`Worth ${total}${todaySaid(today)}.`}</span>
    </div>
  );
}

function Sheet({ portfolio }: Readonly<{ portfolio: DesktopPortfolioProps }>) {
  const close = useRef<HTMLButtonElement>(null);
  const { coins, tabs } = portfolio;
  return (
    // The board lands on Close when the sheet rises; Base UI hands focus back to the total after.
    <Dialog.Popup className="pf-sheet" id="pf-sheet" initialFocus={close} render={<section />}>
      <div className="pf-hd">
        <Dialog.Title className="pf-h" render={<h2 />}>Portfolio</Dialog.Title>
        <SheetTotal portfolio={portfolio} />
        {portfolio.presaleFunds ? <p className="k-row-sub">{portfolio.presaleFunds}</p> : null}
        <span className={`pf-n num ${styles.count}`}>{coins ? coinCount(coins.length) : ""}</span>
        <Link className="pf-all" href={portfolio.profileHref}>
          Profile
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
        </Link>
        <Dialog.Close aria-label="Close portfolio" className="pf-x" ref={close}>
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </Dialog.Close>
      </div>
      {portfolio.partial ? <p className={`k-row-sub ${styles.partialNote}`}>{portfolio.partial}</p> : null}
      {tabs ? (
        <ChipGroup aria-label="Which coins to show" className={styles.tabs} num onValueChange={tabs.onValue} value={tabs.value}
          options={tabs.items.map((item) => ({
            value: item.id,
            label: <>{item.label}<small>{item.count}</small></>,
            "aria-label": `${item.label}, ${coinCount(item.count)}`,
          }))} />
      ) : null}
      <div aria-hidden="true" className="pf-th"><span>Coin</span><span>Value</span><span>Gain</span><span /></div>
      <ul aria-busy={coins === null || undefined} aria-label="Your coins" className={`pf-list${coins === null ? " k-sk-list" : ""}`}>
        {coins === null ? (
          <SkeletonCoins />
        ) : coins.length === 0 ? (
          <li className={`pf-r k-row-sub ${styles.state}`}>No coins yet. Your first buy lands here.</li>
        ) : coins.map((coin) => <Row coin={coin} key={coin.key} portfolio={portfolio} />)}
      </ul>
    </Dialog.Popup>
  );
}

/**
 * The coin list before it arrives. Each bar sits in `.pf-row`'s own grid cell, so a stand-in row is
 * the same 60px as a real one and the coins land exactly where the bars stood. The list carries the
 * breathing (`k-sk-list`), so a screenful is one animation rather than one per row.
 */
function SkeletonCoins({ count = 3 }: Readonly<{ count?: number }>) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <li aria-hidden="true" className="pf-r k-sk-visual" key={index}>
          <div className="pf-row">
            <span className="pf-c"><span className="k-sk k-sk-tile" /><span className="k-sk k-sk-l1" /></span>
            <span className="k-sk k-sk-fig" />
            <span className="k-sk k-sk-fig" />
            <span />
          </div>
        </li>
      ))}
    </>
  );
}

/** Everything the row says about one coin: what it is, what it is worth, and its gain or why there is none. */
function rowSaid(coin: DesktopPortfolioCoin, missing: GainMissing): string {
  const { gain } = coin;
  const amount = !coin.cost && coin.amount ? `${coin.amount}, ` : "";
  const holding = `${coin.name}, ${amount}worth ${coin.value}`;
  if (gain) return `${holding}, ${gain.dir === "flat" ? "flat" : gain.dir} ${gain.amount}.`;
  return `${holding}.${missing.note ? ` ${missing.note}` : ""}`;
}

type GainMissing = NonNullable<DesktopPortfolioCoin["gainMissing"]>;

/** The coin's face: its tile and name, a link to its page when it has one (cash does not). */
function CoinCell({ coin, said }: Readonly<{ coin: DesktopPortfolioCoin; said: string }>) {
  const face = (
    <>
      <Tile decorative src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey ?? coin.symbol} />
      <span aria-hidden="true" className="pf-cn">
        <b>{coin.name}</b>
        <span>{coin.symbol}{coin.marketCap ? ` · ${coin.marketCap}` : ""}</span>
      </span>
    </>
  );
  if (coin.href) return <Link aria-label={`${said} Open coin`} className="pf-c" href={coin.href}>{face}</Link>;
  return <span className="pf-c">{face}<span className="vh">{said}</span></span>;
}

/** What it is worth, over what it cost you, or over how much of it you hold when the cost is unknown. */
function ValueCell({ coin }: Readonly<{ coin: DesktopPortfolioCoin }>) {
  const under = coin.cost ? `In ${coin.cost}` : coin.amount;
  return (
    <span aria-hidden="true" className="pf-val num">
      <b>{coin.value}</b>
      {under ? <span>{under}</span> : null}
    </span>
  );
}

/** Your gain, or the dash that stands in for it with the reason as its tooltip. */
function GainCell({ coin, missing }: Readonly<{ coin: DesktopPortfolioCoin; missing: GainMissing }>) {
  const { gain } = coin;
  if (!gain) {
    return (
      <span aria-hidden="true" className="pf-g num" title={missing.note}>
        <b className={styles.none}>{missing.text ?? NO_FIGURE}</b>
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="pf-g num" data-dir={gain.dir} data-fx={flash(gain)}>
      <b>{sign(gain.dir)}{gain.amount}</b><span>{gain.pct}</span>
    </span>
  );
}

/** Sell and the one-tap buy. Cash carries neither, and its cell keeps the column's width. */
function Actions({ coin, portfolio, sell }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps; sell: RefObject<HTMLButtonElement | null> }>) {
  const { buy, selling } = coin;
  if (!buy) return <span className={`pf-a ${styles.actions}`} />;
  return (
    <span className={`pf-a ${styles.actions}`}>
      <KitButton aria-expanded={Boolean(selling)} aria-label={`Sell ${coin.name}`} className="pf-sb" onClick={() => portfolio.onSell(coin.key)} ref={sell} size="xs" variant="line">Sell</KitButton>
      <QuickBuy amount={buy.amount} busy={buy.busy} coin={buy.coin} disabled={buy.disabled} form="desktop" label={buy.label}
        onClick={() => {
          if (!buy.busy) portfolio.onBuy(coin.key);
        }} />
    </span>
  );
}

function Row({ coin, portfolio }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps }>) {
  const { selling } = coin;
  const missing = coin.gainMissing ?? {};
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
        <CoinCell coin={coin} said={rowSaid(coin, missing)} />
        <ValueCell coin={coin} />
        <GainCell coin={coin} missing={missing} />
        <Actions coin={coin} portfolio={portfolio} sell={sell} />
      </div>
      {selling ? (
        <PortfolioSell name={coin.name} onGo={() => portfolio.onSellGo?.(coin.key)} onPct={(pct) => portfolio.onSellPct?.(coin.key, pct)} sell={selling} />
      ) : null}
    </li>
  );
}
