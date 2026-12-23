"use client";

import clsx from "clsx";
import { idleCode } from "../idle-code.ts";
import { useEffect, useId, type MouseEventHandler, type ReactNode } from "react";

import { LoadingIndicator } from "../LoadingIndicator.tsx";
import { kitSlots } from "./board-slots.ts";
import { ActionButton } from "./ActionButton.tsx";
import { HoverTip, type HoverTipWords } from "./HoverTip.tsx";
import { buyAmountText } from "./buy-amount-text.ts";
import { BOLT_PATH, PAY_COIN_ICON, type PayCoin } from "./icons-coin.tsx";
import styles from "./QuickBuy.module.css";
import { useQuickBuyWait } from "./quick-buy-wallet.ts";
import { Spinner } from "./Spinner.tsx";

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
  /** Presale Buy opens a review sheet. The caller retains the signing decision. */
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
  const { shown, title, description, hint } = useQuickBuyTip(form, label, tip, wait);
  const button = (
    <ActionButton onFocus={warm} onPointerEnter={warm} focusableDisabled aria-busy={busy} aria-disabled={(disabled && !onClick) || undefined}
      aria-describedby={description}
      data-cursor={signs && wait === null && !busy && !disabled ? "buy" : undefined}
      data-quick-buy=""
      data-wallet-pending={wait !== null || undefined}
      data-unavailable={wait !== null || disabled || undefined}
      aria-label={label}
      className={quickBuyClass(form, amount)}
      onClick={onClick}
      title={title}
      type="button"
    >
      {form === "phone-card" ? <CardAmount amount={amount} coin={coin} routed={routed} busy={busy} presale={presale} /> : <>
        <QuickBuyContent amount={amount} coin={coin} routed={routed} form={form} />
        <Spinner />
      </>}
    </ActionButton>
  );
  return shown ? <><HoverTip {...shown} belowQuote={belowQuote}>{button}</HoverTip>{hint}</> : button;
}

function quickBuyClass(form: QuickBuyProps["form"], amount: string | undefined) {
  const variant = amount === undefined ? "hp-qb" : AMOUNT_BUTTON_VARIANTS[form];
  return form === "phone-card" ? clsx(variant, styles.card) : clsx(kitSlots.quickBuy, variant, styles.button);
}

/** Desktop uses a styled tip. Phone keeps the title. Both say the wallet wait first, then what the press spends. */
function useQuickBuyTip(form: QuickBuyProps["form"], label: string, tip: QuickBuyTip | undefined, wait: ReturnType<typeof useQuickBuyWait>) {
  const hintId = useId();
  if (form !== "desktop") return { title: wait ? `${wait.text}. ${label}` : label, description: wait?.id };
  const spends: QuickBuyTip = tip ?? { say: label };
  const shown: QuickBuyTip = wait ? { say: wait.text, hint: spends.say } : spends;
  const hint = shown.hint ? <span hidden id={hintId}>{shown.hint}</span> : null;
  return { shown, hint, description: wait?.id ?? (hint ? hintId : undefined) };
}

function CardAmount({ amount, coin, routed, busy, presale }: Pick<QuickBuyProps, "amount" | "coin" | "routed" | "busy" | "presale">) {
  return <span><LoadingIndicator label={presale ? "Opening presale" : "Buying"} loading={busy}>
    <BuyWords amount={amount} coin={coin} routed={routed} />
  </LoadingIndicator></span>;
}

function QuickBuyContent({ amount, coin, routed, form }: Pick<QuickBuyProps, "amount" | "coin" | "routed" | "form">) {
  const desktop = form === "desktop";

  return (
    <span className={styles.in} data-form={desktop ? "desktop" : "phone"}>
      {amount === undefined ? <>{desktop ? <Bolt /> : <PostBolt />}Buy</> : <>
        {desktop ? <Bolt /> : null}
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

function Bolt() {
  return (
    <svg aria-hidden="true" className={styles.glyph} fill="currentColor" height="14" viewBox="0 0 24 24" width="14">
      <path d={BOLT_PATH} />
    </svg>
  );
}

/** The phone Posts tab's outlined bolt before "Buy". */
function PostBolt() {
  return (
    <svg aria-hidden="true" className={styles.glyph} fill="none" height="16" stroke="currentColor" strokeLinecap="round"
      strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="16">
      <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
    </svg>
  );
}

/**
 * Where a desktop quick buy floats (`k-qbo`), shown by kit.css on the row's hover or focus:
 * `row` over a rich list row (`lr-qbo`), `card` over a grid card (`ct-qbo`), `table` in a
 * Trending table row (`tr-qbo`).
 */
export function QuickBuyDock({ place, children }: Readonly<{ place: "row" | "card" | "table"; children: ReactNode }>) {
  if (place === "table") return <span className="k-qbo tr-qbo" data-trade-buttons="">{children}</span>;
  return <div className={place === "row" ? "k-qbo row lr-qbo" : "k-qbo row ct-qbo"} data-trade-buttons="">{children}</div>;
}
