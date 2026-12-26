"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useId, useState, type KeyboardEvent } from "react";

import { diagnosticMessage } from "#web/lib/errors.ts";

import { TRADE_PATH } from "../../../nav.ts";
import { DiagnosticText } from "../../../DiagnosticText.tsx";
import { Chip } from "../../../kit/Chip.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTitle } from "../../../kit/KitDialog.tsx";
import styles from "./DesktopHotkeys.module.css";
import { DESKTOP_TAB_ORDER, type DesktopHomeTab } from "./desktop-tabs.ts";
import { DEFAULT_HOTKEYS, HOME_CONTROLS, HOME_NAVIGATION, hotkeyName, hotkeyOf, hotkeysChanged, keysInOrder, setHotkey, type HomeAction, type HomeHotkeys, type HotkeyId } from "./hotkeys.ts";
import keyStyles from "./key-capture.module.css";

export type DesktopHotkeysProps = Readonly<{
  keys: HomeHotkeys;
  /** The tabs in the user's order: the dialog's Tabs group follows it. */
  tabOrder: readonly DesktopHomeTab[];
  /** The keys after a change or Reset; the screen keeps them (the board saves "blast.keys"). */
  onChange: (keys: HomeHotkeys) => void;
  /** Actions unavailable in this session: their rows stay out; their keys still clash. */
  hidden?: readonly HomeAction[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}>;

/**
 * Desktop Home's Hotkeys: every key Home answers to, each one changeable in place (press its chip,
 * then a key; Escape cancels), and Reset. Opened from settings, Search or `?`.
 */
export function DesktopHotkeys({ hotkeys }: Readonly<{ hotkeys: DesktopHotkeysProps }>) {
  const { keys, tabOrder, onChange, hidden = [] } = hotkeys;
  const [editing, setEditing] = useState<HotkeyId | null>(null);
  const [error, setError] = useState<Readonly<{ id: HotkeyId; text: string }> | null>(null);
  const [message, setMessage] = useState("");
  const uid = useId();
  const dialogId = `${uid}-dialog`;

  const setOpen = (open: boolean) => {
    setEditing(null);
    setError(null);
    setMessage("");
    hotkeys.onOpenChange(open);
  };

  const capture = (id: HotkeyId) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (editing !== id) return;
    const { key } = event;
    if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta" || key === "CapsLock") return;
    if (key === "Tab") {
      setEditing(null);
      setError(null);
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "Escape") {
      setEditing(null);
      setError(null);
      setMessage("Hotkey unchanged");
      return;
    }
    const change = setHotkey(keys, id, key, event.altKey);
    if ("why" in change) {
      setError({ id, text: diagnosticMessage(change.why, { code: "invalid_home_hotkey" }) });
      setMessage(change.why);
      return;
    }
    if (change.keys !== keys) onChange(change.keys);
    setEditing(null);
    setError(null);
    setMessage(change.said);
  };

  const resetKeys = { ...DEFAULT_HOTKEYS, tabs: keysInOrder(DESKTOP_TAB_ORDER, tabOrder, DEFAULT_HOTKEYS.tabs) };
  const canReset = hotkeysChanged(keys, resetKeys);
  // Trade has a key only where the page is built.
  const off = new Set([...hidden, ...TRADE_PATH ? [] : ["trade" as const]]);
  const actionRows = (actions: readonly HomeAction[]) => actions.filter(action => !off.has(action)).map((action): HotkeyId => `a:${action}`);
  const groups: readonly Readonly<{ title: string; rows: readonly HotkeyId[] }>[] = [
    { title: "Tabs", rows: tabOrder.map((tab): HotkeyId => `t:${tab}`) },
    { title: "Navigation", rows: actionRows(HOME_NAVIGATION) },
    { title: "Actions", rows: actionRows(HOME_CONTROLS) },
  ];

  return (
    <KitDialog onOpenChange={setOpen} open={hotkeys.open}>
      <KitDialogPopup className={styles.hotkeys} id={dialogId} initialFocus={() => document.getElementById(dialogId)} strongBackdrop wide>
        <KitDialogHeader>
          <div className={styles.hotkeysHeader}>
            <KitDialogTitle>Hotkeys</KitDialogTitle>
            <KitButton aria-disabled={!canReset} size="sm" variant="text"
              onClick={() => {
                if (!canReset) return;
                onChange(resetKeys);
                setEditing(null);
                setError(null);
                setMessage("Shortcuts reset");
                document.getElementById(dialogId)?.querySelector<HTMLElement>(".tb-kb")?.focus();
              }}>Reset</KitButton>
          </div>
        </KitDialogHeader>
        {groups.map((group, index) => (
          <div className="ky-g" key={group.title}>
              <span className="ky-gh" id={`${uid}-g${index}`}>{group.title}</span>
              <ul aria-labelledby={`${uid}-g${index}`} className={clsx("tb-list", styles.hotkeysList)}>
                {group.rows.map((id) => {
                  const name = id === "a:account" && off.has("pay") ? "Home settings" : hotkeyName(id);
                  const key = hotkeyOf(keys, id);
                  const edit = editing === id;
                  const errId = `${uid}-e-${id.replace(":", "-")}`;
                  return (
                    <li className="ky-r" data-ky={id} key={id}>
                      <span className="tb-n">{name}</span>
                      <span className="tb-k">
                        <Chip aria-describedby={errId} aria-label={edit ? `Press a key for ${name}, Escape cancels` : `${name} hotkey, ${key}. Change`}
                          className={clsx(kitSlots.hotkey, keyStyles.key)} onKeyDown={capture(id)} pressed={edit}
                          onClick={() => {
                            setEditing(edit ? null : id);
                            setError(null);
                            setMessage(edit ? "Hotkey unchanged" : `Press a key for ${name}`);
                          }}>{edit ? "Press a key" : key}</Chip>
                      </span>
                      <span className={clsx("tb-err", styles.hotkeyError)} id={errId}>{error?.id === id ? <DiagnosticText message={error.text} /> : null}</span>
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
        <span className={styles.menuKeys}>Menus · ↑ ↓ Move · Enter Select · Esc Close</span>
        <span className="vh" role="status">{message}</span>
      </KitDialogPopup>
    </KitDialog>
  );
}
