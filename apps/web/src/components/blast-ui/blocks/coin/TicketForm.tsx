"use client";

import clsx from "clsx";
import { useEffect, useEffectEvent, useId, useRef, useState, type FocusEvent, type ReactNode } from "react";

import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { Keypad } from "#web/components/blast-ui/kit/Keypad.tsx";
import { KEYPAD_FIELD, KeypadContext } from "#web/components/blast-ui/kit/keypad-field.ts";
import { FactRows, TransactionForm, type FormFact, type TransactionFormProps } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";

import { TradeDock, TradePair, TradePanel } from "./CoinTradeCard.tsx";
import { feeTotal, type TicketFee } from "./ticket-fees.ts";
import { TicketAmount, type TicketGet, type TicketPay } from "./TicketAmount.tsx";
import styles from "./ticket-form.module.css";

export type { TicketPay } from "./TicketAmount.tsx";

export type TicketFormProps = Omit<TransactionFormProps, "inputs" | "dock" | "facts"> & Readonly<{
  side: "buy" | "sell";
  pay: TicketPay;
  /** What a trade brings now. An order has none: it brings something later, which its `facts` say. */
  get?: TicketGet;
  /** What sets an order off, under the amount. */
  trigger?: ReactNode;
  /** What the press does and, without `costs`, what it costs. */
  facts: readonly FormFact[];
  /** An order's costs, apart from what it does. */
  costs?: readonly FormFact[];
  /** Every fee of the trade, for its total. Null while there is nothing to price. */
  fees: readonly TicketFee[] | null;
  /** A tall step, such as a review, scrolls with the card on a wide screen. */
  pinned?: boolean;
  /** The button's place holds another choice, such as the wallet to sign with: nothing else can be set. */
  choosing?: boolean;
}>;

/**
 * The form of the coin page's trade card, for every coin and every kind of order. Beside a page it is the form every
 * transaction has (`TransactionForm`). In a phone's sheet, where the live chart stays in view above it, it is one
 * large amount over a keypad of its own, with the fees' total by the button and everything it adds up from one tap
 * away (Jose, 2026-12-30). Both take the same parts, so neither can say less than the other.
 */
export function TicketForm({ side, pay, get, trigger, facts, costs, fees, pinned = true, choosing = false, ...form }: TicketFormProps) {
  const phone = usePhoneLayout();
  if (phone) return <PhoneTicket {...form} choosing={choosing} costs={costs} facts={facts} fees={fees} get={get} pay={pay} side={side} trigger={trigger} />;
  const panel = <TradePanel {...pay} kind="pay" />;
  return <TransactionForm {...form} facts={costs ? [...facts, ...costs] : facts}
    inputs={get || trigger ? <TradePair>{panel}{get ? <TradePanel {...get} kind="receive" /> : trigger}</TradePair> : panel}
    dock={(end) => <TradeDock docked={false} pinned={pinned}>{end}</TradeDock>} />;
}

function PhoneTicket({ side, pay, get, trigger, settings, facts, costs, details = [], detailsOpen, onDetailsOpen, fees, choosing = false, error = null, notice = null, action, ...form }: Omit<TicketFormProps, "pinned">) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  // A trade's only field is its amount, so its keys are always there. An order has more to set: they come with a field.
  const order = get === undefined;
  const typing = useTyping(root, order);
  const [own, setOwn] = useState(false);
  const open = !choosing && (detailsOpen ?? own);
  const setOpen = (next: boolean) => {
    setOwn(next);
    onDetailsOpen?.(next);
    if (next) typing.stop();
  };
  const costRows = costs ?? facts;
  const rows = [...costRows, ...feeRows(fees, costRows, details), ...details];
  const total = feeTotal(fees);
  const status = `${id}-status`;
  const list = `${id}-fees`;
  const locked = form.locked ?? ("working" in action && Boolean(action.working));
  const coin = side === "buy" ? pay.coin : get?.coin;
  const held = useHeldAction(root);
  // An order goes as it was when the press began (`asPressed`); a trade goes only if nothing it says has changed since.
  const terms = order ? undefined : [side, pay.value, pay.symbol, get.symbol].join(" ");
  const button = "link" in action ? action : { ...action, terms, "aria-describedby": clsx(action["aria-describedby"], status, list) };

  // A press on the amount asks for the keys.
  function onFocus({ target }: FocusEvent) {
    if (open && target.matches(KEYPAD_FIELD) && !target.closest(`#${CSS.escape(list)}`)) setOpen(false);
  }
  const keys = !choosing && !open && (!order || typing.on);
  return <KeypadContext value>
    <div className={styles.ticket} data-fees-open={open || undefined} onFocus={onFocus} ref={root}>
      <TransactionForm {...form} action={button} settings={settings} facts={costs ? facts : []}
        inputs={<>
          <TicketAmount alerts={facts.filter(({ tone, pin }) => tone || pin)} error={error} get={get} id={status} notice={notice} pay={pay} waiting={form.waiting ?? false} />
          <div className={styles.presets}>{pay.presets}</div>
          {trigger}
        </>}
        dock={(end) => <div className={styles.foot} data-keys={keys || undefined} data-sheet-dock="">
          {keys ? <Keypad className={styles.keys} disabled={locked} form={() => (held.current ? null : root.current)} /> : null}
          <div className={styles.fees} hidden={!open} id={list}><FactRows aria-label="Fees and terms" rows={rows} waiting={form.waiting} /></div>
          {choosing ? null : <div className={styles.line}>
            {coin ? <div className={styles.coin}><span>{side === "buy" ? "Pay with" : "Get"}</span>{coin}</div> : null}
            <DisclosureButton aria-controls={list} aria-expanded={open} className={styles.total} onClick={() => setOpen(!open)} variant="ghost">
              <span>Fees{total === null ? null : <> <b className="num">{total}</b></>}</span>
            </DisclosureButton>
          </div>}
          {end}
        </div>} />
    </div>
  </KeypadContext>;
}

/** The fees that no row names yet, so the list always adds up to the total. */
function feeRows(fees: readonly TicketFee[] | null, ...lists: readonly (readonly FormFact[])[]): readonly FormFact[] {
  const named = new Set(lists.flat().map(({ label }) => label));
  return (fees ?? []).flatMap(({ label, said, row = said }) => (named.has(label) ? [] : [{ label, value: row }]));
}

/** Whether a finger is down on the form's main button: what it is about to send must not change under it. */
function useHeldAction(root: { readonly current: HTMLElement | null }): { readonly current: boolean } {
  const held = useRef(false);
  useEffect(() => {
    let finger: number | null = null;
    const down = ({ target, pointerId, isPrimary }: PointerEvent) => {
      // The first finger down: none can still be on the button, whatever the browser left unsaid.
      if (isPrimary) up({ pointerId: finger });
      if (finger !== null || !(target instanceof Element) || !root.current?.contains(target) || !target.closest("[data-trade]")) return;
      finger = pointerId;
      held.current = true;
    };
    const up = ({ pointerId }: Readonly<{ pointerId: number | null }>) => {
      if (pointerId !== finger) return;
      finger = null;
      held.current = false;
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
    };
  }, [root]);
  return held;
}

/** Whether an order's number field is in use. The keys stay until a press lands on something that is not typed in. */
function useTyping(root: { readonly current: HTMLElement | null }, enabled: boolean) {
  const [on, setOn] = useState(false);
  const onFocusIn = useEffectEvent((target: Element) => {
    if (root.current?.contains(target)) setOn(target.matches(KEYPAD_FIELD));
  });
  const onClick = useEffectEvent((target: Element) => {
    if (!on || target.closest(`[data-keypad-keys], ${KEYPAD_FIELD}, label`)) return;
    setOn(false);
    const { activeElement } = document;
    if (activeElement instanceof HTMLElement && activeElement.matches(KEYPAD_FIELD)) activeElement.blur();
  });
  useEffect(() => {
    if (!enabled) return;
    const focused = (event: Event) => { if (event.target instanceof Element) onFocusIn(event.target); };
    // Where the press began: the keys it brings up can stand under the finger by the time it ends.
    let pressed: EventTarget | null = null;
    const down = (event: Event) => { pressed = event.target; };
    const clicked = (event: Event) => {
      const target = pressed ?? event.target;
      pressed = null;
      if (target instanceof Element) onClick(target);
    };
    document.addEventListener("focusin", focused);
    document.addEventListener("pointerdown", down);
    document.addEventListener("click", clicked);
    return () => {
      document.removeEventListener("focusin", focused);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("click", clicked);
    };
  }, [enabled]);
  return { on, stop: () => setOn(false) };
}
