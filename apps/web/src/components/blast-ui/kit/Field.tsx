"use client";

import clsx from "clsx";
import { useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ReactNode } from "react";

import { AmountFit } from "../AmountFit.tsx";
import styles from "./Field.module.css";
import { useStateReveal } from "./form-motion.tsx";

type FieldLook = {
  /** `lg` 44 px tall (the default, sheets and forms), `md` 40 (toolbars, popovers), `sm` 32 (inline filters). */
  size?: "lg" | "md" | "sm";
  /** `.num`: tabular figures, for amounts. */
  num?: boolean;
  /** `.mono`: Geist Mono, for addresses and codes. */
  mono?: boolean;
  /** `.end`: the typed value sits on the right, as amounts do. */
  end?: boolean;
};

function fieldClasses(
  { size = "lg", num = false, mono = false, end = false }: FieldLook,
  className?: string,
) {
  return clsx(
    "k-field",
    size !== "lg" && size,
    num && "num",
    mono && "mono",
    end && "end",
    className,
  );
}

export type FieldInputProps = Omit<
  ComponentPropsWithRef<"input">,
  "size" | "style"
> &
  FieldLook;

/**
 * A bare text field (`input.k-field`): the input is the field, as in the
 * filter popover's Min and Max. Give it a name with a `FieldGroup` label,
 * `aria-label` or `aria-labelledby`.
 */
export function FieldInput({
  size,
  num,
  mono,
  end,
  className,
  type = "text",
  ...props
}: FieldInputProps) {
  return (
    <FieldBoxInput
      {...props}
      className={fieldClasses({ size, num, mono, end }, className)}
      type={type}
    />
  );
}

export type FieldBoxProps = FieldLook & {
  /**
   * `label` (the default) so a click on the icon or the prefix focuses the
   * input; `div` when the box also holds a button (Paste, a coin picker),
   * which must not sit inside a label.
   */
  element?: "label" | "div";
  /** `toolbar` on a page's tools; `phone` in a form that takes the phone's control fill and keeps the kit's look wider. */
  surface?: "default" | "toolbar" | "phone";
  /** The input with its leading icon, prefix (`<span>$</span>`), trailing key chip, coin or button, in reading order. */
  children: ReactNode;
  /** Layout only (flex basis, width). */
  className?: string;
};

/**
 * A text field with parts around the input (`.k-field` holding an `svg`,
 * `input`, `span` or `.k-key`), such as the search field or a `$` amount.
 * The input inside carries the name.
 */
export function FieldBox({
  element = "label",
  surface,
  size,
  num,
  mono,
  end,
  children,
  className,
}: FieldBoxProps) {
  const Element = element;
  return (
    <Element className={fieldClasses({ size, num, mono, end }, clsx(surface === "toolbar" && styles.toolbar, surface === "phone" && styles.phone, className))}>
      {children}
    </Element>
  );
}

/**
 * A `FieldBox`'s leading icon as the label of its input, so a press on it still focuses the field
 * when the box is a `div` (it holds a button such as Paste). The input keeps its own `aria-label`.
 */
export function FieldBoxIcon({ htmlFor, children }: Readonly<{ htmlFor: string; children: ReactNode }>) {
  return <label className={styles.icon} htmlFor={htmlFor}>{children}</label>;
}

export type FieldBoxInputProps = Omit<ComponentPropsWithRef<"input">, "size" | "style"> & {
  /** Layout or the place's board class (e.g. the search field's input); the box still gives it its look. */
  className?: string;
  /** An open amount: no box, one line under the figure while it is typed. */
  line?: boolean;
};

/** A phone keyboard for finding things: no capital first letter, no corrected ticker, and a Search key. */
export const SEARCH_KEYBOARD = { autoCapitalize: "none", autoCorrect: "off", enterKeyHint: "search", spellCheck: false } as const;

/** The input inside a `FieldBox`; the box gives it its look. Name it with `aria-label` or a `FieldGroup` label. */
export function FieldBoxInput({ line = false, className, ...props }: FieldBoxInputProps) {
  return <input {...(props.type === "search" && SEARCH_KEYBOARD)} {...props} className={clsx(line && styles.line, className) || undefined} type={props.type ?? "text"} />;
}

export type FieldGroupProps = {
  /** The field's visible name. */
  label: ReactNode;
  /**
   * The id of the input it names: the label becomes a `<label for>`. Leave it
   * out and pass `labelId` when the label names a group (a row of chips or
   * two fields) through `aria-labelledby`.
   */
  htmlFor?: string;
  labelId?: string;
  /** `soft` (ink-3) is the brighter label tone of popovers and sheets; `muted` is the kit default. */
  tone?: "muted" | "soft";
  children: ReactNode;
  className?: string;
};

/** A label over its field (`.k-fg` with `.k-flabel`). */
export function FieldGroup({
  label,
  htmlFor,
  labelId,
  tone = "muted",
  children,
  className,
}: FieldGroupProps) {
  const labelProps = {
    className: clsx("k-flabel", styles.label),
    "data-tone": tone === "soft" ? "soft" : undefined,
    id: labelId,
  };
  return (
    <div className={clsx("k-fg", className)}>
      {htmlFor ? (
        <label {...labelProps} htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span {...labelProps}>{label}</span>
      )}
      {children}
    </div>
  );
}

export type AmountFieldProps = Omit<
  ComponentPropsWithRef<"input">,
  "size" | "style" | "id" | "children"
> & {
  /** Ties the top label to the input. */
  id: string;
  /** The top-left label ("Send", "Pay"). */
  label: ReactNode;
  /** The top-right figure, such as the balance with its Max action. */
  top?: ReactNode;
  /** What sits right of the amount: the coin picker. */
  trailing?: ReactNode;
  /** The line under the amount: its dollar value. */
  sub?: ReactNode;
  /** `m`: 28 px figures for a tighter panel; `lg` 36 px is the default. */
  size?: "lg" | "m";
  /** A long amount shrinks until every digit shows. */
  fit?: boolean;
  /** Layout classes on the panel (`.k-amt`). */
  className?: string;
};

/**
 * The big amount of swap, bridge and send (`.k-amt`), open on its form: label and balance on top,
 * the typed amount with its coin, and the dollar value under it.
 */
export function AmountField({
  id,
  label,
  top,
  trailing,
  sub,
  size = "lg",
  fit = false,
  className,
  type = "text",
  inputMode = "decimal",
  autoComplete = "off",
  placeholder = "0",
  ...props
}: AmountFieldProps) {
  const input = <FieldBoxInput {...props} className={fit ? styles.fitted : undefined} autoComplete={autoComplete} id={id} inputMode={inputMode} line placeholder={placeholder} type={type} />;
  return (
    <div className={clsx("k-amt", styles.amount, size === "m" && "m", className)}>
      <div className="k-amt-top">
        <label htmlFor={id}>{label}</label>
        {top}
      </div>
      <div className="k-amt-row">
        {fit ? <AmountFit value={String(props.value ?? "")}>{input}</AmountFit> : input}
        {trailing}
      </div>
      {sub === undefined ? null : <div className="k-amt-sub">{sub}</div>}
    </div>
  );
}

export type AmountOutputProps = Readonly<{
  /** The top-left label ("You get", "To"). */
  label: ReactNode;
  /** The top-right content, such as quick picks. */
  top?: ReactNode;
  /** No quote yet: the figure reads muted. */
  zero?: boolean;
  /** What sits right of the amount: the coin picker. */
  trailing?: ReactNode;
  /** The line under the amount: its dollar value. */
  sub?: ReactNode;
  /** `m`: 28 px figures for a tighter panel; `lg` 36 px is the default. */
  size?: "lg" | "m";
  /** Layout classes on the panel (`.k-amt`). */
  className?: string;
}> & (
  | Readonly<{ fit: true; value: string }>
  | Readonly<{ fit?: false; value: ReactNode }>
);

/**
 * The receiving side of swap and bridge: the same `.k-amt` panel as {@link AmountField}, with the
 * quote in an `<output>` instead of an input. The panel announces a new quote politely.
 */
export function AmountOutput({ label, top, value, zero = false, trailing, sub, size = "lg", className, fit }: AmountOutputProps) {
  const [rowRef, wrapped] = useHeldWrap(fit === true, value);
  const figure = useRef<HTMLOutputElement>(null);
  useStateReveal(typeof value === "string" ? "figure" : "placeholder", figure);
  const amount = <output ref={figure} className={clsx(styles.out, fit && styles.fitted)} data-zero={zero || undefined}>{value}</output>;
  return (
    <div aria-live="polite" className={clsx("k-amt", styles.amount, size === "m" && "m", className)}>
      <div className="k-amt-top">
        <span>{label}</span>
        {top}
      </div>
      <div className={clsx("k-amt-row", fit && styles.fitRow, wrapped && styles.held)} ref={rowRef}>
        {fit ? <AmountFit value={value}>{amount}</AmountFit> : amount}
        {trailing}
      </div>
      {sub === undefined ? null : <div className="k-amt-sub">{sub}</div>}
    </div>
  );
}

export type PresetOption<V extends string> = Readonly<{
  value: V;
  label: ReactNode;
  /** The name when the label alone is not enough ("25% of balance"). */
  "aria-label"?: string;
  /** Shown but not pickable: a share with no balance behind it. */
  off?: boolean;
}>;

type AccessibleName = { "aria-label": string } | { "aria-labelledby": string };

export type PresetsProps<V extends string> = AccessibleName & {
  options: readonly PresetOption<V>[];
  /** `toolbar`: plain words at the end of a form's line, a fill only on the picked one. */
  surface?: "toolbar";
  /** The preset matching the typed amount, if any. */
  value?: V;
  onPick: (value: V) => void;
  num?: boolean;
  /** Shown but not pickable, e.g. while a send counts down. */
  disabled?: boolean;
  className?: string;
  /** What else stands on the line, after the presets. */
  children?: ReactNode;
};

/**
 * One-tap amounts under an amount field (`.k-presets` of `.k-preset`), in
 * equal columns. A preset fills the field; it shows pressed while the field
 * holds its amount.
 */
export function Presets<V extends string>({
  options,
  surface,
  value,
  onPick,
  num = false,
  disabled = false,
  className,
  children,
  ...props
}: PresetsProps<V>) {
  return (
    <div
      {...props}
      className={clsx("k-presets", styles.presets, surface === "toolbar" && styles.open, className)}
      data-n={options.length}
      role="group"
    >
      {options.map((option) => (
        <button
          aria-disabled={disabled || option.off || undefined}
          aria-label={option["aria-label"]}
          aria-pressed={option.value === value}
          className={clsx("k-preset", num && "num")}
          disabled={surface === "toolbar" && (disabled || option.off)}
          key={option.value}
          onClick={() => { if (!disabled && !option.off) onPick(option.value); }}
          type="button"
        >
          {option.label}
        </button>
      ))}
      {children}
    </div>
  );
}

/**
 * Once a long quote has moved the coin under the amount, it stays there while the panel is open, so a
 * requote a digit shorter (or the "…" between quotes) never hops the coin back up and shifts the button.
 * A narrower panel that wraps the same quote holds it as well. A wider one measures afresh: a window still
 * opening is narrow for a moment, and that must not leave the coin on its own line. Callers key the panel by its coin, so
 * picking or flipping to another coin measures afresh.
 */
function useHeldWrap(fit: boolean, value: ReactNode) {
  const rowRef = useRef<HTMLDivElement>(null);
  /** The row's width when it wrapped; null while it has not. */
  const [wrappedAt, setWrappedAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!fit || !row) return;
    const measure = () => {
      const { width } = row.getBoundingClientRect();
      if (wrappedAt !== null) {
        if (width > wrappedAt + 1) setWrappedAt(null);
        return;
      }
      const [amount, coin] = row.children;
      if (!amount || !coin) return;
      const box = amount.getBoundingClientRect();
      // A row that is not laid out (a hidden ancestor) measures all zeros; that is not a wrap.
      if (box.height > 0 && coin.getBoundingClientRect().top >= box.bottom - 1) setWrappedAt(width);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // The panel narrowing (a resize, a rotation) can wrap the same quote too.
    const resized = new ResizeObserver(measure);
    resized.observe(row);
    return () => resized.disconnect();
  }, [fit, wrappedAt, value]);
  return [rowRef, wrappedAt !== null] as const;
}
