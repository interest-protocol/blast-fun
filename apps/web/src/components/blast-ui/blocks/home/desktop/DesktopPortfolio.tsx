"use client";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { useFeedbackReveal } from "../../../feedback-motion.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import clsx from "clsx";
import { Dialog } from "@base-ui/react/dialog";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { AmountFit } from "../../../AmountFit.tsx";
import { ArrowDownIcon, ArrowUpIcon, BridgeIcon, PanelRightIcon, PieIcon } from "../../../Icons.tsx";
import type { DeltaDir } from "../../../kit/Delta.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { Chip } from "../../../kit/Chip.tsx";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { SwapIcon } from "../../../kit/icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import { QuickBuy, type QuickBuyTip } from "../../../kit/QuickBuy.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import toolbar from "../../../kit/Toolbar.module.css";
import scrimStyles from "../../../kit/overlay-scrim.module.css";
import { T3 } from "../../../motion-tokens.ts";
import { BackButton } from "../../../PageBack.tsx";
import type { PhoneWallet } from "../phone/PhoneHeader.tsx";
import { walletLabel } from "../phone/wallet-label.ts";
import { UNAVAILABLE_NOTE, UNAVAILABLE_USD, UNPRICED_NOTE } from "../../../portfolio.ts";
import { blastUiRoot } from "../../../use-shell-prefs.ts";
import { useRankMotion } from "../../../use-rank-motion.ts";
import { useSlideIn } from "../../../use-slide-in.ts";
import { PortfolioSell, type PortfolioSellPct } from "../portfolio/PortfolioSell.tsx";
import type { WalletTab } from "../wallet/wallet-icons.tsx";
import { WALLET_TAB_LABEL } from "../wallet/wallet-tab.ts";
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
  /** The presale it was sold in. */
  presaleId?: string | null;
  /** Its coin page. Left out for the wallet's own SUI and USDC: cash has no coin page to open. */
  href?: string;
  /** What it is worth now ("$1,234.50"). */
  value: string;
  /** What you paid ("$800.00"); left out when the cost is unknown. */
  cost?: string | null;
  /** How much you hold ("140.1 SUI"), shown under the value when there is no cost to show. */
  amount?: string | null;
  /** The part of it somebody sent ("40K JOEY"): in the value, not in the cost or the gain. Left out when there is none worth naming. */
  received?: string | null;
  /** Your gain on it: the amount and the percent ("+54.3%"), left out without the exact cost; null when unknown. */
  gain: (DesktopMove & Readonly<{ pct?: string }>) | null;
  /**
   * With no gain, what the cell shows instead. `note` says in one line why there is none, as the
   * cell's tooltip and in the row's spoken name. A coin you can trade shows a dash by default; cash
   * (no `buy`) shows nothing, as it has no gain to measure.
   */
  gainMissing?: Readonly<{ text?: string; note?: string }>;
  /**
   * The one-tap buy: "Quick buy 2 SUI of Stone Cut", in flight, or not possible (no amount, no
   * funds). `amount` and `coin` put what it spends on the button, as the board does ("⚡ Buy 5 SUI").
   * Left out for the wallet's own SUI and USDC: they are cash, so that row swaps instead.
   */
  buy?: Readonly<{ label: string; amount?: string; coin?: PayCoin; routed?: boolean; busy?: boolean; disabled?: boolean; signs?: boolean; tip?: QuickBuyTip }>;
  sellBusy?: boolean;
  sellOut?: PayCoin;
  sellDisabled?: boolean;
}>;

export type DesktopPortfolioProps = Readonly<{
  /** The total or priced subtotal in dollars. Null when no holdings can be priced. */
  total: string | null;
  hasUnpricedAssets?: boolean;
  sellSlippagePct?: number;
  /** The 24-hour move as a percent ("2.1%"); null while unknown. */
  today: DesktopMove | null;
  /** The same move in dollars ("$26.41", no sign), for the drawer's headline; null while unknown. */
  todayUsd?: string | null;
  /** All balances are known and the portfolio is empty. */
  empty?: boolean;
  /** Presale funds counted in the total but not in the coin rows. */
  presaleFunds?: string;
  orders?: ReactNode;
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
  /** The trader's Swap key ("S"), heard over the coins and never over a money page. */
  swapHotkey?: string;
  onSwapKey?: () => void;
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
  /** Signed in with holdings available. Null: still loading (`loading`), or no valuation available. */
  portfolio: DesktopPortfolioProps | null;
  header: PhoneWallet;
  tokens: Readonly<Record<PayCoin, string>> | null;
  loading?: boolean;
  /** Opens the wallet dialog: the fallback when there is no total to show. */
  onWallet: () => void;
}>;

/** One portfolio trigger for every verified balance, including zero. */
export function DesktopBalance({ portfolio, header, tokens, loading = false, onWallet }: DesktopBalanceProps) {
  const [own, setOwn] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  const container = usePortalContainer();
  const isOpen = Boolean(portfolio && (portfolio.open ?? own));
  useSideDrawerFlag(isOpen);
  usePageReset(isOpen, portfolio?.page ?? null, portfolio?.onPage);
  if (!portfolio) {
    if (loading) return <span aria-hidden="true" className={clsx("k-sk k-sk-visual", styles.pillSkeleton)} data-header-balance="loading" />;
    return (
      <HoverTip say={UNAVAILABLE_NOTE}>
        <KitButton aria-label={`${UNAVAILABLE_NOTE} ${holdingsLabel(header, tokens)} Open wallet.`} className={clsx(styles.pill, toolbar.action)} data-header-balance="unavailable" onClick={onWallet} size="sm" variant="line">
          <BalanceFace header={header} tokens={tokens} />
        </KitButton>
      </HoverTip>
    );
  }
  const shown = portfolio.open ?? own;
  const setOpen = (open: boolean) => {
    setOwn(open);
    portfolio.onOpenChange?.(open);
  };
  // A closed drawer forgets its page once it has slid away, so the next open shows your coins.
  const settled = (open: boolean) => {
    if (!open && portfolio.page) portfolio.onPage(null);
    portfolio.onOpenChangeComplete?.(open);
  };
  return (
    // The drawer portals to the Blast UI root, so it covers the window and not the header.
    <Dialog.Root onOpenChange={setOpen} onOpenChangeComplete={settled} open={shown}>
      <HoverTip say={portfolio.total === null ? UNAVAILABLE_NOTE : portfolio.hasUnpricedAssets ? UNPRICED_NOTE : "Open portfolio"}>
        <Dialog.Trigger aria-keyshortcuts={portfolio.hotkey ? keyShortcuts(portfolio.hotkey) : undefined}
          aria-label={`Portfolio ${balanceSaid(portfolio)} ${holdingsLabel(header, tokens)} ${shown ? "Close" : "Open"} portfolio.`}
          className={clsx("k-chip num", styles.pill, toolbar.action)} data-header-balance={portfolio.empty ? "empty" : "ready"} ref={pill}>
          <BalanceFace header={header} tokens={tokens} today={portfolio.today} />
          <PanelRightIcon className={styles.drawerIcon} />
        </Dialog.Trigger>
      </HoverTip>
      <Dialog.Portal container={container} ref={focusModal}>
        <Dialog.Backdrop className={clsx("k-scrim fixed", scrimStyles.scrim)} data-kit="" />
        <Drawer finalFocus={pill} onClose={() => setOpen(false)} portfolio={portfolio} />
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The balance that came with the page, in the finished pill's look and place, while the wallet's own read is on its way. */
export function DesktopServedBalance({ header, tokens, onOpen }: Pick<DesktopBalanceProps, "header" | "tokens"> & Readonly<{ onOpen: () => void }>) {
  return (
    <Chip aria-expanded={false} aria-haspopup="dialog" aria-label={`${walletLabel(header)} ${holdingsLabel(header, tokens)} Open portfolio.`}
      className={clsx(styles.pill, toolbar.action)} data-header-balance="loading" num onClick={onOpen}>
      <BalanceFace header={header} tokens={tokens} />
      <PanelRightIcon className={styles.drawerIcon} />
    </Chip>
  );
}

/**
 * While the drawer is open the Blast UI root carries `data-side-drawer`, so the toasts
 * (Toasts.module.css) sit beside the drawer: a sale's result never lands under it.
 */
function useSideDrawerFlag(open: boolean): void {
  useEffect(() => {
    if (!open) return undefined;
    const root = blastUiRoot();
    root?.setAttribute("data-side-drawer", "");
    return () => root?.removeAttribute("data-side-drawer");
  }, [open]);
}

/** A reopen during the exit slide skips settled. Clear the previous page on that open. */
function usePageReset(open: boolean, page: WalletTab | null, onPage: ((next: WalletTab | null) => void) | undefined): void {
  const was = useRef(open);
  const latest = useRef({ page, onPage });
  useLayoutEffect(() => {
    latest.current = { page, onPage };
  });
  useLayoutEffect(() => {
    if (open && !was.current && latest.current.page) latest.current.onPage?.(null);
    was.current = open;
  }, [open]);
}

/** What the headline and the header's pill say. */
export type PortfolioFigures = Pick<DesktopPortfolioProps, "total" | "today" | "todayUsd" | "hasUnpricedAssets">;

function balanceSaid({ total, today, todayUsd, hasUnpricedAssets }: PortfolioFigures) {
  if (total === HIDDEN_AMOUNT) return "hidden.";
  const note = hasUnpricedAssets ? `. ${UNPRICED_NOTE}` : ".";
  return `${total ?? "value unavailable"}${todaySaid(today, todayUsd)}${note}`;
}

type Tokens = DesktopBalanceProps["tokens"];

function holdingsLabel(header: PhoneWallet, tokens: Tokens) {
  if (!tokens) return "Balances hidden.";
  const describe = (value: string) => value === "—" ? "unavailable" : value === "<1" ? "less than one" : value;
  const change = header.today ? "" : "24h change unavailable. ";
  return `${change}SUI balance ${describe(tokens.SUI)}, USDC balance ${describe(tokens.USDC)}.`;
}

function BalanceFace({ header, tokens, today }: Readonly<{ header: PhoneWallet; tokens: Tokens; today?: DesktopMove | null }>) {
  const amount = useRef<HTMLSpanElement>(null);
  useFeedbackReveal(header.value ?? "", amount);
  return (
    <>
      <span ref={amount} aria-hidden="true" className={styles.total} data-total="">{header.value ?? "—"}{header.hasUnpricedAssets ? "*" : null}</span>
      {tokens ? <>
        <span aria-hidden="true" className={clsx("k-delta num", styles.move)} data-dir={header.today?.dir} data-fx={today ? flash(today) : undefined}>
          {header.today?.text ?? "—%"}
        </span>
        <span className={styles.tokens} aria-hidden="true">
          {(["SUI", "USDC"] as const).map((coin) => (
            <span className={styles.token} key={coin}>
              {/* eslint-disable-next-line @next/next/no-img-element -- Local pay coin mark. */}
              <img alt="" height={16} width={16} src={PAY_COIN_ICON[coin]} />{tokens[coin]}
            </span>
          ))}
        </span>
      </> : null}
    </>
  );
}

/**
 * What the wallet is worth, big, and its 24-hour move in dollars and percent: the drawer's headline. On the board it is
 * `stacked`: the total fits its place, and the move stands under it beside `children`.
 */
export function PortfolioTotal({ portfolio, stacked = false, children }: Readonly<{ portfolio: PortfolioFigures; stacked?: boolean; children?: ReactNode }>) {
  const { total, today, todayUsd, hasUnpricedAssets } = portfolio;
  const [whole, allCents] = splitCents(total ?? UNAVAILABLE_USD);
  // Beside a long total the cents would only make it smaller.
  const cents = stacked && whole.length > 5 ? "" : allCents;
  const note = total === null ? UNAVAILABLE_NOTE : hasUnpricedAssets ? UNPRICED_NOTE : null;
  const figure = <span aria-hidden="true" className={clsx("num", styles.big)}>{whole}<small>{cents}</small>{note ? "*" : null}</span>;
  const amount = note ? <HoverTip say={note}>{figure}</HoverTip> : figure;
  return (
    <div className={styles.hero} data-stacked={stacked || undefined}>
      {stacked ? <AmountFit value={`${whole}${cents}`}>{amount}</AmountFit> : amount}
      <span className={styles.under}>
        {children}
        {today ? (
          <span aria-hidden="true" className={clsx("k-delta num", styles.today)} data-dir={today.dir} data-fx={flash(today)}>
            {ARROW[today.dir]} {todayUsd ? <>{SIGN[today.dir]}{todayUsd}<span className={styles.percent}> · {today.amount} 24h</span></> : `${today.amount} 24h`}
          </span>
        ) : null}
      </span>
      <span className="vh">{`Portfolio ${balanceSaid(portfolio)}`}</span>
    </div>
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
  const { hotkey, page, onSwap, swapHotkey, onSwapKey } = portfolio;
  const { shown, onPage } = usePageExit(page, portfolio.onPage);
  usePageFocus(root, shown);
  // Swap opens its own dialog: the drawer steps aside first, so one panel is open at a time, and
  // leaves focus in the swap instead of pulling it back to the pill when its exit ends.
  const swapped = useRef(false);
  const stepAside = () => {
    swapped.current = true;
    onClose();
  };
  const swap = onSwap && ((key: string) => {
    stepAside();
    onSwap(key);
  });
  // The page's own keys stay quiet while a dialog is open, so the drawer hears two of them itself: the
  // key that opened it closes it, and the Swap key swaps from your coins.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.repeat || event.nativeEvent.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    // A window opened from the drawer sends its keys through here too.
    if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target) || typing(event.target)) return;
    const key = event.key.toUpperCase();
    if (key === hotkey?.toUpperCase()) {
      event.preventDefault();
      onClose();
    } else if (onSwapKey && !shown && key === swapHotkey?.toUpperCase()) {
      event.preventDefault();
      stepAside();
      onSwapKey();
    }
  };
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
        <BackButton aria-label="Back to your coins" onClick={() => onPage(null)} />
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
      <div className={styles.head}><PortfolioTotal portfolio={portfolio} /></div>
      <div className={styles.overview}>
        {portfolio.presaleFunds ? <p className={clsx("k-row-sub", styles.note)}>{portfolio.presaleFunds}</p> : null}
        <div className={styles.io}>
          {PAGES.map((each) => (
            <KitButton data-pf-io={each.value} icon={IO_ICON[each.value]} key={each.value} onClick={() => onPage(each.value)} size="md" variant="line">{each.label}</KitButton>
          ))}
        </div>
        {portfolio.orders && <div className={styles.orderInset}>{portfolio.orders}</div>}
        {/* An empty wallet keeps the heading's box and hides its ink, so the empty note lands where the skeleton stood. */}
        <div aria-hidden="true" className={clsx("pf-th", styles.th, coins?.length === 0 && styles.thEmpty)}><span>Coin</span><span>Value</span><span>Gain</span><span /></div>
        <CoinList coins={coins} firstHeld={firstHeld} onSwap={onSwap} portfolio={portfolio} />
      </div>
    </>
  );
}

function CoinList({ coins, firstHeld, onSwap, portfolio }: Readonly<{ coins: DesktopPortfolioProps["coins"]; firstHeld: number; onSwap?: (key: string) => void; portfolio: DesktopPortfolioProps }>) {
  // A sold coin's neighbours glide into its place, as rows do on Home. The first rows land without motion.
  const list = useRankMotion<HTMLUListElement>("coins", { group: coins === null ? "loading" : "coins", order: coins?.map((coin) => coin.key).join() });
  let body: ReactNode;
  if (coins === null) body = <SkeletonCoins />;
  else if (coins.length === 0) body = <li><EmptyState compact icon={<PieIcon />} title="No coins yet" /></li>;
  else body = coins.map((coin, index) => <Row coin={coin} gap={index > 0 && index === firstHeld} key={coin.key} onSwap={onSwap} portfolio={portfolio} />);
  return (
    <ul aria-busy={coins === null || undefined} aria-label="Your coins" className={clsx("pf-list", styles.list, coins === null ? "k-sk-list" : "")} ref={list}>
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

/** Whose gain it is, when somebody sent part of the coin. */
const boughtOnly = (received: string) => `Gain on the bought coins. ${received} received.`;

/** Everything the row says about one coin: what it is, what it is worth, and its gain or why there is none. */
function rowSaid(coin: DesktopPortfolioCoin, missing: GainMissing): string {
  const { gain } = coin;
  if (!coin.value) return coin.amount ? `${coin.name}, ${coin.amount}.` : coin.name;
  const amount = !coin.cost && coin.amount ? `${coin.amount}, ` : "";
  const holding = `${coin.name}, ${amount}worth ${coin.value}`;
  const received = coin.received ? ` ${boughtOnly(coin.received)}` : "";
  if (gain) return `${holding}, ${gain.dir === "flat" ? "flat" : gain.dir} ${gain.amount}${gain.pct ? ` (${gain.pct})` : ""}.${received}`;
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
  if (coin.href) return <Link destinationCoin={{ symbol: coin.symbol, name: coin.name, logo: coin.logo ?? null, address: coin.toneKey, presaleId: coin.presaleId }} aria-label={`${said} Open coin`} className={kitSlots.portfolioCoin} href={coin.href}>{face}</Link>;
  return <span className="pf-c">{face}<span className="vh">{said}</span></span>;
}

/** Keep the quantity visible when the dollar value is unknown. */
function ValueCell({ coin }: Readonly<{ coin: DesktopPortfolioCoin }>) {
  const under = coin.value && coin.cost ? `Cost ${coin.cost}` : coin.amount;
  return (
    <span aria-hidden="true" className="pf-val num">
      {coin.value ? <b>{coin.value}</b> : null}
      {under ? <span>{under}</span> : null}
    </span>
  );
}

/** Priced holdings can explain a missing gain, for example when cost is unknown. "Received" needs no price. */
function GainCell({ coin, missing }: Readonly<{ coin: DesktopPortfolioCoin; missing: GainMissing }>) {
  if (!coin.value && !missing.text) return <span />;
  const { gain } = coin;
  if (!gain) {
    const cell = (
      <span className={clsx("pf-g num", styles.noGain)}>
        <b aria-hidden="true" className={styles.none}>{missing.text ?? "—"}</b>
      </span>
    );
    return missing.note ? <HoverTip say={missing.note}>{cell}</HoverTip> : cell;
  }
  const cell = (
    <span aria-hidden="true" className="pf-g num" data-dir={gain.dir} data-fx={flash(gain)}>
      <b>{SIGN[gain.dir]}{gain.amount}</b>{gain.pct && <span>{gain.pct}</span>}
    </span>
  );
  return coin.received ? <HoverTip say={boughtOnly(coin.received)}>{cell}</HoverTip> : cell;
}

/** Sell and the one-tap buy; cash swaps instead. */
function Actions({ coin, portfolio, onSwap }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps; onSwap?: (key: string) => void }>) {
  const { buy } = coin;
  if (!buy) {
    return (
      <span className={clsx("pf-a", tradeStyles.portfolio)}>
        {onSwap ? <KitButton aria-haspopup="dialog" aria-label={`Swap ${coin.symbol}`} icon={<SwapIcon />} onClick={() => onSwap(coin.key)} size="xs" variant="line">Swap</KitButton> : null}
      </span>
    );
  }
  return (
    <span className={clsx("pf-a", tradeStyles.portfolio)}>
      <PortfolioSell busy={coin.sellBusy} disabled={coin.sellDisabled} name={coin.name} onSell={(pct) => portfolio.onSell(coin.key, pct)} slippagePct={portfolio.sellSlippagePct} out={coin.sellOut} />
      <QuickBuy amount={buy.amount} busy={buy.busy} coin={buy.coin} routed={buy.routed} disabled={buy.disabled} form="desktop" label={buy.label}
        onClick={() => portfolio.onBuy(coin.key)} signs={buy.signs} tip={buy.tip} />
    </span>
  );
}

function Row({ coin, portfolio, gap, onSwap }: Readonly<{ coin: DesktopPortfolioCoin; portfolio: DesktopPortfolioProps; gap: boolean; onSwap?: (key: string) => void }>) {
  const missing = coin.gainMissing ?? {};
  return (
    <li className={clsx("pf-r", gap ? styles.gap : "")} data-list-row={coin.key} data-pt={coin.symbol}>
      <div className={clsx("pf-row", styles.row)}>
        <CoinCell coin={coin} said={rowSaid(coin, missing)} />
        <ValueCell coin={coin} />
        <GainCell coin={coin} missing={missing} />
        <Actions coin={coin} onSwap={onSwap} portfolio={portfolio} />
      </div>
    </li>
  );
}
