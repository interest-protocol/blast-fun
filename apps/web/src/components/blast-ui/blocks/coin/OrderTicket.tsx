"use client";

import type { MouseEvent, ReactNode } from "react";

import { FieldBox, FieldBoxInput, Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { FormSetting, type FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { TradePanel } from "./CoinTradeCard.tsx";
import styles from "./order-ticket.module.css";
import { TicketForm, type TicketPay } from "./TicketForm.tsx";
import type { TicketFee } from "./ticket-fees.ts";

export type OrderChoice = Readonly<{ value: string; label: string; "aria-label"?: string }>;

/** A market cap, typed either way: the cap itself, or how far it is from the cap now. Each writes the other. */
export type TargetField = Readonly<{
  cap: string;
  onCap: (text: string) => void;
  /** "25", without its sign. */
  percent: string;
  onPercent: (text: string) => void;
  sign: "−" | "+";
  /** One-tap percents, and the one the target is at; "" for a target of the trader's own. */
  picks: readonly OrderChoice[];
  picked: string;
}>;

/** A setting that is off until it is wanted. */
type Optional = Readonly<{ on: boolean; onToggle: (on: boolean) => void }>;

/** A whole number typed in its box, with quick picks beside it. */
type CountField = Readonly<{ value: string; onChange: (text: string) => void }>;

/** A stretch of time: a number and its unit ("min", "hour", "day", "week"). */
export type SpanField = CountField & Readonly<{ units: readonly OrderChoice[]; unit: string; onUnit: (value: string) => void }>;

export type LimitTicket = Readonly<{
  /** "Buy when market cap falls to". */
  label: string;
  target: TargetField;
  /** Sell only: the optional stop loss in the same order. */
  stop: (TargetField & Optional) | null;
  expiry: SpanField;
}>;

export type DcaTicket = Readonly<{
  /** Another wallet for every trade: what is typed of it, or undefined for the trader's own. */
  recipient?: string;
  onRecipient?: (value?: string) => void;
  /** "Buys" or "Sells". */
  countLabel: string;
  count: CountField;
  counts: readonly OrderChoice[];
  every: SpanField;
  /** "Only below a market cap". */
  limitLabel: string;
  limit: TargetField & Optional;
}>;

export type OrderTicketAction = Readonly<{
  /** "Place limit buy", "Start DCA". */
  verb: string;
  /** Signed out: the action is Sign in. */
  signIn: Readonly<{ href: string; onClick: (event: MouseEvent) => void }> | null;
  /** The session or the balance is still read: the verb, off, with nothing to say yet. */
  waiting: boolean;
  /** The step under way after a press: "Placing order…". */
  working: string | null;
  /** Why it cannot go, on the action itself. A press goes to its `field` (`${id}-order-${field}`), or runs `fix`, which `reason` then names. */
  block: Readonly<{ reason: string; field: string; wrong?: boolean; short?: true; fix?: () => void }> | null;
  onPress: () => void;
  /** Everything the order is made of but the live price. A press that began on another order sends nothing. */
  terms: string;
}>;

/**
 * Limit and DCA under Buy and Sell: what you pay, then what sets the order off at the same size, its settings,
 * and as rows what all that will do and cost. The form itself is the trade card's own (`TicketForm`).
 */
export function OrderTicket({ id, side, amount, limit, dca, facts, costs, fees, failure, cancelled = null, action }: Readonly<{
  id: string;
  side: "buy" | "sell";
  /** The market ticket's amount panel, shared so both read the same. */
  amount: TicketPay;
  limit: LimitTicket | null;
  dca: DcaTicket | null;
  /** What the order will do, in its own figures, for someone who has never placed one (Jose, 2026-12-23). */
  facts: readonly FormFact[];
  /** What it costs, and the same fees for their total. */
  costs: readonly FormFact[];
  fees: readonly TicketFee[] | null;
  /** What a press came to, when it failed. */
  failure: string | null;
  /** The trader said no in the wallet: that is no failure. */
  cancelled?: string | null;
  action: OrderTicketAction;
}>) {
  return <TicketForm
    aria-label={limit ? "Limit order" : "DCA order"}
    data-order-mode={limit ? "limit" : "dca"}
    side={side}
    pay={amount}
    trigger={limit && <TargetPanel id={id} limit={limit} />}
    settings={limit ? <LimitSettings id={id} limit={limit} /> : dca && <DcaSettings id={id} dca={dca} />}
    facts={facts}
    costs={costs}
    fees={fees}
    error={failure}
    notice={cancelled}
    locked={action.working !== null}
    action={orderAction(id, action)}
  />;
}

function orderAction(id: string, { signIn, verb, waiting, working, block, onPress, terms }: OrderTicketAction): MainActionProps | Readonly<{ link: ReactNode }> {
  if (signIn) return { link: <KitButtonLink href={signIn.href} onClick={signIn.onClick} prefetch={false} variant="primary" size="xl" block>Sign in</KitButtonLink> };
  const goTo = (field: string) => {
    const found = document.getElementById(`${id}-order-${field}`);
    // The coin is a button that opens its list; everything else is typed in.
    if (found?.tagName === "BUTTON") found.click();
    else found?.focus();
  };
  return {
    asPressed: true, terms, verb, waiting, working, onPress,
    block: block && { reason: block.reason, tone: block.wrong ? "wrong" : "fill", fix: block.fix, goTo: () => goTo(block.field) },
  };
}

/** A cap may be pasted as "$1.5M" or "20k" too. */
const isCapText = (text: string) => /^\$?\s*\d*\.?\d*\s*[kmb]?$/i.test(text);

/** The trigger at the amount's own size: the cap on the line, the percent in its box, quick picks under both. */
function TargetPanel({ id, limit }: Readonly<{ id: string; limit: LimitTicket }>) {
  const { target } = limit;
  const field = `${id}-order-target`;
  return <TradePanel kind="pay" label={limit.label} labelFor={field} value={`$${target.cap || "0"}`} balance={null}
    amount={<span className={styles.target}>
      <span aria-hidden="true">$</span>
      <FieldBoxInput line id={field} inputMode="decimal" autoComplete="off" placeholder="0" value={target.cap} {...decimalFieldProps(target.onCap, { reads: isCapText })} />
    </span>}
    coin={<PercentInput field={target} />}
    usd={null}
    presets={<Picks label="Target market cap" field={target} />} />;
}

function Picks({ label, field }: Readonly<{ label: string; field: TargetField }>) {
  return <Presets surface="toolbar" aria-label={label} options={field.picks} value={field.picked} onPick={field.onPercent} />;
}

/** How far a cap is from now, typed: "− 25 %". */
function PercentInput({ field }: Readonly<{ field: TargetField }>) {
  return <FieldBox surface="toolbar" num className={styles.percent}>
    <span aria-hidden="true">{field.sign}</span>
    <FieldBoxInput aria-label={field.sign === "−" ? "Percent below the market cap now" : "Percent above the market cap now"} inputMode="decimal" autoComplete="off"
      placeholder="0" maxLength={6} value={field.percent} {...decimalFieldProps(field.onPercent)} />
    <span aria-hidden="true">%</span>
  </FieldBox>;
}

/** A cap in a setting: its dollars, its percent from now, or a tap. */
function CapSetting({ id, label, name, field }: Readonly<{ id: string; label: string; /** What the cap does, in full, for a screen reader. */ name: string; field: TargetField }>) {
  return <FormSetting label={label} htmlFor={id}>
    <FieldBox surface="toolbar" num className={styles.cap}>
      <span aria-hidden="true">$</span>
      <FieldBoxInput id={id} aria-label={name} inputMode="decimal" autoComplete="off" placeholder="0" value={field.cap} {...decimalFieldProps(field.onCap, { reads: isCapText })} />
    </FieldBox>
    <PercentInput field={field} />
    <Picks label={name} field={field} />
  </FormSetting>;
}

/** A setting that is off until it is wanted: its name and its switch, then what it opens. */
function SwitchSetting({ id, label, on, onToggle, children }: Readonly<{ id: string; label: string; children: ReactNode }> & Optional) {
  return <FormSetting label={label} more={children} open={on}><Switch id={id} aria-label={label} checked={on} onCheckedChange={onToggle} /></FormSetting>;
}

function LimitSettings({ id, limit: { stop, expiry } }: Readonly<{ id: string; limit: LimitTicket }>) {
  return <>
    {stop && <SwitchSetting id={`${id}-order-stop-on`} label="Sell if it drops (stop loss)" on={stop.on} onToggle={stop.onToggle}>
      <CapSetting id={`${id}-order-stop`} label="Stop at" name="Sell when market cap falls to" field={stop} />
    </SwitchSetting>}
    <SpanSetting id={`${id}-order-expiry`} label="Expires in" unitLabel="Time until it expires" field={expiry} />
  </>;
}

/** How many trades and how far apart, then what few DCAs need: a market cap to stay within, another wallet to send to. */
function DcaSettings({ id, dca: { countLabel, count, counts, every, limitLabel, limit, recipient, onRecipient } }: Readonly<{ id: string; dca: DcaTicket }>) {
  return <>
    <FormSetting label={countLabel} htmlFor={`${id}-order-count`}>
      <CountInput id={`${id}-order-count`} field={count} />
      <Presets surface="toolbar" num aria-label={countLabel} options={counts} value={count.value} onPick={count.onChange} />
    </FormSetting>
    <SpanSetting id={`${id}-order-every`} label="Every" unitLabel="Time between trades" field={every} />
    <SwitchSetting id={`${id}-order-limit-on`} label={limitLabel} on={limit.on} onToggle={limit.onToggle}>
      <CapSetting id={`${id}-order-limit`} label="Market cap" name={limitLabel} field={limit} />
    </SwitchSetting>
    {onRecipient && <SwitchSetting id={`${id}-order-recipient-on`} label="Send to another wallet" on={recipient !== undefined} onToggle={(on) => onRecipient(on ? "" : undefined)}>
      <FieldBox surface="toolbar"><FieldBoxInput id={`${id}-order-recipient`} aria-label="Recipient for every trade" value={recipient ?? ""} placeholder="0x…" autoComplete="off" spellCheck={false}
        onChange={(event) => onRecipient(event.target.value.trim())} /></FieldBox>
    </SwitchSetting>}
  </>;
}

/** "Expires in 7 days": the number typed, its unit picked right beside it. */
function SpanSetting({ id, label, unitLabel, field }: Readonly<{ id: string; label: string; unitLabel: string; field: SpanField }>) {
  return <FormSetting label={label} htmlFor={id}>
    <CountInput id={id} field={field} />
    <Presets surface="toolbar" aria-label={unitLabel} options={field.units} value={field.unit} onPick={field.onUnit} />
  </FormSetting>;
}

/** Keeps what is typed as it is typed: "1.5" is refused on the button, never read as 15. */
function CountInput({ id, field }: Readonly<{ id: string; field: CountField }>) {
  return <FieldBox surface="toolbar" num className={styles.count}>
    <FieldBoxInput id={id} inputMode="numeric" autoComplete="off" placeholder="0" value={field.value} onChange={(event) => field.onChange(event.target.value)} />
  </FieldBox>;
}
