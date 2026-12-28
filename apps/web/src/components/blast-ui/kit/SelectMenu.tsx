"use client";

import { Select } from "@base-ui/react/select";
import clsx from "clsx";
import { useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent } from "react";

import { useHasMouse } from "#web/components/ui-libraries/browser-prefs.ts";
import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import { CheckIcon } from "../Icons.tsx";
import menuStyles from "../BlastMenu.module.css";
import { closeMenuMotion, menuMotionMode, openMenuMotion } from "../menu-motion.ts";
import { kitSlots } from "./board-slots.ts";
import styles from "./SelectMenu.module.css";

type Choice = Readonly<{ value: string; label: string; disabled: boolean }>;
type NativeSelectProps = Omit<ComponentPropsWithRef<"select">, "style">;

const choicesOf = (select: HTMLSelectElement): Choice[] =>
  [...select.options].map(({ value, text, disabled }) => ({ value, label: text, disabled }));

/** Mac browsers open a select with these; Windows ones step through it. Here they open the menu everywhere. */
const OPEN_KEYS = new Set([" ", "ArrowDown", "ArrowUp"]);

/**
 * `SelectField`'s control. It is always the browser's `<select>`, so its label, form value, size and `onChange` are the
 * browser's too. With a mouse its list is Base UI's, in the look of the site's menus; a touch screen keeps the phone's own picker.
 */
export function SelectControl(props: NativeSelectProps) {
  return useHasMouse() ? <MouseSelect {...props} /> : <select {...props} />;
}

function MouseSelect({ ref, onMouseDown, onKeyDown, ...props }: NativeSelectProps) {
  const select = useRef<HTMLSelectElement | null>(null);
  const [choices, setChoices] = useState<readonly Choice[]>([]);
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);

  const show = (element: HTMLSelectElement) => {
    setChoices(choicesOf(element));
    setValue(element.value);
    setOpen(true);
  };
  const press = (event: MouseEvent<HTMLSelectElement>) => {
    onMouseDown?.(event);
    if (event.button !== 0 || event.defaultPrevented) return;
    // Keeps the browser's own list shut. It would have focused the control as well.
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    if (open) setOpen(false);
    else show(event.currentTarget);
  };
  const key = (event: KeyboardEvent<HTMLSelectElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || !OPEN_KEYS.has(event.key)) return;
    event.preventDefault();
    if (!event.repeat) show(event.currentTarget);
  };
  const choose = (next: string | null) => {
    const element = select.current;
    if (!element || next === null || next === element.value) return;
    element.value = next;
    element.dispatchEvent(new window.Event("change", { bubbles: true }));
  };

  return <>
    <select {...props} aria-expanded={open} aria-haspopup="listbox" onKeyDown={key} onMouseDown={press}
      ref={(element) => {
        select.current = element;
        if (typeof ref === "function") return ref(element);
        if (ref) ref.current = element;
      }} />
    <Select.Root modal={false} open={open} value={value} onValueChange={choose}
      onOpenChange={(next, { event }) => {
        // The control's own press closes the menu; closing it here as well would let that press open it again.
        if (!next && event.target instanceof Node && select.current?.contains(event.target)) return;
        setOpen(next);
      }}>
      <SelectList anchor={select} choices={choices} label={props["aria-label"]} open={open} />
    </Select.Root>
  </>;
}

function SelectList({ anchor, choices, label, open }: Readonly<{
  anchor: { readonly current: HTMLSelectElement | null };
  choices: readonly Choice[];
  label: string | undefined;
  open: boolean;
}>) {
  const container = usePortalContainer();
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (popup === null) return;
    const motion = { ...menuMotionMode(), phone: false };
    if (open) openMenuMotion(popup, motion);
    else closeMenuMotion(popup, motion);
  }, [open, popup]);

  return <Select.Portal container={container}>
    <Select.Positioner align="start" alignItemWithTrigger={false} anchor={anchor} className={menuStyles.positioner} collisionPadding={8}
      data-anchored="" positionMethod="fixed" side="bottom" sideOffset={6}>
      <Select.Popup aria-label={label ?? anchor.current?.labels[0]?.textContent ?? undefined}
        className={clsx("k-glass-thick", menuStyles.kit, menuStyles.popup, styles.list)} data-kit="" finalFocus={anchor} ref={setPopup}>
        {choices.map((choice) => <Select.Item className={clsx(kitSlots.menuItem, styles.item)} disabled={choice.disabled} key={choice.value} label={choice.label} value={choice.value}>
          <Select.ItemText className={styles.text}>{choice.label}</Select.ItemText>
          <Select.ItemIndicator className={styles.mark}><CheckIcon /></Select.ItemIndicator>
        </Select.Item>)}
      </Select.Popup>
    </Select.Positioner>
  </Select.Portal>;
}
