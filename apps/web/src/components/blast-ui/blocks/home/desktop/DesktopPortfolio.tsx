"use client";

import { Dialog } from "@base-ui/react/dialog";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

import { CopyAddress } from "../../../CopyAddress.tsx";
import type { HomeWallet } from "../../../portfolio.ts";
import { ChipGroup } from "../../../kit/Chip.tsx";
import type { DeltaDir } from "../../../kit/Delta.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { WalletIcon } from "../../../kit/icons.tsx";
import { KeyChip } from "../../../kit/KeyChip.tsx";
import { KitButton, KitButtonLink } from "../../../kit/KitButton.tsx";
import { PORTFOLIO_PATH } from "../../../nav.ts";
import { QuickBuy, type QuickBuyTip } from "../../../kit/QuickBuy.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import scrimStyles from "../../../kit/overlay-scrim.module.css";
import { PARTIAL_BALANCE_NOTE } from "../../../account-balance-model.ts";
import { PortfolioSell, type PortfolioSellPct } from "../portfolio/PortfolioSell.tsx";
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
  buy?: Readonly<{ label: string; amount?: string; coin?: PayCoin; busy?: boolean; disabled?: boolean; signs?: boolean; tip?: QuickBuyTip }>;
  sellBusy?: boolean;
  sellOut?: PayCoin;
  sellDisabled?: boolean;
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
  activeWallet?: HomeWallet;
  allWallets?: boolean;
  /** The short version shown in the dock at narrower desktop widths. The sheet stays exact. */
  compactTotal?: string;
  pricedSubtotal?: boolean;
  sellSlippagePct?: number;
  /** Today's change; null while unknown (the figure stays out). */
  today: DesktopMove | null;
  /** Presale funds counted in the total but not in the coin rows. */
  presaleFunds?: string;
  /** The key that opens the sheet ("P"). */
  hotkey: string;
  /** Your coins, biggest first; null while they load (one loading row), empty for the empty line. */
  coins: readonly DesktopPortfolioCoin[] | null;
  /** The group chips over the list; left out when every coin is in one group. */
  tabs?: DesktopPortfolioTabs;
  onDeposit: () => void;
  onWithdraw: () => void;
  onBridge: () => void;
  onSell: (key: string, pct: PortfolioSellPct) => void;
  onBuy: (key: string) => void;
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
  return today ? `, ${today.dir === "flat" ? "flat" : today.dir} ${today.amount} over 24 hours` : "";
}

/**
 * The dock's left side: the portfolio total with today's change (press it, or its key, to raise
 * the portfolio sheet), then Wallet. The sheet lists every coin you hold with Sell and a one-tap
 * Buy; it opens as a modal centred on the window, portalled to the Blast UI root, so `children` is
 * simply the rest of the dock.
 */
export function DesktopPortfolio({ portfolio, onWallet, children }: Readonly<{ portfolio: DesktopPortfolioProps | null; onWallet?: () => void; children: (left: ReactNode) => ReactNode }>) {
  const [own, setOwn] = useState(false);
  const container = usePortalContainer();
  if (!portfolio) {
    return <div className={styles.host}>{children(onWallet ? <div className="pf-l"><WalletButton onPress={onWallet} /></div> : null)}</div>;
  }
  const shown = portfolio.open ?? own;
  const setOpen = (open: boolean) => {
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
          <Dialog.Backdrop className={`k-scrim fixed ${scrimStyles.scrim}`} data-kit="" />
          <Sheet portfolio={portfolio} />
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function Left({ portfolio, shown }: Readonly<{ portfolio: DesktopPortfolioProps; shown: boolean }>) {
  const { total, compactTotal, pricedSubtotal, today, hotkey } = portfolio;
  const [whole, cents] = splitCents(total);
  const short = compactTotal === total ? undefined : compactTotal;
  return (
    <div className="pf-l">
      {/* Base UI's dialog trigger carries the board's classes; the kit has no portfolio button. */}
      <Dialog.Trigger aria-keyshortcuts={keyShortcuts(hotkey)} aria-label={`Portfolio ${total}${todaySaid(today)}. ${shown ? "Close" : "Open"}. ${pricedSubtotal ? PARTIAL_BALANCE_NOTE : ""}`.trimEnd()} className="pf-b" id="pf-b" title={pricedSubtotal ? PARTIAL_BALANCE_NOTE : undefined}>
        <KeyChip placement="above">{hotkey}</KeyChip>
        <span aria-hidden="true" className="num pf-v">
          <span className={short ? styles.dockExact : undefined}>{whole}<small>{cents}</small></span>
          {short ? <span className={styles.dockCompact}>{short}</span> : null}
        </span>
        {today ? (
          <span aria-hidden="true" className="k-delta num pf-d" data-dir={today.dir} data-fx={flash(today)}>
            {sign(today.dir)}{today.amount} 24h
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
      <WalletButton onPress={portfolio.onDeposit} />
    </div>
  );
}

function WalletButton({ onPress }: Readonly<{ onPress: () => void }>) {
  return (
    <div className="pf-io">
      <KitButton icon={<WalletIcon />} onClick={onPress} size="xs" variant="line">Wallet</KitButton>
    </div>
  );
}

/**
 * What the portfolio is worth, at the top of the sheet: the same total and today's move the dock
 * shows, so the sheet never makes you look back at the dock to read them.
 */
function SheetTotal({ portfolio }: Readonly<{ portfolio: DesktopPortfolioProps }>) {
  const { total, today } = portfolio;
  const [whole, cents] = splitCents(total);
  return (
    <div className={styles.sum}>
      <span aria-hidden="true" className="num">
        {whole}<small>{cents}</small>
      </span>
      {today ? (
        <span aria-hidden="true" className={`k-delta num ${styles.today}`} data-dir={today.dir} data-fx={flash(today)}>
          {sign(today.dir)}{today.amount} 24h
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
    <Dialog.Popup className={`k-glass-thick pf-sheet ${styles.sheet}`} id="pf-sheet" initialFocus={close} render={<section />}>
      <div className="pf-hd">
        <Dialog.Title className="vh">Portfolio</Dialog.Title>
        <SheetTotal portfolio={portfolio} />
        {portfolio.pricedSubtotal ? <p className="k-row-sub">{PARTIAL_BALANCE_NOTE}</p> : null}
        {portfolio.presaleFunds ? <p className="k-row-sub">{portfolio.presaleFunds}</p> : null}
        <span className={`pf-n num ${styles.count}`}>{coins ? coinCount(coins.length) : ""}</span>
        <Dialog.Close aria-label="Close portfolio" className="pf-x" ref={close}>
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </Dialog.Close>
      </div>
      {portfolio.activeWallet || portfolio.allWallets ? (
        <div className={styles.walletScope}>
          {portfolio.activeWallet ? <CopyAddress copyLabel="Copy active wallet address" name={portfolio.activeWallet.label} value={portfolio.activeWallet.address} /> : null}
          {portfolio.allWallets ? <KitButtonLink href={PORTFOLIO_PATH} size="xs" variant="text">All wallets</KitButtonLink> : null}
        </div>
      ) : null}
      {tabs ? (
        <ChipGroup aria-label="Which coins to show" className={styles.tabs} num onValueChange={tabs.onValue} value={tabs.value}
          options={tabs.items.map((item) => ({
            value: item.id,
            label: <>{item.label}<small>{item.count}</small></>,
            "aria-label": `${item.label}, ${coinCount(item.count)}`,
          }))} />
      ) : null}
      <div aria-hidden="true" className="pf-th"><span>Coin</span><span>Value</span><span>Gain</span><span /></div>
      <ul aria-busy={coins === null || undefined} aria-label="Your coins" className={`pf-list ${styles.list}${coins === null ? " k-sk-list" : ""}`}>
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
  const holding = coin.value ? `${coin.name}, ${amount}worth ${coin.value}` : `${coin.name}${amount ? `, ${amount.slice(0, -2)}` : ""}, value not known yet`;
  if (gain) return `${holding}, ${gain.dir === "flat" ? "flat" : gain.dir} ${gain.amount} (${gain.pct}).`;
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

/** Your gain, or its word when the reason has one; a gain known to be missing shows nothing (the row speaks the reason). */
function GainCell({ coin, missing }: Readonly<{ coin: DesktopPortfolioCoin; missing: GainMissing }>) {
  const { gain } = coin;
  if (!gain) {
    return (
      <span aria-hidden="true" className="pf-g num" title={missing.note}>
        {missing.text ? <b className={styles.none}>{missing.text}</b> : null}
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
function Actions({ coin, portfolio }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps }>) {
  const { buy } = coin;
  if (!buy) return <span className={`pf-a ${styles.actions}`} />;
  return (
    <span className={`pf-a ${styles.actions}`}>
      <PortfolioSell busy={coin.sellBusy} disabled={coin.sellDisabled} name={coin.name} onSell={(pct) => portfolio.onSell(coin.key, pct)} slippagePct={portfolio.sellSlippagePct} out={coin.sellOut} />
      <QuickBuy amount={buy.amount} busy={buy.busy} coin={buy.coin} disabled={buy.disabled} form="desktop" label={buy.label}
        onClick={() => portfolio.onBuy(coin.key)} signs={buy.signs} tip={buy.tip} />
    </span>
  );
}

function Row({ coin, portfolio }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps }>) {
  const missing = coin.gainMissing ?? {};
  return (
    <li className="pf-r" data-pt={coin.symbol}>
      <div className="pf-row">
        <CoinCell coin={coin} said={rowSaid(coin, missing)} />
        <ValueCell coin={coin} />
        <GainCell coin={coin} missing={missing} />
        <Actions coin={coin} portfolio={portfolio} />
      </div>
    </li>
  );
}
