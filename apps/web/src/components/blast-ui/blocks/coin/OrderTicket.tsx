"use client";

import type { MouseEvent, ReactNode } from "react";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { FieldBox, FieldBoxInput, FieldGroup, Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import styles from "./order-ticket.module.css";

export type CapMove = Readonly<{ text: string; direction: "up" | "down" }> | null;
export type OrderChoice = Readonly<{ value: string; label: string; "aria-label"?: string }>;

/** A typed market cap in dollars, with its move from now beside its label. */
export type CapField = Readonly<{ value: string; onChange: (text: string) => void; move: CapMove }>;

export type LimitTicket = Readonly<{
  /** "Buy when MC falls to". */
  label: string;
  /** "$13.7K". */
  now: string;
  target: CapField;
  presets: readonly OrderChoice[];
  preset?: string;
  onPreset: (value: string) => void;
  /** Sell only: the optional stop loss in the same order. */
  stop: (CapField & Readonly<{ on: boolean; onToggle: (on: boolean) => void }>) | null;
  expiries: readonly OrderChoice[];
  expiry: string;
  onExpiry: (value: string) => void;
}>;

export type DcaTicket = Readonly<{
  recipient?: string;
  onRecipient?: (value?: string) => void;
  /** "Buys" or "Sells". */
  countLabel: string;
  counts: readonly OrderChoice[];
  count: string;
  onCount: (value: string) => void;
  intervals: readonly OrderChoice[];
  interval: string;
  onInterval: (value: string) => void;
  /** "Skip buys above an MC". */
  limitLabel: string;
  limit: CapField & Readonly<{ on: boolean; onToggle: (on: boolean) => void }>;
}>;

export type OrderTicketAction = Readonly<{
  /** "Place limit buy", "Start DCA". */
  verb: string;
  /** Signed out: the action is Sign in. */
  signIn: Readonly<{ href: string; onClick: (event: MouseEvent) => void }> | null;
  pending: boolean;
  signing: boolean;
  /** The one reason the order cannot go, beside the action. */
  problem: string | null;
  ready: boolean;
  onPress: () => void;
}>;

/**
 * Limit and DCA under Buy and Sell: the amount (the market ticket's own panel), the trigger in
 * market cap with quick picks, then one sentence that says what happens and the action. On a phone
 * the trade sheet passes `dock`, so both sit on the sheet's edge and scrolling never hides the sentence.
 */
export function OrderTicket({ id, amount, receive, limit, dca, sentence, failure, action, note, dock }: Readonly<{
  id: string;
  /** The market ticket's amount panel, shared so both read the same. */
  amount: ReactNode;
  /** Limit only: what the order gets at its trigger, in the market ticket's receive panel. */
  receive?: ReactNode;
  limit: LimitTicket | null;
  dca: DcaTicket | null;
  sentence: string;
  failure: string | null;
  action: OrderTicketAction;
  note: string;
  /** Wraps the sentence and the action, e.g. in the phone sheet's dock. */
  dock?: (action: ReactNode) => ReactNode;
}>) {
  const close = <div className={styles.close}>
    <div className={styles.words}>
      <p id={`${id}-order-does`} className={styles.sentence}>{sentence}</p>
      {failure && <p role="alert" className={styles.failure}>{failure}</p>}
    </div>
    <OrderButton id={id} action={action} />
  </div>;
  return <div className={styles.ticket} data-order-mode={limit ? "limit" : "dca"}>
    {amount}
    {limit && <LimitFields id={id} limit={limit} receive={receive} />}
    {dca && <DcaFields id={id} dca={dca} locked={action.signing} />}
    <p className={styles.note}>{note}</p>
    {dock ? dock(close) : close}
  </div>;
}

function OrderButton({ id, action }: Readonly<{ id: string; action: OrderTicketAction }>) {
  if (action.signIn) return <KitButtonLink href={action.signIn.href} onClick={action.signIn.onClick} prefetch={false} variant="primary" size="xl">Sign in</KitButtonLink>;
  const why = `${id}-order-why`;
  const does = `${id}-order-does`;
  return <div className={styles.action}>
    <KitButton variant="primary" size="xl" wrap data-trade="" aria-describedby={action.problem ? `${does} ${why}` : does}
      disabled={!action.ready || action.pending} loading={action.signing} loadingLabel="Opening your wallet…" onClick={action.onPress}>
      {action.verb}
    </KitButton>
    {action.problem && <p id={why} className={styles.note}>{action.problem}</p>}
  </div>;
}

/** A typed cap, open on the ticket: "$", the figure, then its quick picks or its move from now ("$10,300 −25%"). */
function CapInput({ id, field, picks }: Readonly<{ id: string; field: CapField; picks?: ReactNode }>) {
  return <div className={styles.cap}>
    <span aria-hidden="true">$</span>
    <AmountFit value={field.value || "0"}>
      <FieldBoxInput line id={id} inputMode="decimal" autoComplete="off" placeholder="0" value={field.value} {...decimalFieldProps(field.onChange)} />
    </AmountFit>
    {picks ?? <CapMoveText move={field.move} />}
  </div>;
}

function CapMoveText({ move }: Readonly<{ move: CapMove }>) {
  return <b className={styles.move} data-direction={move?.direction} aria-live="polite">{move?.text}</b>;
}

function LimitFields({ id, limit, receive }: Readonly<{ id: string; limit: LimitTicket; receive: ReactNode }>) {
  const { stop } = limit;
  // A pressed pick already says the move.
  const move = limit.preset === undefined ? limit.target.move : null;
  return <>
    <FieldGroup label={limit.label} htmlFor={`${id}-order-target`} className={styles.group}>
      <span className={styles.now}><CapMoveText move={move} />{move ? " from " : "Now "}{limit.now}</span>
      <CapInput id={`${id}-order-target`} field={limit.target}
        picks={<Presets surface="toolbar" aria-label="Target market cap" options={limit.presets} value={limit.preset} onPick={limit.onPreset} />} />
    </FieldGroup>
    {receive}
    <div className={styles.settings}>
      {stop && <div className={styles.toggle}>
        <span id={`${id}-order-stop-label`}>Stop loss</span>
        <Switch aria-labelledby={`${id}-order-stop-label`} checked={stop.on} onCheckedChange={stop.onToggle} />
        {stop.on && <FieldGroup label="Or sell if MC falls to" htmlFor={`${id}-order-stop`} className={styles.wide}>
          <CapInput id={`${id}-order-stop`} field={stop} />
        </FieldGroup>}
      </div>}
      <FieldGroup label="Expires in" labelId={`${id}-order-expiry`} className={styles.setting}>
        <Presets surface="toolbar" aria-labelledby={`${id}-order-expiry`} options={limit.expiries} value={limit.expiry} onPick={limit.onExpiry} />
      </FieldGroup>
    </div>
  </>;
}

function DcaFields({ id, dca, locked }: Readonly<{ id: string; dca: DcaTicket; locked: boolean }>) {
  const { limit } = dca;
  return <div className={styles.settings}>
    <FieldGroup label={dca.countLabel} labelId={`${id}-order-count`} className={styles.setting}>
      <Presets surface="toolbar" num aria-labelledby={`${id}-order-count`} options={dca.counts} value={dca.count} onPick={dca.onCount} />
    </FieldGroup>
    <FieldGroup label="Every" labelId={`${id}-order-every`} className={styles.setting}>
      <Presets surface="toolbar" aria-labelledby={`${id}-order-every`} options={dca.intervals} value={dca.interval} onPick={dca.onInterval} />
    </FieldGroup>
    <div className={styles.toggle}>
      <span id={`${id}-order-limit-label`}>{dca.limitLabel}</span>
      <Switch aria-labelledby={`${id}-order-limit-label`} checked={limit.on} onCheckedChange={limit.onToggle} />
      {limit.on && <FieldGroup label="Market cap" htmlFor={`${id}-order-limit`} className={styles.wide}>
        <CapInput id={`${id}-order-limit`} field={limit} />
      </FieldGroup>}
    </div>
    {dca.onRecipient && <div className={styles.toggle}>
      <span id={`${id}-recipient-label`}>Send to another wallet</span>
      <Switch disabled={locked} aria-labelledby={`${id}-recipient-label`} checked={dca.recipient !== undefined}
        onCheckedChange={on => dca.onRecipient?.(on ? "" : undefined)} />
      {dca.recipient !== undefined && <FieldGroup className={styles.wide} label="Recipient for every trade" htmlFor={`${id}-recipient`}>
        <FieldBox surface="toolbar">
          <FieldBoxInput readOnly={locked} id={`${id}-recipient`} value={dca.recipient} placeholder="0x…" autoComplete="off" spellCheck={false}
            onChange={event => dca.onRecipient?.(event.target.value.trim())} />
        </FieldBox>
        {dca.recipient && <p className={styles.note}>All proceeds go to {dca.recipient}. This cannot be undone.</p>}
      </FieldGroup>}
    </div>}
  </div>;
}
