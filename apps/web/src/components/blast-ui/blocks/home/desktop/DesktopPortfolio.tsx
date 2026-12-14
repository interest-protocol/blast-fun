"use client";

import { useFeedbackReveal } from "../../../feedback-motion.ts";
import { PieIcon } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import clsx from "clsx";
import { Dialog } from "@base-ui/react/dialog";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import Link from "next/link";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { ArrowDownIcon, ArrowUpIcon, BridgeIcon, InfoIcon } from "../../../Icons.tsx";
import type { DeltaDir } from "../../../kit/Delta.tsx";
import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { BackIcon } from "../../../kit/icons-overlay.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { ChevronDownIcon, SwapIcon, WalletIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import { QuickBuy, type QuickBuyTip } from "../../../kit/QuickBuy.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import scrimStyles from "../../../kit/overlay-scrim.module.css";
import { T3 } from "../../../motion-tokens.ts";
import { blastUiRoot } from "../../../use-shell-prefs.ts";
import { useSlideIn } from "../../../use-slide-in.ts";
import { PARTIAL_BALANCE_NOTE } from "../../../account-balance-model.ts";
import { PortfolioSell, type PortfolioSellPct } from "../portfolio/PortfolioSell.tsx";
import type { WalletTab } from "../wallet/wallet-icons.tsx";
import { WALLET_TAB_LABEL } from "../wallet/WalletDialog.tsx";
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

/** One coin you hold, for the portfolio drawer. Every figure is already formatted. */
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
  /** What it is worth now ("$1,234.50"). */
  value: string;
  /** What you paid ("$800.00"); left out when the cost is unknown. */
  cost?: string | null;
  /** How much you hold ("140.1 SUI"), shown under the value when there is no cost to show. */
  amount?: string | null;
  /** Your gain on it: the amount and the percent ("+54.3%"); null when unknown. */
  gain: (DesktopMove & Readonly<{ pct: string }>) | null;
  /**
   * With no gain, what the cell shows instead. `note` says in one line why there is none, as the
   * cell's tooltip and in the row's spoken name. A coin you can trade shows a dash by default; cash
   * (no `buy`) shows nothing, as it has no gain to measure.
   */
  gainMissing?: Readonly<{ text?: string; note?: string }>;
  /**
   * The one-tap buy: "Quick buy 2 SUI of Stone Cut", in flight, or not possible (no amount, no
   * funds). `amount` and `coin` put what it spends on the button, as the board does ("⚡ 5 ⬡").
   * Left out for the wallet's own SUI and USDC: they are cash, so that row swaps instead.
   */
  buy?: Readonly<{ label: string; amount?: string; coin?: PayCoin; busy?: boolean; disabled?: boolean; signs?: boolean; tip?: QuickBuyTip }>;
  sellBusy?: boolean;
  sellOut?: PayCoin;
  sellDisabled?: boolean;
}>;

export type DesktopPortfolioProps = Readonly<{
  /** The whole portfolio in dollars ("$14,251.95"): the cents show small and grey. */
  total: string;
  pricedSubtotal?: boolean;
  sellSlippagePct?: number;
  /** The 24-hour move as a percent ("2.1%"); null while unknown (the figure stays out). */
  today: DesktopMove | null;
  /** The same move in dollars ("$26.41", no sign), for the drawer's headline; null while unknown. */
  todayUsd?: string | null;
  /** Balances are read and the total is $0: the header pill becomes a pink Deposit. */
  empty?: boolean;
  /** Presale funds counted in the total but not in the coin rows. */
  presaleFunds?: string;
  /** The key that opens and closes the drawer ("P"). */
  /** The letter Home's board teaches for this pill; absent on every other page, which teaches none. */
  hotkey?: string;
  /** Cash (SUI, USDC) first, then your coins biggest first; null while they load, empty for the empty line. */
  coins: readonly DesktopPortfolioCoin[] | null;
  /** The money page open inside the drawer (Deposit, Withdraw or Bridge); null shows your coins. */
  page: WalletTab | null;
  /** Opens a money page inside the drawer, or (null) goes back to your coins. */
  onPage: (page: WalletTab | null) => void;
  /**
   * The open page's panel: the wallet's own Deposit, Withdraw or Bridge. `live` is false once Back has
   * been pressed and the page is only sliding out, so the panel stands its work down at the press
   * rather than when it finally goes: a counting Undo must not send on its way out.
   */
  pageBody?: (live: boolean) => ReactNode;
  /** A cash row's Swap, starting from that coin. Left out: cash rows carry no action. */
  onSwap?: (key: string) => void;
  onSell: (key: string, pct: PortfolioSellPct) => void;
  onBuy: (key: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}>;

const SIGN: Readonly<Record<DeltaDir, string>> = { up: "+", down: "−", flat: "" };
const ARROW: Readonly<Record<DeltaDir, string>> = { up: "▲", down: "▼", flat: "" };

function flash(move: DesktopMove): string {
  const dir = move.fx ?? move.dir;
  return move.tick && dir !== "flat" ? `${dir}-${move.tick % 2 ? "a" : "b"}` : "";
}

/** "$14,251.95" → ["$14,251", ".95"]: the board shows the cents small. */
export function splitCents(total: string): readonly [string, string] {
  const cents = /\.\d+$/.exec(total)?.[0] ?? "";
  return [total.slice(0, total.length - cents.length), cents];
}

/** Today's move in words, for a total's spoken name: ", up 2.1% over 24 hours". */
function todaySaid(today: DesktopMove | null, usd?: string | null): string {
  if (!today) return "";
  const dollars = usd ? `${usd}, ` : "";
  return `, ${today.dir === "flat" ? "flat" : today.dir} ${dollars}${today.amount} over 24 hours`;
}

export type DesktopBalanceProps = Readonly<{
  /** Signed in with a known total. Null: still loading (`loading`), or no total to show (Wallet). */
  portfolio: DesktopPortfolioProps | null;
  loading?: boolean;
  /** Opens the wallet dialog: the fallback when there is no total to show. */
  onWallet: () => void;
}>;

/**
 * The header's money pill: the portfolio total with its 24-hour move. Press it, or its key, and the
 * portfolio slides in from the right over a faded page. At $0 it is a pink Deposit instead, the one
 * move a new trader needs. While the total loads, a stand-in of the same width holds its place.
 */
export function DesktopBalance({ portfolio, loading = false, onWallet }: DesktopBalanceProps) {
  const [own, setOwn] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  const container = usePortalContainer();
  const isOpen = Boolean(portfolio && (portfolio.open ?? own));
  useSideDrawerFlag(isOpen);
  const viaDepositRef = usePageReset(isOpen, portfolio?.page ?? null, portfolio?.onPage);
  if (!portfolio) {
    if (loading) return <span aria-hidden="true" className={clsx("k-sk k-sk-visual", styles.pillSkeleton)} data-header-balance="loading" />;
    return (
      <KitButton data-header-balance="wallet" icon={<WalletIcon />} onClick={onWallet} size="sm" variant="line">Wallet</KitButton>
    );
  }
  const shown = portfolio.open ?? own;
  const setOpen = (open: boolean) => {
    setOwn(open);
    portfolio.onOpenChange?.(open);
  };
  // A closed drawer forgets its page once it has slid away, so the next open shows your coins.
  // A Deposit whose open the parent declined must not keep the next open on Deposit.
  const settled = (open: boolean) => {
    if (!open) viaDepositRef.current = false;
    if (!open && portfolio.page) portfolio.onPage(null);
    portfolio.onOpenChangeComplete?.(open);
  };
  // At $0 the pill opens the drawer straight on Deposit.
  const deposit = () => {
    viaDepositRef.current = true;
    portfolio.onPage("deposit");
    setOpen(true);
  };
  return (
    // The drawer portals to the Blast UI root, so it covers the window and not the header.
    <Dialog.Root onOpenChange={setOpen} onOpenChangeComplete={settled} open={shown}>
      {portfolio.empty ? (
        <KitButton aria-expanded={shown} aria-haspopup="dialog" className={styles.deposit} data-header-balance="empty" icon={<ArrowDownIcon />} onClick={deposit} ref={pill} size="sm" variant="primary">
          Deposit
        </KitButton>
      ) : (
        <Dialog.Trigger {...pillName(portfolio, shown)} className={clsx("k-chip num", styles.pill)} data-header-balance="ready" ref={pill}>
          <BalanceFace portfolio={portfolio} />
        </Dialog.Trigger>
      )}
      <Dialog.Portal container={container}>
        <Dialog.Backdrop className={clsx("k-scrim fixed", scrimStyles.scrim)} data-kit="" />
        <Drawer finalFocus={pill} onClose={() => setOpen(false)} portfolio={portfolio} />
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * While the drawer is open the Blast UI root carries `data-side-drawer`, so the toast dock
 * (KitToast.module.css) centres receipts in the room left of the drawer: a sale's result never lands under it.
 */
function useSideDrawerFlag(open: boolean): void {
  useEffect(() => {
    if (!open) return undefined;
    const root = blastUiRoot();
    root?.setAttribute("data-side-drawer", "");
    return () => root?.removeAttribute("data-side-drawer");
  }, [open]);
}

/**
 * Every open starts on your coins, unless the $0 Deposit pill sent it to Deposit. A reopen during the exit's
 * slide never reaches `settled`, so the open itself drops a left-over page.
 * Returns the flag the $0 Deposit pill sets so its own open keeps Deposit.
 */
function usePageReset(open: boolean, page: WalletTab | null, onPage: ((next: WalletTab | null) => void) | undefined): React.RefObject<boolean> {
  const viaDepositRef = useRef(false);
  const was = useRef(open);
  const latest = useRef({ page, onPage });
  useLayoutEffect(() => {
    latest.current = { page, onPage };
  });
  useLayoutEffect(() => {
    if (open && !was.current && !viaDepositRef.current && latest.current.page) latest.current.onPage?.(null);
    if (open) viaDepositRef.current = false;
    was.current = open;
  }, [open]);
  return viaDepositRef;
}

function pillName(portfolio: DesktopPortfolioProps, shown: boolean) {
  // No `title`: the browser's own tooltip put the unpriced-assets warning under the cursor on every
  // hover of a button pressed many times a session. The warning lives on the total inside (Jose, 2026-12-11).
  const { total, today, todayUsd, hotkey, pricedSubtotal } = portfolio;
  return {
    "aria-keyshortcuts": hotkey ? keyShortcuts(hotkey) : undefined,
    "aria-label": `Portfolio ${total}${todaySaid(today, todayUsd)}. ${shown ? "Close" : "Open"}. ${pricedSubtotal ? PARTIAL_BALANCE_NOTE : ""}`.trimEnd(),
  };
}

/**
 * The pill's figures: the total with small grey cents, then the 24-hour move, each dropped in turn as the
 * header narrows. Below a dollar the cents are the balance, so they stay.
 */
function BalanceFace({ portfolio }: Readonly<{ portfolio: DesktopPortfolioProps }>) {
  const { total, today } = portfolio;
  const [whole, cents] = splitCents(total);
  const amount = useRef<HTMLSpanElement>(null);
  useFeedbackReveal(whole, amount);
  return (
    <>
      <span ref={amount} aria-hidden="true" className={styles.total} data-total="">{whole}<small className={styles.cents} data-keep={/[1-9]/.test(whole) ? undefined : ""}>{cents}</small></span>
      {today ? (
        <span aria-hidden="true" className={clsx("k-delta num", styles.move)} data-dir={today.dir} data-fx={flash(today)}>
          {ARROW[today.dir]} {today.amount}
        </span>
      ) : null}
      <ChevronDownIcon className={styles.caret} />
    </>
  );
}

/** The drawer's headline: the total, big, and the 24-hour move in dollars and percent. */
function Hero({ portfolio }: Readonly<{ portfolio: DesktopPortfolioProps }>) {
  const { total, today, todayUsd } = portfolio;
  const [whole, cents] = splitCents(total);
  return (
    <div className={styles.hero}>
      <span className={styles.bigRow}>
        <span aria-hidden="true" className={clsx("num", styles.big)}>{whole}<small>{cents}</small></span>
        {portfolio.pricedSubtotal ? <PartialMark /> : null}
      </span>
      {today ? (
        <span aria-hidden="true" className={clsx("k-delta num", styles.today)} data-dir={today.dir} data-fx={flash(today)}>
          {ARROW[today.dir]} {todayUsd ? `${SIGN[today.dir]}${todayUsd} · ` : ""}{today.amount} 24h
        </span>
      ) : null}
      <span className="vh">{`Worth ${total}${todaySaid(today, todayUsd)}.${portfolio.pricedSubtotal ? ` ${PARTIAL_BALANCE_NOTE}` : ""}`}</span>
    </div>
  );
}

/**
 * The total's warning, as a mark beside it: some coins have no price, so they are not in the figure.
 * It was a sentence under the total, which read as part of the headline and stayed there for good; a
 * mark says the same thing to anyone who wonders, and the rows it is about say "No price" themselves
 * (Jose, 2026-12-11). A button, so the words are a keyboard stop and a press holds them open: the
 * tip's own answer to a press is to close, which on a touch screen is the whole of the interaction.
 * The hero already says the sentence to a screen reader, so the button's name is the short one.
 */
function PartialMark() {
  const [open, setOpen] = useState(false);
  return (
    <HoverTip onOpenChange={(next, why) => setOpen(why.reason === "trigger-press" ? !open : next)} open={open} say={PARTIAL_BALANCE_NOTE}>
      <IconButton aria-label="What this total leaves out" className={styles.mark} size="xs"><InfoIcon /></IconButton>
    </HoverTip>
  );
}

const IO_ICON: Readonly<Record<WalletTab, ReactNode>> = { deposit: <ArrowDownIcon />, withdraw: <ArrowUpIcon />, bridge: <BridgeIcon /> };
/* The same three icons and words as the buttons on the drawer's home, so the head reads as one control. */
const PAGES: readonly Readonly<{ value: WalletTab; label: string; icon: ReactNode; id: string; "aria-controls": string }>[] = [
  { value: "deposit", label: WALLET_TAB_LABEL.deposit, icon: IO_ICON.deposit, id: "pf-tab-deposit", "aria-controls": "pf-panel" },
  { value: "withdraw", label: WALLET_TAB_LABEL.withdraw, icon: IO_ICON.withdraw, id: "pf-tab-withdraw", "aria-controls": "pf-panel" },
  { value: "bridge", label: WALLET_TAB_LABEL.bridge, icon: IO_ICON.bridge, id: "pf-tab-bridge", "aria-controls": "pf-panel" },
];

const typing = (target: HTMLElement) =>
  /^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable || Boolean(target.closest('[role="textbox"],[role="combobox"],[role="searchbox"]'));

const pickedTab = (root: HTMLElement | null) => root?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? null;

/**
 * Focus follows the page: opening one lands on its picked tab, and the back arrow returns to the drawer
 * button that opened the page, even after a switch of tabs on the way. `preventScroll`: the page is still
 * off to the right when its tab takes focus, and scrolling to it would cancel the slide.
 */
function usePageFocus(root: React.RefObject<HTMLElement | null>, page: WalletTab | null) {
  const from = useRef<WalletTab | null>(page);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (page) {
      if (from.current === null) from.current = page;
      pickedTab(root.current)?.focus({ preventScroll: true });
      return;
    }
    root.current?.querySelector<HTMLElement>(`[data-pf-io="${from.current ?? "deposit"}"]`)?.focus({ preventScroll: true });
    from.current = null;
  }, [page, root]);
}

/**
 * Going back keeps the page's live panel until its slide has ended, then drops it: `shown` is null from the
 * press. Any page opened on the way keeps the panel and turns the slide around.
 */
function usePageExit(page: WalletTab | null, onPage: DesktopPortfolioProps["onPage"]) {
  const [leaving, setLeaving] = useState(false);
  if (leaving && !page) setLeaving(false);
  const drop = useEffectEvent(() => onPage(null));
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(drop, T3);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  const go = (next: WalletTab | null) => {
    setLeaving(next === null && page !== null);
    if (next) onPage(next);
  };
  return { shown: leaving ? null : page, onPage: go };
}

function Drawer({ portfolio, finalFocus, onClose }: Readonly<{ portfolio: DesktopPortfolioProps; finalFocus: React.RefObject<HTMLButtonElement | null>; onClose: () => void }>) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const { hotkey, page } = portfolio;
  const { shown, onPage } = usePageExit(page, portfolio.onPage);
  usePageFocus(root, shown);
  // The key that opened the drawer closes it too; Home's own keys stay quiet while a dialog is open.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!hotkey || event.ctrlKey || event.metaKey || event.altKey || event.key.toUpperCase() !== hotkey.toUpperCase()) return;
    if (event.target instanceof HTMLElement && typing(event.target)) return;
    event.preventDefault();
    onClose();
  };
  // A cash row's Swap opens its own dialog: the drawer steps aside first, so one panel is open at a time,
  // and leaves focus in the swap instead of pulling it back to the pill when its exit ends.
  const swapped = useRef(false);
  const { onSwap } = portfolio;
  const swap = onSwap && ((key: string) => {
    swapped.current = true;
    onClose();
    onSwap(key);
  });
  const returnFocus = () => (swapped.current ? false : finalFocus.current);
  // The coins and the money page are two layers that only trade places: the coins keep their scroll, the
  // close button never moves, and a press partway through a slide turns it around where it is.
  return (
    <Dialog.Popup className={clsx("k-glass-thick", styles.drawer)} finalFocus={returnFocus} id="pf-sheet" initialFocus={() => (shown ? pickedTab(root.current) : close.current)} onKeyDown={onKeyDown} ref={root} render={<section />}>
      <Dialog.Title className="vh">{shown ? WALLET_TAB_LABEL[shown] : "Portfolio"}</Dialog.Title>
      <Dialog.Close aria-label="Close portfolio" className={clsx("pf-x", styles.close)} ref={close}>
        <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </Dialog.Close>
      <div className={styles.coins} data-behind={shown ? "" : undefined} inert={Boolean(shown)}>
        <DrawerCoins onPage={onPage} onSwap={swap} portfolio={portfolio} />
      </div>
      <div className={styles.page} data-open={shown ? "" : undefined} data-pf-page={page ?? undefined} inert={!shown}>
        {page ? <DrawerPage body={portfolio.pageBody} live={shown !== null} onPage={onPage} page={page} /> : null}
      </div>
    </Dialog.Popup>
  );
}

/** A money page inside the drawer: back to your coins beside the three pages as tabs, which name it, then its panel. */
function DrawerPage({ page, body, live, onPage }: Readonly<{ page: WalletTab; body: DesktopPortfolioProps["pageBody"]; live: boolean; onPage: (page: WalletTab | null) => void }>) {
  const panel = useRef<HTMLDivElement>(null);
  useSlideIn(panel, PAGES.findIndex((each) => each.value === page));
  return (
    <>
      <div className={styles.pageHead}>
        <IconButton aria-label="Back to your coins" onClick={() => onPage(null)} square tone="raised"><BackIcon weight="bold" /></IconButton>
        <SegTabs aria-label="Move money" className={styles.pageTabs} items={PAGES} onValueChange={onPage} value={page} />
      </div>
      <div aria-labelledby={`pf-tab-${page}`} className={clsx("ws-pn", styles.pageBody)} id="pf-panel" ref={panel} role="tabpanel">
        {body?.(live)}
      </div>
    </>
  );
}

/** The drawer's home: the total, the money buttons, then your coins. */
function DrawerCoins({ portfolio, onPage, onSwap }: Readonly<{ portfolio: DesktopPortfolioProps; onPage: (page: WalletTab) => void; onSwap?: (key: string) => void }>) {
  const { coins } = portfolio;
  const firstHeld = coins?.findIndex((coin) => coin.buy) ?? -1;
  return (
    <>
      <div className={styles.head}><Hero portfolio={portfolio} /></div>
      {portfolio.presaleFunds ? <p className={clsx("k-row-sub", styles.note)}>{portfolio.presaleFunds}</p> : null}
      <div className={styles.io}>
        {PAGES.map((each) => (
          <KitButton data-pf-io={each.value} icon={IO_ICON[each.value]} key={each.value} onClick={() => onPage(each.value)} size="md" variant="line">{each.label}</KitButton>
        ))}
      </div>
      <div aria-hidden="true" className={clsx("pf-th", styles.th)}><span>Coin</span><span>Value</span><span>Gain</span><span /></div>
      <CoinList coins={coins} firstHeld={firstHeld} onSwap={onSwap} portfolio={portfolio} />
    </>
  );
}

function CoinList({ coins, firstHeld, onSwap, portfolio }: Readonly<{ coins: DesktopPortfolioProps["coins"]; firstHeld: number; onSwap?: (key: string) => void; portfolio: DesktopPortfolioProps }>) {
  let body: ReactNode;
  if (coins === null) body = <SkeletonCoins />;
  else if (coins.length === 0) body = <li><EmptyState compact icon={<PieIcon />} title="No coins in this wallet">
    Your first buy lands here.
  </EmptyState></li>;
  else body = coins.map((coin, index) => <Row coin={coin} gap={index > 0 && index === firstHeld} key={coin.key} onSwap={onSwap} portfolio={portfolio} />);
  return (
    <ul aria-busy={coins === null || undefined} aria-label="Your coins" className={clsx("pf-list", styles.list, coins === null ? "k-sk-list" : "")}>
      {body}
    </ul>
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
          <div className={clsx("pf-row", styles.row)}>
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

/**
 * The coin's face: its tile, its ticker and its name, a link to its page when it has one (cash does
 * not). The ticker leads, as it does on every other list in the app and in Withdraw, where the same
 * holding used to lead with its name (Jose, 2026-12-11).
 */
function CoinCell({ coin, said }: Readonly<{ coin: DesktopPortfolioCoin; said: string }>) {
  const face = (
    <>
      <Tile decorative src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey ?? coin.symbol} />
      <span aria-hidden="true" className="pf-cn">
        <b>{coin.symbol}</b>
        {coin.name && coin.name.toLowerCase() !== coin.symbol.toLowerCase() ? <span className={styles.coinName}>{coin.name}</span> : null}
      </span>
    </>
  );
  if (coin.href) return <Link aria-label={`${said} Open coin`} className="pf-c" href={coin.href}>{face}</Link>;
  return <span className="pf-c">{face}<span className="vh">{said}</span></span>;
}

/**
 * What it is worth, over what it cost you, or over how much of it you hold when the cost is unknown.
 * A coin with no price says so in place of the figure, so the warning on the total points at the
 * rows it is about instead of leaving the trader to find them.
 */
function ValueCell({ coin }: Readonly<{ coin: DesktopPortfolioCoin }>) {
  const under = coin.cost ? `Cost ${coin.cost}` : coin.amount;
  return (
    <span aria-hidden="true" className="pf-val num">
      {coin.value ? <b>{coin.value}</b> : <b className={styles.none}>No price</b>}
      {under ? <span>{under}</span> : null}
    </span>
  );
}

/**
 * Your gain; with none, a dash and, under the cursor, the one line that says why. Every row without
 * a gain shows the dash, cash included: a blank cell on SUI beside a dash on a meme coin read as two
 * different states when both mean the same thing (Jose, 2026-12-11). The row already speaks the
 * reason, so the tip is for the eyes.
 */
function GainCell({ coin, missing }: Readonly<{ coin: DesktopPortfolioCoin; missing: GainMissing }>) {
  const { gain } = coin;
  if (!gain) {
    const cell = (
      <span className={clsx("pf-g num", styles.noGain)}>
        <b aria-hidden="true" className={styles.none}>{missing.text ?? "—"}</b>
      </span>
    );
    return missing.note ? <HoverTip say={missing.note}>{cell}</HoverTip> : cell;
  }
  return (
    <span aria-hidden="true" className="pf-g num" data-dir={gain.dir} data-fx={flash(gain)}>
      <b>{SIGN[gain.dir]}{gain.amount}</b><span>{gain.pct}</span>
    </span>
  );
}

/** Sell and the one-tap buy; cash swaps instead. */
function Actions({ coin, portfolio, onSwap }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps; onSwap?: (key: string) => void }>) {
  const { buy } = coin;
  if (!buy) {
    return (
      <span className={clsx("pf-a", styles.actions)}>
        {onSwap ? <KitButton aria-haspopup="dialog" aria-label={`Swap ${coin.symbol}`} icon={<SwapIcon />} onClick={() => onSwap(coin.key)} size="xs" variant="line">Swap</KitButton> : null}
      </span>
    );
  }
  return (
    <span className={clsx("pf-a", styles.actions)}>
      <PortfolioSell busy={coin.sellBusy} disabled={coin.sellDisabled} name={coin.name} onSell={(pct) => portfolio.onSell(coin.key, pct)} slippagePct={portfolio.sellSlippagePct} out={coin.sellOut} />
      <QuickBuy amount={buy.amount} busy={buy.busy} coin={buy.coin} disabled={buy.disabled} form="desktop" label={buy.label}
        onClick={() => portfolio.onBuy(coin.key)} signs={buy.signs} tip={buy.tip} />
    </span>
  );
}

function Row({ coin, portfolio, gap, onSwap }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps; gap: boolean; onSwap?: (key: string) => void }>) {
  const missing = coin.gainMissing ?? {};
  return (
    <li className={clsx("pf-r", gap ? styles.gap : "")} data-pt={coin.symbol}>
      <div className={clsx("pf-row", styles.row)}>
        <CoinCell coin={coin} said={rowSaid(coin, missing)} />
        <ValueCell coin={coin} />
        <GainCell coin={coin} missing={missing} />
        <Actions coin={coin} onSwap={onSwap} portfolio={portfolio} />
      </div>
    </li>
  );
}
