"use client";

import clsx from "clsx";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { NO_VALUE } from "@blast/core/web/format.ts";

import { Collapse } from "../Collapse.tsx";
import { DiagnosticText } from "../DiagnosticText.tsx";
import { SkeletonText } from "../Skeleton.tsx";
import { DisclosureButton } from "./DisclosureButton.tsx";
import { SmoothHeight, useLeaving, useStateReveal } from "./form-motion.tsx";
import { AlertCircleIcon } from "../Icons.tsx";
import { MainAction, type MainActionProps } from "./MainAction.tsx";
import styles from "./TransactionForm.module.css";

/** One fact: its name on the left, its value on the right. */
export type FormFact = Readonly<{
  /** One to three words: "Minimum received", "Network fee". */
  label: string;
  /** Null while it is not known: a placeholder during a read, else a dash. */
  value: ReactNode;
  /** `warn`: read this before the press. `down`: it costs the trader. */
  tone?: "warn" | "down";
  /** On its own lines under its name: a wallet address in full, or a field to write in. Nothing else is long enough to need it. */
  wide?: true;
  /** The sum the button asks for. */
  total?: true;
  /** Two amounts, "0.5 SUI + 1,000 USDC": the second goes under the first where both don't fit. An amount is never cut. */
  amounts?: true;
}>;

type DataProps = Readonly<Record<`data-${string}`, string | boolean | undefined>>;

export type TransactionFormProps = Readonly<{
  "aria-label": string;
  /** What the trader sets: `AmountField`, then `FlipButton` and `AmountOutput` when something comes back. One input or two, they start here. None on the last step of a longer form. */
  inputs?: ReactNode;
  /** The form's choices, a `FormSetting` line each, or a `FormSection` for a group of them. */
  settings?: ReactNode;
  /** One sentence in place of the rows, on a page that says the terms around the form (Jose, 2026-12-25). */
  note?: string;
  /** What the press costs and does. A sentence has no place on a form: a risk is a row too ("Once sent", "Cannot be reversed"). */
  facts: readonly FormFact[];
  /** Rows few traders need, behind Details. What can cost the trader money stays in `facts`. */
  details?: readonly FormFact[];
  /** Set by a form whose button must open Details to reach a field in it. */
  detailsOpen?: boolean;
  onDetailsOpen?: (open: boolean) => void;
  /** The rows are being read. */
  waiting?: boolean;
  /** What the wallet signs cannot change under it: nothing can be set. Left out, a working button locks the form. */
  locked?: boolean;
  /** Read out when it appears or changes: the terms that turned against the trader, which the rows show in color. */
  said?: string;
  /** Why the last press failed. Why the form cannot be sent yet belongs in `action.block`. */
  error?: string | null;
  /** What came of a press that did not fail: cancelled in the wallet, or a link to the transaction on its way. */
  notice?: ReactNode;
  /** The main button, or the link that stands in for it: Sign in. */
  action: (MainActionProps & DataProps) | Readonly<{ link: ReactNode }>;
  /** Beside the main button while it applies: Undo, Cancel. */
  second?: ReactNode;
  /** Wraps the message and the button, so both stay in reach above a phone's keyboard or in a sheet's footer. */
  dock?: (end: ReactNode) => ReactNode;
}> & DataProps;

/** On a phone a field that is typed in moves out from under the docked button, by the scroll margin of `.form input`. Elsewhere the page stays put. */
function clearDock(field: Element | null): void {
  if (field instanceof HTMLInputElement && window.matchMedia?.("(max-width: 760px)").matches) field.scrollIntoView({ block: "nearest" });
}

/** A phone's keyboard shrinks the view only after the field has focus, and the dock moves up with it. */
function useClearDock(form: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    // The sheet around the form takes its new height in the same event, so the field waits for the next frame.
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (form.current?.contains(document.activeElement)) clearDock(document.activeElement); });
    };
    viewport.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", onResize);
    };
  }, [form]);
}

/** Whether all of it can be read here: inside what a phone's keyboard leaves of the window, and under no bar that floats over the page. */
function inSight(message: Element): boolean {
  const { left, width, bottom } = message.getBoundingClientRect();
  const seen = window.visualViewport;
  if (seen && bottom > seen.offsetTop + seen.height) return false;
  return message.contains(document.elementFromPoint?.(left + width / 2, bottom - 1) ?? null);
}

/** Whether Tab reaches its link in the order the eye does: under the button only where the browser reads as it shows (`.end`). */
function inOrder(message: Element): boolean {
  return !message.querySelector("a") || CSS.supports("reading-flow", "flex-visual");
}

/**
 * A message stands over or under the button, wherever the button moves least: a second tap must land on it again.
 * In a page the button holds still over its message. Where the form is held at its foot (a phone's sheet, a card
 * pinned in a low window) it holds still under it. Chosen as the message appears, and kept while it shows, unless
 * new words are out of sight there. `state`: what it says, "" for nothing.
 */
function useStillButton(state: string): RefObject<HTMLDivElement | null> {
  const end = useRef<HTMLDivElement>(null);
  const says = state !== "";
  useLayoutEffect(() => {
    const box = end.current;
    const [message, button] = box?.children ?? [];
    if (!says || !box || !message || !button) return;
    const buttonAt = (place: string) => {
      box.dataset.said = place;
      return button.getBoundingClientRect().top;
    };
    const before = buttonAt("none");
    const over = Math.abs(buttonAt("over") - before);
    const under = Math.abs(buttonAt("under") - before);
    if (under >= over) box.dataset.said = "over";
  }, [says]);
  useLayoutEffect(() => {
    const box = end.current;
    const message = box?.firstElementChild;
    if (state && box?.dataset.said === "under" && message && !(inSight(message) && inOrder(message))) box.dataset.said = "over";
  }, [state]);
  return end;
}

/**
 * The one layout of every form that builds a transaction. Its places never change order: what you set, its
 * settings, the facts, the button. What went wrong stands at the button, on the side that leaves it where it was
 * pressed. A trader who knows one form knows them all (Jose, 2026-12-23).
 * A place that changes height moves there, and what changes in it fades: nothing in a form jumps.
 */
export function TransactionForm({ inputs, settings, note, facts, details, detailsOpen, onDetailsOpen, waiting = false, locked, said = "", error = null, notice = null, action, second, dock, ...props }: TransactionFormProps) {
  const id = useId();
  const form = useRef<HTMLElement>(null);
  useClearDock(form);
  const foot = useStillButton(saidState(error, notice));
  const message = `${id}-message`;
  const costs = `${id}-facts`;
  const link = "link" in action ? action.link : null;
  const button = "link" in action ? null : action;
  const end = <div className={styles.end} ref={foot}>
    <SmoothHeight><Message error={error} id={message} notice={notice} /></SmoothHeight>
    <SmoothHeight>
      <div className={clsx(styles.actions, second && styles.pair)}>
        <div>{link}{button ? <MainAction data-trade="" {...button} aria-describedby={clsx(button["aria-describedby"], costs, message)} /> : null}</div>
        {second}
      </div>
    </SmoothHeight>
  </div>;
  return <section {...props} className={styles.form} data-transaction-form="" onFocus={(event) => clearDock(event.target)} ref={form}>
    {inputs || settings ? <fieldset className={styles.fields} disabled={locked ?? Boolean(button?.working)}>
      {inputs ? <SmoothHeight><div className={styles.inputs}>{inputs}</div></SmoothHeight> : null}
      {settings ? <div className={styles.settings}>{settings}</div> : null}
    </fieldset> : null}
    {note ? <p className={styles.note}>{note}</p> : null}
    <div className={styles.rows}>
      <SmoothHeight><FactRows aria-label="Costs and terms" id={costs} rows={facts} waiting={waiting} /></SmoothHeight>
      {details ? <Details onOpen={onDetailsOpen} open={detailsOpen} rows={details} waiting={waiting} /> : null}
    </div>
    {dock ? dock(end) : end}
    <span className="vh" role="status">{said}</span>
  </section>;
}

/** Names what the last press came to, "" for nothing. Words that only refresh keep one name. */
function saidState(error: string | null, notice: ReactNode): string {
  if (error !== null) return error;
  if (typeof notice === "string") return notice;
  return notice === null || notice === undefined || notice === false ? "" : "notice";
}

/** What the last press came to: it rises at the button that was pressed, and fades when the next press clears it. */
function Message({ id, error, notice }: Readonly<{ id: string; error: string | null; notice: ReactNode }>) {
  const shown = useRef<HTMLDivElement>(null);
  const gone = useRef<HTMLDivElement>(null);
  const state = saidState(error, notice);
  useStateReveal(state, shown, 4);
  const left = useLeaving(state, error ?? notice, error !== null, gone);
  return <div className={styles.message} id={id}>
    {state ? <div data-failed={error !== null || undefined} key={error !== null ? "error" : "notice"} ref={shown} role={error !== null ? "alert" : "status"}>{saidWords(error ?? notice)}</div> : null}
    {left ? <div aria-hidden="true" className={styles.leaving} data-failed={left.failed || undefined} inert key="leaving" ref={gone}>{saidWords(left.shown)}</div> : null}
  </div>;
}

/** An error's code and reference take their own quiet line. */
const saidWords = (said: ReactNode) => (typeof said === "string" ? <DiagnosticText message={said} /> : said);

/**
 * Facts as rows, alone, for a receipt or a review. A row is one line: a name of one to three words and one
 * figure. What does not fit is worded shorter, or is two rows (Jose, 2026-12-23).
 */
export function FactRows({ rows, waiting = false, ...props }: Readonly<{ "aria-label"?: string; id?: string; rows: readonly FormFact[]; waiting?: boolean }>) {
  return <dl {...props} className={styles.facts}>
    {rows.map(({ label, value, tone, total, wide, amounts }) => <div data-amounts={amounts} data-total={total} data-wide={wide} key={label}>
      <dt>{label}</dt>
      <FactValue tone={tone} value={value} waiting={waiting} />
    </div>)}
  </dl>;
}

/** A value fades in where its placeholder was. One that only changes, as a live quote does, just changes. */
function FactValue({ value, tone, waiting }: Pick<FormFact, "value" | "tone"> & Readonly<{ waiting: boolean }>) {
  const words = useRef<HTMLSpanElement>(null);
  const known = value !== null && value !== undefined;
  useStateReveal(known ? "known" : waiting ? "waiting" : "none", words);
  return <dd data-tone={tone}><span ref={words}>{known ? value : waiting ? <SkeletonText>0.000 SUI</SkeletonText> : <span className={styles.unknown}>{NO_VALUE}</span>}</span></dd>;
}

function Details({ rows, waiting, open: held, onOpen }: Readonly<{ rows: readonly FormFact[]; waiting: boolean; open?: boolean; onOpen?: (open: boolean) => void }>) {
  const id = useId();
  const [own, setOwn] = useState(false);
  const open = held ?? own;
  return <>
    <DisclosureButton aria-controls={id} aria-expanded={open} className={styles.toggle} disabled={rows.length === 0} onClick={() => { setOwn(!open); onOpen?.(!open); }} variant="ghost">Details</DisclosureButton>
    <Collapse id={id} open={open}><FactRows rows={rows} waiting={waiting} /></Collapse>
  </>;
}

/** One setting on one line: its name, then its field or its choices. */
export function FormSetting({ label, htmlFor, children, more, open = false }: Readonly<{
  label: ReactNode;
  /** The field it names; a row of choices carries its own name. */
  htmlFor?: string;
  children: ReactNode;
  /** What a switch opens under it. It opens in one move, so the settings below slide down with it. */
  more?: ReactNode;
  open?: boolean;
}>) {
  const line = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  useOpenedInView(inside, open);
  const setting = <div ref={line} className={styles.setting}>
    {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
    <div>{children}</div>
  </div>;
  if (more === undefined) return setting;
  const itsSwitch = () => line.current?.querySelector<HTMLElement>("[role='switch']") ?? null;
  return <div>
    {setting}
    <Collapse focusOnClose={itsSwitch} keepMounted={false} open={open}><div className={styles.more} ref={inside}>{more}</div></Collapse>
  </div>;
}

/** What a press opened never stays behind the form's pinned button: once it has its height, it scrolls just clear of it. */
function useOpenedInView(inside: RefObject<HTMLDivElement | null>, open: boolean): void {
  const wasOpen = useRef(open);
  useEffect(() => {
    const opened = open && !wasOpen.current;
    wasOpen.current = open;
    if (!opened) return;
    let gone = false;
    const growing = inside.current?.parentElement?.getAnimations?.() ?? [];
    void Promise.allSettled(growing.map((each) => each.finished)).then(() => {
      if (!gone) inside.current?.scrollIntoView?.({ block: "nearest" });
    });
    return () => { gone = true; };
  }, [inside, open]);
}

/** A group of settings behind one full-width button: its name, then what is set in it now. It opens in one move. */
export function FormSection({ icon, id, label, value, warning, disabled, open, onToggle, children, ...panel }: Readonly<{
  /** Says at a glance whether there is something in it: a plus, then a check. */
  icon?: ReactNode;
  /** The panel's, for the button that names it. */
  id: string;
  label: string;
  value: ReactNode;
  /** What is wrong in it, in place of the value: "Check fees". */
  warning?: string;
  /** Nothing in it can be set now, while the rest of the form still works. */
  disabled?: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}> & DataProps) {
  return <div>
    <DisclosureButton aria-controls={id} aria-expanded={open} className={styles.section} disabled={disabled} leadingIcon={icon} onClick={onToggle}>
      <span>{label}</span>
      <span data-warning={warning ? "" : undefined}>{warning ? <><AlertCircleIcon strokeWidth={2.2} />{warning}</> : value}</span>
    </DisclosureButton>
    <Collapse {...panel} id={id} open={open}><div className={styles.more}>{children}</div></Collapse>
  </div>;
}
