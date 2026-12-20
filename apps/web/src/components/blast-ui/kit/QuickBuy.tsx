"use client";

import clsx from "clsx";
import { idleCode } from "../idle-code.ts";
import { useEffect, useId, type MouseEventHandler, type ReactNode } from "react";

import { LoadingIndicator } from "../LoadingIndicator.tsx";
import { kitSlots } from "./board-slots.ts";
import { ActionButton } from "./ActionButton.tsx";
import { HoverTip, type HoverTipWords } from "./HoverTip.tsx";
import { BOLT_PATH, PAY_COIN_ICON, type PayCoin } from "./icons-coin.tsx";
import styles from "./QuickBuy.module.css";
import { useQuickBuyWait } from "./quick-buy-wallet.ts";
import { Spinner } from "./Spinner.tsx";

/** The desktop ⚡'s hover and focus tip: what one tap does ("Buy 5 SUI in one tap"), and a quieter second line. */
export type QuickBuyTip = HoverTipWords;

export type QuickBuyProps = Readonly<{
  /**
   * `phone`: the phone row's button (`m-qb`), the amount then the pay coin's symbol, pinned to the
   * row's right edge inside an `m-qbw` wrapper. `phone-post`: stays beside the share action
   * with either Buy or an amount and coin. `desktop`: the bolt, the amount, then the pay
   * coin's symbol when `coin` is set.
   */
  form: "phone-card" | "phone" | "phone-post" | "desktop";
  /** The amount one tap spends, as shown ("10"). Omit for the Posts tab's "Buy" button (`hp-qb`). */
  amount?: string;
  /** The coin it pays with; its symbol follows the amount (always on the phone). */
  coin?: PayCoin;
  /** What the tap does, spoken in full, e.g. "Quick buy 10 SUI of Paper Moon". */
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
  /** Show the pay coin as its logo after the amount ("Buy 0.01" then the SUI mark) instead of its symbol. */
  coinMark?: boolean;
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
export function QuickBuy({ form, amount, coin, label, busy = false, disabled, signs = false, presale = false, tip, belowQuote, coinMark, onClick, onIntent }: QuickBuyProps) {
  const wait = useQuickBuyWait(signs);
  const warm = wait || disabled || busy ? undefined : onIntent;
  useEffect(() => signs && warm ? idleCode(warm) : undefined, [signs, warm]);
  const { shown, title, description, hint } = useQuickBuyTip(form, label, tip, wait);
  const button = (
    <ActionButton onFocus={warm} onPointerEnter={warm} focusableDisabled aria-busy={busy} aria-disabled={(disabled && !onClick) || undefined}
      aria-describedby={description}
      data-wallet-pending={wait !== null || undefined}
      data-unavailable={wait !== null || disabled || undefined}
      aria-label={label}
      className={quickBuyClass(form, amount)}
      onClick={onClick}
      title={title}
      type="button"
    >
      {form === "phone-card" ? <CardAmount amount={amount} coin={coin} busy={busy} presale={presale} /> : <>
        <QuickBuyContent amount={amount} coin={coin} coinMark={coinMark && !presale} form={form} />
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

/** Desktop uses a styled tip. Phone keeps the title. Both announce the wallet wait first. */
function useQuickBuyTip(form: QuickBuyProps["form"], label: string, tip: QuickBuyTip | undefined, wait: ReturnType<typeof useQuickBuyWait>) {
  const hintId = useId();
  if (form !== "desktop") return { title: wait?.text ?? label, description: wait?.id };
  const shown: QuickBuyTip = wait ? { say: wait.text } : tip ?? { say: label };
  const hint = shown.hint ? <span hidden id={hintId}>{shown.hint}</span> : null;
  return { shown, hint, description: wait?.id ?? (hint ? hintId : undefined) };
}

/** Long fractional amounts can wrap at the decimal on narrow artwork. */
function CardAmount({ amount, coin, busy, presale }: Pick<QuickBuyProps, "amount" | "coin" | "busy" | "presale">) {
  const [whole, fraction] = amount?.split(".") ?? [];
  return <span><LoadingIndicator label={presale ? "Opening presale" : "Buying"} loading={busy}><span className={styles.amount}>
    Buy {whole}{fraction ? <><wbr />.{fraction}</> : null}{"\u00a0"}
    {coin}
  </span></LoadingIndicator></span>;
}

function QuickBuyContent({ amount, coin, coinMark, form }: Pick<QuickBuyProps, "amount" | "coin" | "coinMark" | "form">) {
  const surface = form === "phone-post" ? "phone" : form;

  return (
    <span className={styles.in} data-form={surface} data-row={surface === "phone" || undefined}>
      {amount === undefined ? <PostContent form={surface} /> : <AmountContent amount={amount} coin={coin} form={surface} mark={coinMark} />}
    </span>
  );
}

/** The Posts tab's button: a bolt, then "Buy". */
function PostContent({ form }: Readonly<{ form: QuickBuyProps["form"] }>) {
  return (
    <>
      {form === "desktop" ? <Bolt /> : <PostBolt />}
      Buy
    </>
  );
}

/** Keep the exact preset and currency visible on the action. */
function AmountContent({ form, amount, coin, mark }: Readonly<{ form: QuickBuyProps["form"]; amount: string; coin?: PayCoin; mark?: boolean }>) {
  const pay = coin ?? (form === "phone" ? "SUI" : undefined);
  if (mark && pay && amount) {
    return (
      <>
        {form === "desktop" ? <Bolt /> : null}
        <span className={styles.marked}>
          Buy {amount}
          {/* eslint-disable-next-line @next/next/no-img-element -- a local static coin mark at a fixed size */}
          <img alt={pay} className={styles.mark} height={14} src={PAY_COIN_ICON[pay]} width={14} />
        </span>
      </>
    );
  }
  const text = amount ? `Buy ${amount}${pay ? ` ${pay}` : ""}` : "Buy";
  return (
    <>
      {form === "desktop" ? <Bolt /> : null}
      <span>{text}</span>
    </>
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
  if (place === "table") return <span className="k-qbo tr-qbo">{children}</span>;
  return <div className={place === "row" ? "k-qbo row lr-qbo" : "k-qbo row ct-qbo"}>{children}</div>;
}
