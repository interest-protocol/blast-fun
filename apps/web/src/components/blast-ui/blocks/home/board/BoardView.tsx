"use client";

import { useLayoutEffect, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";

import { latestNews, useOwnTrades } from "#web/components/blast-feel/trade-show.ts";
import { AlertCircleIcon, ChevronDownIcon, CloseIcon, GridIcon, PieIcon } from "../../../Icons.tsx";
import { KitDefs, PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitDialog } from "../../../kit/KitDialog.tsx";
import { KitScreenPopup } from "../../../kit/KitScreenPopup.tsx";
import { Seg, type SegItem } from "../../../kit/Seg.tsx";
import { useIsMac } from "../../../platform.ts";
import { useShellPrefs } from "../../../use-shell-prefs.ts";
import { newsLine, ownTradeView, tradeWords, type BuyModeNews } from "../desktop/buy-mode.ts";
import { PayLogo } from "../desktop/BuyMode.tsx";
import { MouseButton } from "../desktop/MouseButton.tsx";
import { StageIcon, type StageIconStage } from "../StageIcon.tsx";
import type { BoardFilter } from "./board-seats.ts";
import styles from "./BoardView.module.css";

/** A finger trades the side of the switch. A mouse has a button for each side. */
export type BoardHand = "finger" | "mouse";
export type BoardSide = "buy" | "sell";

/** What one press trades before it is held for more: "1 SUI" and "25%". */
export type BoardAmounts = Readonly<Record<BoardSide, string>>;

const lane = (value: StageIconStage, label: string): SegItem<BoardFilter> => ({ value, label, icon: <StageIcon className={styles.stage} size={16} stage={value} />, className: styles.filter });
const FILTERS: readonly SegItem<BoardFilter>[] = [
  { value: "all", label: "All", icon: <GridIcon />, className: styles.filter },
  lane("new", "New"), lane("graduating", "Bonding"), lane("graduated", "Graduated"),
  { value: "mine", label: "Positions", icon: <PieIcon />, className: styles.filter },
];

export type BoardViewProps = Readonly<{
  /** False while it fades away. */
  open: boolean;
  /** The whole board, for the press on its squares. */
  popup: RefObject<HTMLDivElement | null>;
  /** It covers the page now, and nothing of it is left on screen. */
  onShown: () => void;
  onGone: () => void;
  hand: BoardHand;
  side: BoardSide;
  onSide: (side: BoardSide) => void;
  amounts: BoardAmounts;
  filter: BoardFilter;
  onFilter: (filter: BoardFilter) => void;
  /** The top line: what a press does, or the trade being held. */
  says: ReactNode;
  /** Your total, or Sign in. */
  money: ReactNode;
  /** Sets what a buy spends, where a press on Buy does not. */
  preset?: ReactNode;
  /** Opens the same setting from the picked Buy of the switch. */
  onPreset?: () => void;
  onExit: () => void;
  /** The squares. */
  children: ReactNode;
}>;

/**
 * The board: the whole window, with the squares always in full above the controls. On a phone the controls lie under the
 * thumb: Exit, your money, and the switch that says what a tap does.
 */
export function BoardView({ open, popup, onShown, onGone, hand, side, onSide, amounts, filter, onFilter, says, money, preset, onPreset, onExit, children }: BoardViewProps) {
  // On the page itself, for the toasts, which stand over the board.
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-board", open);
    return () => document.documentElement.removeAttribute("data-board");
  }, [open]);
  const half = (value: BoardSide, word: string): SegItem<BoardSide> => ({
    value, className: styles.half, "aria-label": `${word} ${amounts[value]}`,
    label: <span className={styles.trade}><b>{word}</b><span>{amounts[value]}{value === "buy" && onPreset && <ChevronDownIcon className={styles.up} />}</span></span>,
  });
  return (
    // The press on the squares hears Escape first: it calls off a held trade before it leaves the board.
    <KitDialog disablePointerDismissal onOpenChange={(next, details) => (next || details.reason === "escape-key" ? details.cancel() : onExit())}
      onOpenChangeComplete={(shown) => (shown ? onShown() : onGone())} open={open}>
      <KitScreenPopup aria-label="Board" initialFocus={popup} ref={popup}>
        <div className={styles.board} data-hand={hand} data-side={hand === "finger" ? side : undefined}>
          <KitDefs />
          <div className={styles.says}>{says}</div>
          <Seg aria-label="Coins" className={styles.filters} fit items={FILTERS} onValueChange={onFilter} touch value={filter} />
          <div className={styles.money} data-balance="">{money}</div>
          <div className={styles.press}>
            {preset}
            {hand === "finger" && <Seg aria-label="A tap" className={styles.sides} items={[half("buy", "Buy"), half("sell", "Sell")]}
              onRepick={(picked) => { if (picked === "buy") onPreset?.(); }} onValueChange={onSide} touch value={side} />}
          </div>
          <KitButton aria-keyshortcuts="Escape" className={styles.exit} hotkey={hand === "mouse" ? "Esc" : undefined} icon={<CloseIcon />} onClick={onExit} size="lg">Exit</KitButton>
          {/* Last for the keyboard, so Tab reaches the controls before some thirty squares. */}
          <div className={styles.area}>{children}</div>
        </div>
      </KitScreenPopup>
    </KitDialog>
  );
}

/** The top line: what a press does, and over it the trade being held, the latest news of your own trades, or why nothing was sent. */
export function BoardNews({ news, wallet, children }: Readonly<{
  news: StoreApi<BuyModeNews>;
  /** The wallet whose trades it shows, "" while it is not known. */
  wallet: string;
  children: ReactNode;
}>) {
  const pressed = useStore(news);
  const trade = latestNews(useOwnTrades(wallet));
  const { amountsHidden } = useShellPrefs();
  const now = pressed ?? (trade && { symbol: trade.symbol, view: ownTradeView(trade, amountsHidden) });
  return <>
    <span className={styles.hints} data-covered={now ? "" : undefined}>{children}</span>
    <span className={styles.news} role="status">{now && newsLine(now)}</span>
  </>;
}

/** What a press does. */
export function BoardHints({ hand, side, amounts }: Readonly<{ hand: BoardHand; side: BoardSide; amounts: BoardAmounts }>) {
  return <>
    {hand === "finger"
      ? <b className={styles.tap}>Tap {side === "buy" ? "buys" : "sells"} {amounts[side]}</b>
      : <><Click button="left" text={`Buy ${amounts.buy}`} /><Click button="right" text={`Sell ${amounts.sell}`} /></>}
    <span><b>Hold</b> for more</span>
  </>;
}

/** The mouse button and its trade, in the words a square says while it is held. */
function Click({ button, text }: Readonly<{ button: "left" | "right"; text: string }>) {
  const mac = useIsMac();
  const { verb, pay, figure } = tradeWords({ text });
  return <span className={styles.click} title={mac && button === "right" ? "Two fingers, or Control + click" : undefined}>
    <MouseButton button={button} /><b>{verb}</b>
    {pay && <><PayLogo coin={pay} /><b>{figure}</b><span className="vh">{pay}</span></>}
  </span>;
}

/** In place of the hints while the board cannot be trusted, and trading waits. */
export function BoardWarning({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.warning} role="status"><AlertCircleIcon />{children}</span>;
}

/** What is left to buy with. */
export function BoardBalance({ coin, balance }: Readonly<{ coin: PayCoin; balance: string }>) {
  return <span className={styles.balance} data-balance={coin}>
    {/* eslint-disable-next-line @next/next/no-img-element -- A local 14px SVG, as in the dock. */}
    <img alt="" height={14} src={PAY_COIN_ICON[coin]} width={14} />
    {balance}<span className={styles.unit}> {coin}</span>
  </span>;
}
