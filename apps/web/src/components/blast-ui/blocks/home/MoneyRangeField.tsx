"use client";

import clsx from "clsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { Slider } from "@base-ui/react/slider";
import { useId, useRef, useState, type Ref } from "react";

import { FieldGroup, FieldInput } from "../../kit/Field.tsx";
import { capNumber, exactRangeText, rangeInputText } from "./dollar-text.ts";
import { boundedStep, type MoneyRange } from "./money-range.ts";
import styles from "./MoneyRangeField.module.css";

const ENDS = ["min", "max"] as const;
type End = typeof ENDS[number];
type Positions = readonly [number, number];
type Bounds = Readonly<Partial<Record<End, string>>>;
const STEPS = 300;

const dollars = (amount: number) => `$${exactRangeText(amount)}`;

const claimMove = (event: TouchEvent) => { if (event.cancelable) event.preventDefault(); };

/** Chrome on a phone reads a quick drag it may not scroll as a throw, and spends the next tap, such as Apply, on stopping it.
    A drag the page claims throws nothing. React's own `onTouchMove` is passive and can't claim it. */
function claimDrag(control: HTMLElement | null) {
  control?.addEventListener("touchmove", claimMove, { passive: false });
  return () => control?.removeEventListener("touchmove", claimMove);
}

/** Put more of the rail where smaller coins trade, while keeping both endpoints selectable. */
function scale(low: number, high: number) {
  const offset = low === 0 ? 100 : 0;
  const span = Math.log((high + offset) / (low + offset));
  return {
    position: (amount: number) => {
      const clamped = Math.max(low, Math.min(high, amount));
      return Math.round(STEPS * Math.log((clamped + offset) / (low + offset)) / span);
    },
    amount: (position: number) => {
      if (position === 0) return low;
      if (position === STEPS) return high;
      const raw = (low + offset) * Math.exp(span * position / STEPS) - offset;
      const roundingUnit = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - 2);
      return Math.round(raw / roundingUnit) * roundingUnit;
    },
  };
}

function rangeLabel(min: number | null, max: number | null) {
  if (min !== null && max !== null) return `${dollars(min)}–${dollars(max)}`;
  if (min !== null) return `${dollars(min)}+`;
  if (max !== null) return `Up to ${dollars(max)}`;
  return "Any";
}

/** Preview the drag in place. Update the list on release or with either exact input. */
export function MoneyRangeField({ range, bounds, onChange, error, maxRef }: Readonly<{
  range: MoneyRange;
  bounds?: Bounds;
  error?: string;
  maxRef?: Ref<HTMLInputElement>;
  onChange: (end: End, text: string) => void;
}>) {
  const id = useId();
  const [preview, setPreview] = useState<{ positions: Positions; index: number } | null>(null);
  const active = useRef(0);
  const read = scale(range.low, range.high);
  const min = capNumber(bounds?.min);
  const max = capNumber(bounds?.max);
  const left = read.position(min ?? range.low);
  const positions: Positions = [left, Math.max(left, read.position(max ?? range.high))];
  const draggedAmount = (index: number, position: number) => {
    const amount = read.amount(position);
    return boundedStep(index === 0 ? "min" : "max", amount, index === 0 ? max ?? range.high : min ?? range.low);
  };
  const previewAmount = (index: number, saved: number | null) => preview?.index === index && preview.positions[index] !== positions[index]
    ? draggedAmount(index, preview.positions[index]!)
    : saved;
  const amounts = [previewAmount(0, min), previewAmount(1, max)] as const;

  return (
    <div aria-labelledby={id} className={styles.range} role="group">
      <div className={styles.header}>
        <span className={styles.label} id={id}>{range.label}</span>
        <span className={clsx("num", styles.value)}>{error ? null : rangeLabel(...amounts)}</span>
      </div>
      <Slider.Root className={styles.slider} max={STEPS} thumbCollisionBehavior="none" value={preview?.positions ?? positions}
        onValueChange={(next, { activeThumbIndex }) => {
          active.current = activeThumbIndex;
          setPreview({ positions: next, index: activeThumbIndex });
        }}
        onValueCommitted={(next) => {
          setPreview(null);
          const index = active.current;
          const end = ENDS[index];
          if (!end || next[index] === positions[index]) return;
          const amount = draggedAmount(index, next[index]!);
          if (amount !== (end === "min" ? min : max)) onChange(end, exactRangeText(amount));
        }}>
        <Slider.Control className={clsx("no-drag", styles.control)} ref={claimDrag}>
          <Slider.Track className={styles.track}>
            <Slider.Indicator className={styles.fill} />
            {ENDS.map((end, index) => (
              <Slider.Thumb
                className={styles.thumb}
                getAriaLabel={() => `${end === "min" ? "Minimum" : "Maximum"} ${range.label.toLowerCase()}`}
                getAriaValueText={() => amounts[index] === null ? (end === "min" ? "No minimum" : "No maximum") : dollars(amounts[index])}
                index={index} key={end}
              />
            ))}
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
      <div aria-hidden="true" className={clsx("num", styles.ends)}><span>{dollars(range.low)}</span><span>{dollars(range.high)}</span></div>
      <div className={styles.pair}>
        {ENDS.map((end) => (
          <MoneyInput errorId={end === "max" && error ? id + "-error" : undefined} inputRef={end === "max" ? maxRef : undefined} id={`${id}-${end}`} key={end} label={end === "min" ? "Min" : "Max"}
            onChange={(text) => onChange(end, text)} placeholder={range.placeholder} value={bounds?.[end] ?? ""} />
        ))}
      </div>
      {error && <span className={styles.error} id={id + "-error"} role="alert">{error}</span>}
    </div>
  );
}

function MoneyInput({ id, errorId, inputRef, label, onChange, placeholder, value }: Readonly<{
  id: string;
  errorId?: string;
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  onChange: (value: string) => void;
  placeholder: string;
  value: string;
}>) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <FieldGroup htmlFor={id} label={label} tone="soft">
      <FieldInput aria-describedby={errorId} aria-invalid={errorId ? true : undefined} ref={inputRef} autoComplete="off" className={styles.input} id={id} inputMode="decimal" num placeholder={placeholder} size="md"
        onBlur={() => setEditing(null)}
        {...decimalFieldProps((typed) => {
          setEditing(typed);
          const text = rangeInputText(typed);
          if (text !== null && text !== value) onChange(text);
        })}
        value={editing ?? value}
      />
    </FieldGroup>
  );
}
