"use client";

import { useMotionMode } from "#web/components/ui-libraries/motion-mode.ts";
import { useReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";
import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";
import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { useId, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";

import type { CreateDraft } from "@blast/core/web/contracts/create.ts";
import { pctText } from "@blast/core/lib/format.ts";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { FieldGroup, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";

import { AlertCircleIcon, CheckIcon, ImageIcon } from "#web/components/blast-ui/Icons.tsx";
import { cx, createSlots } from "./cx";
import { fieldText, nameHue, parseField, type FieldType } from "./create-field-model";
import type { SignLabel } from "./create-review-model";
import { decimalText, dropDecimal, pasteDecimal } from "#web/lib/decimal-input.ts";
import { wholeSuiAddressProblem } from "@blast/core/lib/sui/ids.ts";
import { SUI_ADDRESS_PLACEHOLDER, SUI_NAME_LOOKUP_LABEL, useSuiAddressLookup } from "#web/lib/sui-address-input.ts";

/**
 * The Create form's building blocks: a labelled field (`CrField`), the input
 * (`CrIn`, the design's `crIn`), its error line, the segmented choice, the
 * switch, the coin's mark, the split bar and its total, and the vesting
 * diagram.
 */

export type CrInProps = Readonly<{
  path: string;
  type: FieldType;
  value: string | number;
  onValue: (value: string | number) => void;
  onLeave: (path: string) => void;
  bad: boolean;
  addressError?: string;
  showLookupError?: boolean;
  /** What the line under an address says while the address is fine. */
  addressNote?: ReactNode;
  label: string;
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
  max?: number;
  precision?: number;
  pre?: ReactNode;
  suf?: ReactNode;
  className?: string;
  /** The input's id, for a visible `<label htmlFor>` naming it. */
  id?: string;
  size?: "md" | "lg";
  /** The id of help text under the field, read with the field. */
  describedBy?: string;
}>;

function fieldTypingAttributes(textual: boolean, placeholder?: string) {
  return textual
    ? { placeholder, spellCheck: false }
    : { inputMode: "decimal" as const, placeholder: placeholder ?? "0" };
}

/**
 * One field (`.cr-in`, the shared `FieldGroup` and `TextField`, so its edge
 * and focus ring stay inside the field): free typing, the figure reformatted when the field is
 * left (as the design does on focusout), a zero figure left empty under a "0" placeholder, the
 * ticker upper-cased as it is typed with the caret kept, or a wallet address.
 */
export function CrIn(props: CrInProps) {
  return props.type === "addr" ? <CrAddressIn {...props} /> : <CrStandardIn {...props} />;
}

function CrAddressIn({ value, onValue, onLeave, addressError, addressNote, showLookupError = true, label, required, path, className, id, size, describedBy }: CrInProps) {
  const [longInput, setLongInput] = useState<string | null>(null);
  const text = value === "" ? (longInput ?? "") : String(value);
  const destination = useSuiAddressLookup(text, (address) => {
    setLongInput(null);
    onValue(address);
  });
  // The draft holds nothing while the text is too long for it, so its own message would ask for an address that is there.
  const longError = longInput && wholeSuiAddressProblem(longInput);
  const typedError = addressError && (destination.refusal ?? longError ?? addressError);
  const error = destination.name ? (showLookupError ? destination.error : null) : typedError;
  const description = [error ? `cr-error-${path}` : null, describedBy].filter(Boolean).join(" ") || undefined;

  return <div className={cx(className)}>
    <FieldGroup className={cx(createSlots.input, createSlots.address, error && createSlots.invalid)} size={size}>
      <TextField
        aria-describedby={description}
        aria-invalid={!!error || undefined}
        aria-label={label}
        aria-required={required}
        autoCapitalize="off"
        autoComplete="off"
        data-allocation-address=""
        data-f={path}
        id={id}
        onBlur={(event) => {
          destination.lookup(event.currentTarget.value.trim());
          onLeave(path);
        }}
        onChange={(event) => {
          destination.invalidate();
          const input = event.currentTarget.value.trim();
          // Draft address fields are bounded to a hex address. Keep longer names in the control until resolved.
          const tooLong = input.length > 66;
          setLongInput(tooLong ? input : null);
          const draftValue = tooLong ? "" : input;
          if (draftValue !== value) onValue(draftValue);
        }}
        onKeyDown={destination.onKeyDown}
        placeholder={SUI_ADDRESS_PLACEHOLDER}
        size={size}
        spellCheck={false}
        value={text}
      />
      {destination.status === "pending" ? <LoadingIndicator label={SUI_NAME_LOOKUP_LABEL} /> : null}
    </FieldGroup>
    <CrMessage help={addressNote}><CrErr message={error ?? ""} path={path} /></CrMessage>
    <span className="sr-only" role="status">{destination.confirmation}</span>
  </div>;
}

/** Retain recipient inputs across steps so a lookup can finish after Continue. */
export function AllocationStep({ active, children }: Readonly<{ active: boolean; children: ReactNode }>) {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  return active || visited ? <div className={cx("cr-allocation-step")} hidden={!active}>{children}</div> : null;
}

function CrStandardIn(props: CrInProps) {
  const { path, type, value, onLeave, bad, label } = props;
  const [typing, setTyping] = useState<string | null>(null);
  const textual = TEXTUAL_FIELDS.has(type);
  // A zero figure shows as the placeholder, not as "0" typing would join ("0250", #1012).
  const text = textual ? String(value) : (typing ?? (Number(value) === 0 ? "" : fieldText(type, value, props.precision)));
  const describedBy = [bad ? `cr-error-${path}` : null, props.describedBy ?? null].filter(Boolean).join(" ") || undefined;
  return (
    <FieldGroup className={cx(createSlots.input, type, props.className, bad && createSlots.invalid)} size={props.size}>
      {props.pre ? <span className={cx("pre")}>{props.pre}</span> : null}
      <TextField
        aria-describedby={describedBy}
        aria-invalid={bad || undefined}
        aria-label={label}
        aria-required={props.required}
        autoComplete="off"
        data-f={path}
        id={props.id}
        maxLength={props.maxLength}
        onBlur={() => {
          setTyping(null);
          onLeave(path);
        }}
        onChange={(event) => changeField(event.currentTarget, props, textual ? event.currentTarget.value : decimalText(event), raw => { if (!textual) setTyping(raw); })}
        {...(textual ? {} : amountTransfers(props, setTyping))}
        {...fieldTypingAttributes(textual, props.placeholder)}
        {...(type === "sym" ? { autoCapitalize: "characters", autoCorrect: "off", spellCheck: false } : {})}
        size={props.size}
        value={text}
      />
      {props.suf !== undefined ? <span className={cx("suf")}>{props.suf}</span> : null}
    </FieldGroup>
  );
}

/** What is wrong with a field (`.cr-err`, `role=status`); empty when nothing is. It belongs in a `CrMessage`. */
export function CrErr({ path, message }: Readonly<{ path: string; message: string }>) {
  return (
    <span className={cx("cr-err")} data-err={path} id={`cr-error-${path}`} role="status">
      {message ? <AlertCircleIcon strokeWidth={2} /> : null}
      <DiagnosticText message={message} />
    </span>
  );
}

/**
 * The line under a field. It is always there, whether it says anything or not: its help, or in the help's place
 * what is wrong (a `CrErr` child). So an error that comes or goes moves nothing on the page.
 */
export function CrMessage({ help, helpId, children }: Readonly<{ help?: ReactNode; helpId?: string; children?: ReactNode }>) {
  return (
    <span className={cx("cr-msg")}>
      {children}
      {help ? <span className={cx("cr-help")} id={helpId}>{help}</span> : null}
    </span>
  );
}

/** A detail that most people need once: behind a button beside what it is about, never a line on the page. */
export function Info({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <Popover.Root>
    <Popover.Trigger aria-label={label} className={cx(createSlots.info)}>ⓘ</Popover.Trigger>
    <PopoverSurface
      positioner={{ sideOffset: 8, collisionPadding: 16, className: cx("cr-info-layer") }}
      popup={{ "aria-label": label, className: cx("cr-info-popup") }}
    >{children}</PopoverSurface>
  </Popover.Root>;
}

/** Texts that take turns in one place, which stays as tall as the longest. */
export function OneOf({ shown, texts }: Readonly<{ shown: string; texts: readonly string[] }>) {
  return <span className={cx("cr-either")}>{[...new Set([...texts, shown])].map((text) => <span aria-hidden={text !== shown} key={text}>{text}</span>)}</span>;
}

/** The two texts of a choice: only one shows, and choosing moves nothing. */
export const EitherText = ({ on, yes, no }: Readonly<{ on: boolean; yes: string; no: string }>) => <OneOf shown={on ? yes : no} texts={[yes, no]} />;

/**
 * A labelled field, as every board draws one: the 13px label (and a quiet `aside` at its end) over the
 * control, then the line for its help or its error. With `htmlFor` the label names the control; a group
 * of buttons is named by its own label. A field with neither help nor error keeps no line.
 */
export function CrField({
  label,
  aside,
  htmlFor,
  help,
  helpId,
  error,
  className,
  children,
}: Readonly<{ label: string; aside?: ReactNode; htmlFor?: string; help?: ReactNode; helpId?: string; error?: ReactNode; className?: string; children: ReactNode }>) {
  const name = htmlFor ? <label className={cx("cr-label")} htmlFor={htmlFor}>{label}</label> : <span className={cx("cr-label")}>{label}</span>;
  return (
    <div className={cx("cr-field", className)}>
      {aside === undefined ? name : <span className={cx("cr-label-row")}>{name}<span className={cx("cr-label-aside")}>{aside}</span></span>}
      {children}
      {help || error ? <CrMessage help={help} helpId={helpId}>{error}</CrMessage> : null}
    </div>
  );
}

/** A choice between a few values (the shared `Seg`), filling its field. */
export function CrSeg<Value extends string | number | boolean>({
  label,
  options,
  value,
  onChange,
  disabled,
}: Readonly<{ label: string; disabled?: (value: Value) => boolean; options: readonly (readonly [Value, ReactNode])[]; value: Value; onChange: (value: Value) => void }>) {
  return <Seg
    aria-label={label}
    items={options.map(([key, text]) => ({ value: String(key), label: text, disabled: disabled?.(key) }))}
    onValueChange={(next) => {
      const picked = options.find(([key]) => String(key) === next);
      if (picked) onChange(picked[0]);
    }}
    value={String(value)}
  />;
}

/** An on/off switch (`.switch`, `role=switch`, the System board's 46 × 28): on is ink, never pink. */
export function CrSwitch({ label, checked, onChange, disabled, controls, path, describedBy }: Readonly<{ label: string; checked: boolean; disabled?: boolean; controls?: string; path?: string; describedBy?: string; onChange: (value: boolean) => void }>) {
  return <ButtonBase disabled={disabled} data-f={path} aria-describedby={describedBy} aria-controls={controls} aria-checked={checked} aria-label={label} className={cx(createSlots.toggle)} onClick={() => onChange(!checked)} role="switch" />;
}

export type CoinMarkSize = "s112" | "s72" | "s56" | "s44" | "s18" | "";

/**
 * The coin's mark (the design's `crMark`): the logo; else a gradient tile
 * with the name's first letter, its hue from the name; else an empty dashed
 * tile with an image icon.
 */
export function CoinMark({ draft, logo, size }: Readonly<{ draft: Pick<CreateDraft, "name">; logo: string | null; size: CoinMarkSize }>) {
  // One gradient id per mark: a page can draw more than one.
  const gradient = useId();
  // Local files can contain raw animation until the server returns the sanitized poster.
  const mode = useMotionMode();
  const reduced = useReducedMotion();
  if (logo && (!logo.startsWith("blob:") || (mode === "Full" && !reduced))) {
    return (
      <span className={cx("mk", size)}>
        <CoinMedia alt="" detail src={logo} />
      </span>
    );
  }
  const name = draft.name.trim();
  if (!name) {
    return (
      <span className={cx("mk", size, "cr-mk-empty")}>
        <ImageIcon />
      </span>
    );
  }
  const hue = nameHue(name);
  const id = `crm${gradient.replace(/[^\w-]/g, "")}`;
  return (
    <span className={cx("mk", size)}>
      <svg aria-hidden="true" viewBox="0 0 48 48">
        <defs>
          <linearGradient id={id} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor={`hsl(${hue} 80% 66%)`} />
            <stop offset="1" stopColor={`hsl(${(hue + 40) % 360} 70% 44%)`} />
          </linearGradient>
        </defs>
        <rect fill={`url(#${id})`} height="48" width="48" />
        <text dy=".36em" fill={artworkColors.white} fontFamily="Geist, -apple-system, system-ui, sans-serif" fontSize="22" fontWeight="700" letterSpacing="-1" textAnchor="middle" x="24" y="24">
          {name[0]!.toUpperCase()}
        </text>
      </svg>
    </span>
  );
}

/** The total beside a bar: a check at 100% (ink, never green), else "x% of 100%". */
export function CrTotal({ bps }: Readonly<{ bps: number }>) {
  return bps === 10_000 ? (
    <span className={cx("cr-total ok")}>
      <CheckIcon strokeWidth={2.6} />
      {pctText(bps)}
    </span>
  ) : (
    <span className={cx("cr-total bad")}><AlertCircleIcon />{pctText(bps)} of 100%</span>
  );
}

/**
 * Whether a folded row is open. It opens itself when the page sends the
 * creator to a field inside (`flashNonce` grows) or a field inside shows an
 * error (`errors`, the shown errors' paths, joined), and stays open once that
 * is fixed: it never folds under a creator's hands. The creator can still
 * fold it, and a new error opens it again, so an error is never hidden for long.
 */
export function useFold(errors: string, flashNonce: number, initial = false) {
  const [choice, setChoice] = useState<Readonly<{ open: boolean | null; closedAt: number; closedErrors: string }>>({ open: null, closedAt: 0, closedErrors: "" });
  const sent = flashNonce > choice.closedAt || (errors !== "" && errors !== choice.closedErrors);
  const open = sent || (choice.open ?? initial);
  if (sent && !choice.open) setChoice({ ...choice, open: true });
  return { open, toggle: () => setChoice({ open: !open, closedAt: flashNonce, closedErrors: open ? errors : "" }) };
}

export type Fold = ReturnType<typeof useFold>;

/** The folded rows of a step: plain rows in one card under its main card, split by hairlines. */
export function FoldList({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={cx("card cr-card cr-folds")}>{children}</div>;
}

/**
 * A secondary part of a step folded into one row: its name and its current
 * value ("Buyer vesting · 6 mo, 1-mo cliff"). Pressing the row opens the part
 * in place. The section keeps the part's id (`#cr-join`), so links and fixes
 * still land on it.
 */
export function FoldSection({ id, sectionId, title, value, fold, children }: Readonly<{
  id: string;
  sectionId: string;
  title: string;
  value: ReactNode;
  fold: Fold;
  children: ReactNode;
}>) {
  const panel = useId();
  const heading = `${sectionId}-title`;
  return (
    <section aria-labelledby={heading} className={cx("cr-fold cr-g")} data-sec={id} id={sectionId} tabIndex={-1}>
      <h2 className={cx("cr-fold-h")}>
        <DisclosureButton aria-controls={panel} aria-expanded={fold.open} className={cx(createSlots.foldRow)} onClick={fold.toggle} variant="ghost">
          <span className={cx("cr-fold-label")}><span id={heading}>{title}</span> <span className={cx("cr-disclosure-note")}><span className={cx("cr-fold-dot")}>· </span>{value}</span></span>
        </DisclosureButton>
      </h2>
      <Collapse id={panel} open={fold.open}>
        <div className={cx("cr-collapse-body cr-fold-body")}>{children}</div>
      </Collapse>
    </section>
  );
}

const TEXTUAL_FIELDS = new Set(["text", "sym"]);

/** A number field's paste and drop, with a comma read as `decimalPoint` reads it (#1033). */
function amountTransfers(props: CrInProps, setTyping: (raw: string) => void) {
  const apply = (input: HTMLInputElement) => (raw: string) => changeField(input, props, raw, setTyping);
  return {
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => pasteDecimal(event, apply(event.currentTarget)),
    onDrop: (event: DragEvent<HTMLInputElement>) => dropDecimal(event, apply(event.currentTarget)),
  };
}

function changeField(input: HTMLInputElement, { type, max, precision, onValue }: CrInProps, raw: string, rememberTyping: (raw: string) => void) {
  const parsed = parseField(type, raw, max, precision);
  if (type === "sym" && parsed !== raw) {
    const caret = Math.max(0, (input.selectionStart ?? 0) - (raw.length - String(parsed).length));
    requestAnimationFrame(() => input.setSelectionRange(caret, caret));
  }
  rememberTyping(raw);
  onValue(parsed);
}

/** A signing step as both the review list and the signing sheet write it: "Create $PIP", or the whole phrase with no ticker. */
export function SignLabelText({ label }: Readonly<{ label: SignLabel }>) {
  return label.ticker ? <>{`${label.text} `}<Ticker symbol={label.ticker} /></> : <>{label.text}</>;
}
