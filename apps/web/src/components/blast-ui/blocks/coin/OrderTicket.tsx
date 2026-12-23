"use client";

import clsx from "clsx";
import { useState, type MouseEvent, type ReactNode } from "react";
// react-doctor-disable-next-line react-doctor/no-flush-sync -- A phone opens its keyboard only for a focus made during the press, so More options must be open by then.
import { flushSync } from "react-dom";

import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { FieldBox, FieldBoxInput, FieldGroup, Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { TradeFacts, type QuoteExtra } from "./CoinQuote.tsx";
import { TradePair, TradePanel } from "./CoinTradeCard.tsx";
import styles from "./order-ticket.module.css";

export type OrderChoice = Readonly<{ value: string; label: string; "aria-label"?: string }>;

/** A market cap, typed either way: the cap itself, or how far it is from the cap now. Each writes the other. */
export type TargetField = Readonly<{
  cap: string;
  onCap: (text: string) => void;
  /** "25", without its sign. */
  percent: string;
  onPercent: (text: string) => void;
  sign: "−" | "+";
  /** One-tap percents. */
  picks: readonly OrderChoice[];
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
  recipient?: string;
  onRecipient?: (value?: string) => void;
  /** "Buys" or "Sells". */
  countLabel: string;
  count: CountField;
  counts: readonly OrderChoice[];
  every: SpanField;
  /** "Skip buys above a market cap". */
  limitLabel: string;
  limit: TargetField & Optional;
}>;

/** One thing the order can do: "Buy about 970K JOEY", and when: "if market cap drops 25%, from $13.7K to $10.3K". */
type PlanOutcome = Readonly<{ key: string; does: ReactNode; when: string }>;

/** What the order will do, in its own figures, for someone who has never placed one (Jose, 2026-12-23). */
export type OrderPlan = Readonly<{
  /** A sell with a stop loss has two, told the same way. */
  outcomes: readonly PlanOutcome[];
  /** How many trades a DCA draws on its line, first to last. */
  trades?: number;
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
  block: Readonly<{ reason: string; field: string; wrong?: boolean; fix?: () => void }> | null;
  /** A press has begun: what is on screen now is what it may place. */
  onPressStart: () => void;
  onPress: () => void;
}>;

/**
 * Limit and DCA under Buy and Sell, in Market's own shape so switching never moves the eye: what you
 * pay, then what sets the order off at the same size, its settings, what all that will do, the same cost
 * rows, the action. The action says why it cannot go; nothing explains the form in small print.
 */
export function OrderTicket({ id, amount, limit, dca, plan, facts, failure, action, dock }: Readonly<{
  id: string;
  /** The market ticket's amount panel, shared so both read the same. */
  amount: ReactNode;
  limit: LimitTicket | null;
  dca: DcaTicket | null;
  plan: OrderPlan;
  /** What it costs. */
  facts: readonly QuoteExtra[];
  /** What a press came to, when it failed. */
  failure: string | null;
  action: OrderTicketAction;
  /** Wraps the action so it stays in reach (`TradeDock`). */
  dock?: (action: ReactNode) => ReactNode;
}>) {
  const [more, setMore] = useState(false);
  const goTo = (field: string) => {
    const find = () => document.getElementById(`${id}-order-${field}`);
    // A field under More options cannot take the focus while they are closed.
    if (find()?.closest("[inert]")) flushSync(() => setMore(true));
    const found = find();
    // The coin is a button that opens its list; everything else is typed in.
    if (found?.tagName === "BUTTON") found.click();
    else found?.focus();
  };
  const close = <div className={styles.close}>
    {failure && <p role="alert" className={styles.failure}>{failure}</p>}
    <OrderAction action={action} goTo={goTo} />
  </div>;
  return <div className={styles.ticket} data-order-mode={limit ? "limit" : "dca"}>
    {/* What the wallet is signing cannot change under it. */}
    <fieldset className={styles.form} disabled={action.working !== null}>
      <TradePair>
        {amount}
        {limit && <TargetPanel id={id} limit={limit} />}
        {dca && <Schedule id={id} dca={dca} />}
      </TradePair>
      {limit && <LimitSettings id={id} limit={limit} />}
      {dca && <DcaOptions id={id} dca={dca} open={more} onOpen={setMore} />}
      <Plan plan={plan} />
    </fieldset>
    <TradeFacts label="Order details" rows={facts} />
    {dock ? dock(close) : close}
  </div>;
}

function OrderAction({ action, goTo }: Readonly<{ action: OrderTicketAction; goTo: (field: string) => void }>) {
  const { signIn, verb, waiting, working, block, onPressStart, onPress } = action;
  if (signIn) return <KitButtonLink href={signIn.href} onClick={signIn.onClick} prefetch={false} variant="primary" size="xl" block>Sign in</KitButtonLink>;
  return <MainAction ref={(button) => onPressBegin(button, onPressStart)} data-trade="" verb={verb} waiting={waiting} working={working} onPress={onPress}
    block={block && { reason: block.reason, tone: block.wrong ? "wrong" : "fill", fix: block.fix, goTo: () => goTo(block.field) }} />;
}

/** Tells when a finger, a mouse or a key goes down on the button, before the click that acts. */
function onPressBegin(button: HTMLButtonElement | null, begin: () => void) {
  const listening = new AbortController();
  button?.addEventListener("pointerdown", begin, { signal: listening.signal });
  button?.addEventListener("keydown", ({ repeat }) => { if (!repeat) begin(); }, { signal: listening.signal });
  return () => listening.abort();
}

/** The trigger at the amount's own size: the cap on the line, the percent in its box, quick picks under both. */
function TargetPanel({ id, limit }: Readonly<{ id: string; limit: LimitTicket }>) {
  const { target } = limit;
  const field = `${id}-order-target`;
  return <TradePanel kind="pay" label={limit.label} labelFor={field} value={`$${target.cap || "0"}`} balance={null}
    amount={<span className={styles.target}>
      <span aria-hidden="true">$</span>
      <FieldBoxInput line id={field} inputMode="decimal" autoComplete="off" placeholder="0" value={target.cap} {...decimalFieldProps(target.onCap)} />
    </span>}
    coin={<PercentInput field={target} />}
    usd={null}
    presets={<Picks label="Target market cap" field={target} />} />;
}

function Picks({ label, field }: Readonly<{ label: string; field: TargetField }>) {
  return <Presets surface="toolbar" aria-label={label} options={field.picks} value={field.percent} onPick={field.onPercent} />;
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

/** A cap in a setting: its dollars, its percent from now, or a tap. The switch above it names it. */
function CapInput({ id, label, field }: Readonly<{ id: string; label: string; field: TargetField }>) {
  return <div className={styles.cap}>
    <FieldBox surface="toolbar" num>
      <span aria-hidden="true">$</span>
      <FieldBoxInput id={id} aria-label={label} inputMode="decimal" autoComplete="off" placeholder="0" value={field.cap} {...decimalFieldProps(field.onCap)} />
    </FieldBox>
    <PercentInput field={field} />
    <Picks label={label} field={field} />
  </div>;
}

/** Past this many, dots would touch: the line alone says "many". */
const MOST_DOTS = 24;

/** What the order will do: each outcome and when, then a DCA's trades, one dot each. */
function Plan({ plan: { outcomes, trades } }: Readonly<{ plan: OrderPlan }>) {
  return <div className={styles.plan}>
    {outcomes.map(({ key, does, when }) => <p key={key}><b>{does}</b> <span>{when}</span></p>)}
    {trades !== undefined && <Dots trades={trades} />}
  </div>;
}

function Dots({ trades }: Readonly<{ trades: number }>) {
  const many = trades > MOST_DOTS;
  const places = Array.from({ length: many ? 2 : trades }, (_, place) => place);
  return <div className={styles.track} data-many={many || undefined} aria-hidden="true">{places.map((place) => <i key={place} />)}</div>;
}

function LimitSettings({ id, limit }: Readonly<{ id: string; limit: LimitTicket }>) {
  const { stop } = limit;
  return <div className={clsx(styles.settings, styles.terms)}>
    {stop && <div className={styles.toggle}>
      <span id={`${id}-order-stop-label`}>Also sell if it drops <b>(stop loss)</b></span>
      <Switch aria-labelledby={`${id}-order-stop-label`} checked={stop.on} onCheckedChange={stop.onToggle} />
      {stop.on && <CapInput id={`${id}-order-stop`} label="Sell when market cap falls to" field={stop} />}
    </div>}
    <SpanInput id={`${id}-order-expiry`} label="Expires in" unitLabel="Time until it expires" field={limit.expiry} />
  </div>;
}

/** How many trades and how far apart: each typed in its box, or picked beside it. */
function Schedule({ id, dca }: Readonly<{ id: string; dca: DcaTicket }>) {
  return <div className={styles.spacing}>
    <FieldGroup label={dca.countLabel} htmlFor={`${id}-order-count`} className={styles.setting}>
      <CountInput id={`${id}-order-count`} field={dca.count} />
      <Presets surface="toolbar" num aria-label={dca.countLabel} options={dca.counts} value={dca.count.value} onPick={dca.count.onChange} />
    </FieldGroup>
    <SpanInput id={`${id}-order-every`} label="One every" unitLabel="Time between trades" field={dca.every} />
  </div>;
}

/** "Expires in 7 days": the number typed, its unit picked right beside it. */
function SpanInput({ id, label, unitLabel, field }: Readonly<{ id: string; label: string; unitLabel: string; field: SpanField }>) {
  return <FieldGroup label={label} htmlFor={id} className={styles.setting}>
    <CountInput id={id} field={field} />
    <Presets surface="toolbar" aria-label={unitLabel} options={field.units} value={field.unit} onPick={field.onUnit} />
  </FieldGroup>;
}

/** Keeps what is typed as it is typed: "1.5" is refused on the button, never read as 15. */
function CountInput({ id, field }: Readonly<{ id: string; field: CountField }>) {
  return <FieldBox surface="toolbar" num className={styles.count}>
    <FieldBoxInput id={id} inputMode="numeric" autoComplete="off" placeholder="0" maxLength={9} value={field.value} onChange={(event) => field.onChange(event.target.value.trim())} />
  </FieldBox>;
}

/** What few DCAs need, one press away; closed, it still names what is on. */
function DcaOptions({ id, dca, open, onOpen }: Readonly<{ id: string; dca: DcaTicket; open: boolean; onOpen: (open: boolean) => void }>) {
  const { limit } = dca;
  const used = [limit.on && "market cap limit", dca.recipient !== undefined && "another wallet"].filter(Boolean).join(", ");
  return <div>
    <DisclosureButton variant="ghost" className={styles.more} aria-controls={`${id}-order-options`} aria-expanded={open} onClick={() => onOpen(!open)}>
      {used && !open ? `More options: ${used}` : "More options"}
    </DisclosureButton>
    <Collapse id={`${id}-order-options`} open={open}>
      <div className={styles.settings}>
        <div className={styles.toggle}>
          <span id={`${id}-order-limit-label`}>{dca.limitLabel}</span>
          <Switch aria-labelledby={`${id}-order-limit-label`} checked={limit.on} onCheckedChange={limit.onToggle} />
          {limit.on && <CapInput id={`${id}-order-limit`} label={dca.limitLabel} field={limit} />}
        </div>
        {dca.onRecipient && <Recipient id={id} value={dca.recipient} onChange={dca.onRecipient} />}
      </div>
    </Collapse>
    {/* Outside the options, so closing them never hides where the money goes. */}
    {dca.recipient && <p className={styles.note}>All proceeds go to {dca.recipient}. This cannot be undone.</p>}
  </div>;
}

function Recipient({ id, value, onChange }: Readonly<{ id: string; value?: string; onChange: (value?: string) => void }>) {
  return <div className={styles.toggle}>
    <span id={`${id}-order-recipient-label`}>Send to another wallet</span>
    <Switch aria-labelledby={`${id}-order-recipient-label`} checked={value !== undefined} onCheckedChange={(on) => onChange(on ? "" : undefined)} />
    {value !== undefined && <FieldGroup className={styles.wide} label="Recipient for every trade" htmlFor={`${id}-order-recipient`}>
      <FieldBox surface="toolbar">
        <FieldBoxInput id={`${id}-order-recipient`} value={value} placeholder="0x…" autoComplete="off" spellCheck={false}
          onChange={(event) => onChange(event.target.value.trim())} />
      </FieldBox>
    </FieldGroup>}
  </div>;
}
