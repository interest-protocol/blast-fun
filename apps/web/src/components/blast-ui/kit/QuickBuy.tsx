"use client";

import clsx from "clsx";
import { idleCode } from "../idle-code.ts";
import { useContext, useEffect, useId, useState, type MouseEventHandler, type ReactNode } from "react";

import { LoadingIndicator } from "../LoadingIndicator.tsx";
import { kitSlots } from "./board-slots.ts";
import { ActionButton } from "./ActionButton.tsx";
import { HoverTip, type HoverTipWords } from "./HoverTip.tsx";
import { buyAmountText } from "./buy-amount-text.ts";
import { BoltIcon } from "../Icons.tsx";
import { hearBuy } from "./early-quick-buy.ts";
import { PAY_COIN_ICON, type PayCoin } from "./icons-coin.tsx";
import styles from "./QuickBuy.module.css";
import { QuickBuyGuest, useQuickBuyWait } from "./quick-buy-wallet.ts";
import { Spinner } from "./Spinner.tsx";
import { PATIENT_TOOLTIP_DELAY_MS, TOOLTIP_DELAY_MS, TooltipGroup } from "../TooltipGroup.tsx";

/** The desktop ⚡'s hover and focus tip: what one tap does ("Buy 5 SUI in one tap"), and a quieter second line. */
export type QuickBuyTip = HoverTipWords;

export type QuickBuyProps = Readonly<{
  /**
   * `phone`: the phone row's button (`m-qb`), pinned to the row's right edge inside an `m-qbw`
   * wrapper. `phone-card`: the chip on a card's picture. `phone-post`: stays beside the share
   * action. `desktop`: the bolt first. Every form writes the same words on one line.
   */
  form: "phone-card" | "phone" | "phone-post" | "desktop";
  /**
   * The exact amount one tap spends ("0.01"). The button writes it short ("Buy 1.2K"), and below 1 only the coin
   * ("Buy with" and its mark). Omit for the Posts tab's "Buy" button (`hp-qb`).
   */
  amount?: string;
  /** The coin the amount is in, shown as its mark. */
  coin?: PayCoin;
  /** The wallet is short of `coin` and another coin may pay, so below 1 the button says only "Buy". */
  routed?: boolean;
  /** What the tap does, with the exact amount and coin, e.g. "Quick buy 10 SUI of Paper Moon". */
  label: string;
  /** A buy in flight: the content hides and the spinner turns. Further taps should be ignored. */
  busy?: boolean;
  /** Muted styling for an unavailable trade. When present, the handler explains why. */
  disabled?: boolean;
  /** A press signs a trade: while the signing wallet loads it shows the waiting look. */
  signs?: boolean;
  /** A coin still in presale: the press opens its form, so the button says "Join" and names no amount. */
  presale?: boolean;
  /**
   * Desktop only: the words of the styled tip shown on hover and keyboard focus. Without them the
   * tip says the label, so a desktop ⚡ never falls back to the browser's title.
   */
  tip?: QuickBuyTip;
  /** Keep the tooltip clear of a quote directly above the action. */
  belowQuote?: boolean;
  onIntent?: () => void;
  onClick?: MouseEventHandler<HTMLButtonElement>;
}>;

const AMOUNT_BUTTON_VARIANTS = {
  desktop: "",
  phone: "m-qb",
  "phone-post": "hp-qb",
  "phone-card": "lg-qb",
} satisfies Record<QuickBuyProps["form"], string>;

/**
 * The board's one-tap buy (`k-qbuy ct-bolt`): a dark pill with the pink bolt, its press a CSS
 * `:active` scale. Phone cards keep their size while LoadingIndicator covers the amount.
 */
export function QuickBuy({ form, amount, coin, label, busy = false, disabled, routed = false, signs = false, presale = false, tip, belowQuote, onClick, onIntent }: QuickBuyProps) {
  const wait = useQuickBuyWait(signs);
  const warm = wait || disabled || busy ? undefined : onIntent;
  useEffect(() => signs && warm ? idleCode(warm) : undefined, [signs, warm]);
  const now = useInsteadOfBuy(wait, { busy, presale });
  const name = useSentName(label, busy);
  const { shown, title, description, hint } = useQuickBuyTip(form, label, tip, wait, now, busy);
  const button = (
    <ActionButton onFocus={warm} onPointerEnter={warm} focusableDisabled aria-busy={busy} aria-disabled={(disabled && !onClick) || undefined}
      aria-describedby={description}
      data-quick-buy=""
      onClickCapture={hearBuy}
      onOffClick={hearBuy}
      {...pressLook({ signs, busy, disabled, waiting: wait !== null })}
      aria-haspopup={presale ? "dialog" : undefined}
      aria-label={name}
      className={quickBuyClass(form, amount)}
      onClick={onClick}
      title={title}
      type="button"
    >
      {form === "phone-card" ? <CardAmount amount={amount} coin={coin} routed={routed} busy={busy} presale={presale} /> : <>
        <QuickBuyContent amount={amount} coin={coin} routed={routed} form={form} presale={presale} />
        <Spinner />
      </>}
    </ActionButton>
  );
  // Another coin may pay for it, which only the tip says, so that one never waits.
  const saysItAll = now === null && !disabled && !routed && namesAmount(amount, presale);
  return shown ? <><TooltipGroup delay={saysItAll ? PATIENT_TOOLTIP_DELAY_MS : TOOLTIP_DELAY_MS}><HoverTip {...shown} belowQuote={belowQuote}>{button}</HoverTip></TooltipGroup>{hint}</> : button;
}

/** The button's spoken name. A buy on its way keeps the one it was sent with: the preset can change meanwhile. */
function useSentName(label: string, busy: boolean): string {
  const [name, setName] = useState(label);
  if (!busy && name !== label) setName(label);
  return busy ? name : label;
}

/** What the button and the mouse over it show of a press now: a buy, or none. */
function pressLook({ signs, busy, disabled, waiting }: Pick<QuickBuyProps, "signs" | "busy" | "disabled"> & Readonly<{ waiting: boolean }>) {
  return {
    "data-cursor": signs && !waiting && !busy && !disabled ? "buy" : undefined,
    "data-wallet-pending": waiting || undefined,
    "data-unavailable": waiting || disabled || undefined,
  };
}

function quickBuyClass(form: QuickBuyProps["form"], amount: string | undefined) {
  const variant = amount === undefined ? "hp-qb" : AMOUNT_BUTTON_VARIANTS[form];
  return form === "phone-card" ? clsx(variant, styles.card) : clsx(kitSlots.quickBuy, variant, styles.button);
}

/** The tip only repeats a button that names its amount, so there it stays out of the way of a pointer going down the list. */
const namesAmount = (amount: string | undefined, presale: boolean) => !presale && amount !== undefined && buyAmountText(amount) !== null;

/** What the tip says while a press would not buy: the wallet's wait, the buy on its way, or a guest's sign-in. Null when it buys. */
function useInsteadOfBuy(wait: ReturnType<typeof useQuickBuyWait>, { busy, presale }: Readonly<{ busy: boolean; presale: boolean }>): string | null {
  const guest = useContext(QuickBuyGuest);
  if (wait) return wait.text;
  // The preset can change while a buy is on its way, so its amount is not named.
  if (busy) return presale ? "Opening presale…" : "Buying…";
  if (!guest) return null;
  return presale ? "Sign in to join" : "Sign in to buy";
}

/** A buy on its way names no amount here either. A guest's title still says what the press is for. */
function phoneTitle(label: string, wait: ReturnType<typeof useQuickBuyWait>, busy: boolean, now: string | null) {
  if (busy) return now ?? undefined;
  return wait ? `${wait.text}. ${label}` : label;
}

/** Desktop uses a styled tip. Phone keeps the title. Both say the wallet wait first, then what the press spends; `now` is what stands in its place. */
function useQuickBuyTip(form: QuickBuyProps["form"], label: string, tip: QuickBuyTip | undefined, wait: ReturnType<typeof useQuickBuyWait>, now: string | null, busy: boolean) {
  const hintId = useId();
  if (form !== "desktop") return { title: phoneTitle(label, wait, busy, now), description: wait?.id };
  const spends: QuickBuyTip = tip ?? { say: label };
  const shown: QuickBuyTip = wait ? { say: wait.text, hint: busy ? undefined : spends.say } : now === null ? spends : { say: now };
  // The tip is for the eyes only: what a press does other than its label says is spoken too.
  const described = wait ? undefined : now ?? shown.hint;
  const hint = described ? <span hidden id={hintId}>{described}</span> : null;
  return { shown, hint, description: wait?.id ?? (hint ? hintId : undefined) };
}

function CardAmount({ amount, coin, routed, busy, presale }: Pick<QuickBuyProps, "amount" | "coin" | "routed" | "busy" | "presale">) {
  return <span><LoadingIndicator label={presale ? "Opening presale" : "Buying"} loading={busy}>
    {presale ? "Join" : <BuyWords amount={amount} coin={coin} routed={routed} />}
  </LoadingIndicator></span>;
}

function QuickBuyContent({ amount, coin, routed, form, presale }: Pick<QuickBuyProps, "amount" | "coin" | "routed" | "form" | "presale">) {
  const desktop = form === "desktop";
  // No bolt: that mark is a buy in one press.
  if (presale) return <span className={styles.in} data-form={desktop ? "desktop" : "phone"}><span className={styles.words}>Join</span></span>;

  return (
    <span className={styles.in} data-form={desktop ? "desktop" : "phone"}>
      {amount === undefined ? <><BoltIcon className={styles.glyph} size={desktop ? 14 : 16} />Buy</> : <>
        {desktop ? <BoltIcon className={styles.glyph} size={14} /> : null}
        <BuyWords amount={amount} coin={coin} routed={routed} />
      </>}
    </span>
  );
}

/** "Buy 25" or, below 1, "Buy with", then the coin's mark: one line at one size, whatever the amount (Jose, 2026-12-22). */
function BuyWords({ amount, coin, routed }: Pick<QuickBuyProps, "amount" | "coin" | "routed">) {
  const short = amount ? buyAmountText(amount) : null;
  // Another coin may pay, so without a figure the mark would name the wrong one.
  const pay = amount && (short || !routed) ? coin : undefined;
  const words = short ?? (pay ? "with" : "");
  return (
    <span className={styles.words}>
      {`Buy ${words}`.trimEnd()}
      {/* eslint-disable-next-line @next/next/no-img-element -- a local static coin mark at a fixed size */}
      {pay ? <img alt="" className={styles.mark} height={14} src={PAY_COIN_ICON[pay]} width={14} /> : null}
    </span>
  );
}

/**
 * Where a desktop quick buy floats (`k-qbo`), shown by kit.css on the row's hover or focus:
 * `row` over a rich list row (`lr-qbo`), `card` over a grid card (`ct-qbo`), `table` in a
 * Trending table row (`tr-qbo`).
 */
export function QuickBuyDock({ place, children }: Readonly<{ place: "row" | "card" | "table"; children: ReactNode }>) {
  if (place === "table") return <span className="k-qbo tr-qbo">{children}</span>;
  return <div className={place === "row" ? "k-qbo row lr-qbo" : "k-qbo row ct-qbo"}>{children}</div>;
}
