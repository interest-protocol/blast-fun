"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Tabs } from "@base-ui/react/tabs";
import clsx from "clsx";
import Link from "next/link";
import { useState, type ReactNode, type Ref } from "react";

import { HoverTip } from "./HoverTip.tsx";
import { KeyChip } from "./KeyChip.tsx";
import styles from "./Seg.module.css";

type AccessibleName = { "aria-label": string } | { "aria-labelledby": string };

type SegLook = {
  /** `sm` 28 px tall segments (toolbars), `md` 32 (the default), `lg` 40. */
  size?: "sm" | "md" | "lg";
  /** `.fit`: equal segments sized to the widest label. */
  fit?: boolean;
  /** `.float`: a larger control for floating over content. */
  float?: boolean;
  /** Segments padded to their labels, for many short labels in one row (a chart's 1m to 1w intervals). */
  tight?: boolean;
  /** 44 px tall on a phone, like the search field or button beside it. */
  touch?: boolean;
  /** `.in-glass`: kept for existing glass layouts. The segment surface is opaque in all contexts. */
  inGlass?: boolean;
  /** Layout only (flex basis, margins). */
  className?: string;
};

export type SegItem<V extends string> = Readonly<{
  value: V;
  /** What the segment shows. A radio segment renders it as given; a tab wraps it in `.k-label` so it can ellipsize. */
  label: ReactNode;
  /** A leading icon from `kit/icons.tsx`, or a coin image. */
  icon?: ReactNode;
  /** The name when the label alone is not enough ("1 hour" for "1h", a coin balance). */
  "aria-label"?: string;
  /** A tab's desktop hotkey chip; its shortcut also goes on the tab as `aria-keyshortcuts`. */
  hotkey?: string;
  /** The shortcut as announced, when the chip reads otherwise (chip "Alt 1", shortcut "Alt+1"). */
  keyshortcuts?: string;
  /** Tabs only: the pink dot of a list with something new in it (read out as ", new"). */
  dot?: boolean;
  /** Tabs only: the tab's id, so a panel drawn outside the tab row can be `aria-labelledby` it. */
  id?: string;
  /** Tabs only: the panel the tab shows, when it is drawn outside the tab row. */
  "aria-controls"?: string;
  /** Extra classes on the segment (`num` for figures). */
  className?: string;
  disabled?: boolean;
  /**
   * Why a disabled segment is off, naming it ("1h needs a longer range"). It keeps the segment focusable (`aria-disabled`,
   * never chosen) so hover and keyboard focus show the reason in a tip, and it is the segment's accessible name.
   */
  title?: string;
}>;

type Selection<V extends string> = {
  items: readonly SegItem<V>[];
  /** Controlled selection. */
  value?: V;
  /** Uncontrolled first selection; the first item when left out. */
  defaultValue?: V;
  onValueChange?: (value: V) => void;
};

/**
 * Holds the selection so the thumb can sit under it: the kit slides
 * `.k-thumb` by `--i` and sizes it by `--n`, which the module sets from
 * `data-i` and `data-n` (no inline style, so the server render needs none).
 */
function useSelection<V extends string>({
  items,
  value,
  defaultValue,
  onValueChange,
}: Selection<V>) {
  const [own, setOwn] = useState<V | undefined>(
    defaultValue ?? items[0]?.value,
  );
  const current = value ?? own;
  const index = Math.max(
    0,
    items.findIndex((item) => item.value === current),
  );
  const select = (next: V) => {
    if (value === undefined) setOwn(next);
    onValueChange?.(next);
  };
  return { current, index, select };
}

function segClasses({
  size = "md",
  fit = false,
  float = false,
  tight = false,
  touch = false,
  inGlass = false,
  className,
}: SegLook) {
  return clsx(
    "k-seg",
    styles.seg,
    size !== "md" && size,
    fit && "fit",
    float && "float",
    tight && styles.tight,
    touch && styles.touch,
    inGlass && "in-glass",
    className,
  );
}

export type SegProps<V extends string> = SegLook &
  Selection<V> &
  AccessibleName & {
    /** A hotkey chip for the whole control, floating above it (or `below`) on hover or keyboard focus. */
    hotkey?: Readonly<{ key: string; placement?: "above" | "below" }>;
    "aria-keyshortcuts"?: string;
    disabled?: boolean;
    /** The picked choice was pressed again, for a value that is only a default until it is pressed. */
    onRepick?: (value: V) => void;
    /** Words at the end of a form's line, a fill under the picked one only, as `Presets` draws them with `surface="toolbar"`. */
    plain?: boolean;
    ref?: Ref<HTMLDivElement>;
  };

/**
 * The board's segmented choice (`.k-seg` with `role="radiogroup"`): one of a
 * few options that changes what a view shows (List or Grid, a timeframe, a
 * coin to pay with). Base UI gives the radio semantics and arrow keys.
 */
export function Seg<V extends string>({
  items,
  value,
  defaultValue,
  onValueChange,
  onRepick,
  hotkey,
  size,
  fit,
  float,
  tight,
  touch,
  plain,
  inGlass,
  className,
  ...props
}: SegProps<V>) {
  const { current, index, select } = useSelection({
    items,
    value,
    defaultValue,
    onValueChange,
  });
  // Tab reaches the picked choice, or the first one that can be picked when that one is off.
  // Base UI leaves the tab stop on a disabled choice, so the keyboard would skip the whole switch.
  const reachable = items.filter((item) => !item.disabled || item.title !== undefined);
  const tabStop = reachable.find((item) => item.value === current) ?? reachable[0];
  return (
    <RadioGroup
      {...props}
      className={segClasses({ size, fit, float, tight, touch, inGlass, className: clsx(plain && styles.plain, className) })}
      data-i={index}
      data-n={items.length}
      onValueChange={(next) => { if (!items.some((item) => item.value === next && item.disabled)) select(next as V); }}
      value={current}
    >
      {/* While no choice is the value, none is marked. */}
      {items.some((item) => item.value === current) ? <span aria-hidden="true" className="k-thumb" /> : null}
      {hotkey ? (
        <KeyChip placement={hotkey.placement ?? "above"}>{hotkey.key}</KeyChip>
      ) : null}
      {items.map((item) => {
        const explained = item.disabled && item.title !== undefined;
        const segment = (
          <Radio.Root
            aria-disabled={explained || undefined}
            aria-label={explained ? item.title : item["aria-label"]}
            className={item.className}
            disabled={item.disabled && !explained}
            key={item.value}
            title={item.label == null ? item["aria-label"] : undefined}
            nativeButton
            onClick={item.value === current && onRepick ? () => onRepick(item.value) : undefined}
            render={<button type="button" />}
            tabIndex={item === tabStop ? 0 : -1}
            value={item.value}
          >
            {item.icon}
            {item.label}
          </Radio.Root>
        );
        return explained ? <HoverTip key={item.value} say={item.title}>{segment}</HoverTip> : segment;
      })}
    </RadioGroup>
  );
}

export type SegTabsProps<V extends string> = SegLook &
  Selection<V> &
  AccessibleName & {
    /**
     * Where each tab's key chip sits. `inline` (default) takes room in the tab;
     * `below` floats under it and shows on hover or keyboard focus, taking no room at rest.
     */
    hotkeyPlacement?: "inline" | "below";
  };

/**
 * The board's tab row (`.k-seg` with `role="tablist"`): switches between
 * lists of the same page (New, Graduating, Graduated). Base UI gives the tab
 * semantics, arrow keys and roving focus.
 */
export function SegTabs<V extends string>({
  items,
  value,
  defaultValue,
  onValueChange,
  size,
  fit,
  float,
  tight,
  touch,
  inGlass,
  className,
  hotkeyPlacement = "inline",
  ...props
}: SegTabsProps<V>) {
  const { current, index, select } = useSelection({
    items,
    value,
    defaultValue,
    onValueChange,
  });
  return (
    <Tabs.Root
      className={styles.root}
      onValueChange={(next) => select(next as V)}
      value={current}
    >
      <Tabs.List
        {...props}
        activateOnFocus
        className={segClasses({ size, fit, float, tight, touch, inGlass, className })}
        data-i={index}
        data-n={items.length}
      >
        <span aria-hidden="true" className="k-thumb" />
        {items.map((item) => (
          <Tabs.Tab
            aria-controls={item["aria-controls"]}
            aria-keyshortcuts={item.keyshortcuts ?? item.hotkey}
            aria-label={item["aria-label"]}
            className={item.className}
            disabled={item.disabled}
            id={item.id}
            key={item.value}
            value={item.value}
          >
            {item.icon}
            <span className="k-label">{item.label}</span>
            {item.dot ? (
              <>
                <span aria-hidden="true" className="tdot" />
                <span className="vh">, new</span>
              </>
            ) : null}
            {item.hotkey ? <KeyChip placement={hotkeyPlacement}>{item.hotkey}</KeyChip> : null}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}

export type SegLink = Readonly<{
  href: string;
  label: ReactNode;
  current: boolean;
  onFocus?: () => void;
  onMouseEnter?: () => void;
  /** Next is about to open the link in place. A click for a new tab never calls it. */
  onNavigate?: (event: { preventDefault: () => void }) => void;
}>;

/**
 * The same switch when each choice is a place (`.k-seg` as a `nav` of links): the address says which one is
 * current, and any of them opens in a new tab. While no link is current, none is marked.
 */
export function SegLinks({
  items,
  size,
  fit,
  className,
  ...props
}: Pick<SegLook, "size" | "fit" | "className"> & AccessibleName & { items: readonly SegLink[] }) {
  const index = items.findIndex((item) => item.current);
  return (
    <nav
      {...props}
      className={segClasses({ size, fit, className })}
      data-i={Math.max(0, index)}
      data-n={items.length}
    >
      {index < 0 ? null : <span aria-hidden="true" className="k-thumb" />}
      {items.map(({ current, label, ...link }) => (
        <Link {...link} aria-current={current ? "page" : undefined} key={link.href}>{label}</Link>
      ))}
    </nav>
  );
}
