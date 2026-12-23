"use client";

import clsx from "clsx";
import { useRef, type ComponentPropsWithRef, type MouseEvent, type ReactNode } from "react";

import { AlertIcon } from "./icons-overlay.tsx";
import { KitButton } from "./KitButton.tsx";
import styles from "./MainAction.module.css";

/** Why the main button cannot act yet, in the words it shows. */
export type ActionBlock = Readonly<{
  /** Replaces the verb: what to do ("Enter an amount") or what is wrong ("Not enough SUI"). No full stop. */
  reason: string;
  /** `fill` (default): something is still missing. `wrong`: what was entered cannot go through; it gets a warning mark and is read out. */
  tone?: "fill" | "wrong";
  /** A press solves it, and `reason` names what the press does ("Use $5 minimum"). It never runs the action itself. */
  fix?: () => void;
  /** Without a fix, where a press leads: focus the field to fill in, open the part of the form that holds it, or read a balance again. */
  goTo?: () => void;
}>;

export type MainActionProps = Omit<
  ComponentPropsWithRef<"button">,
  "style" | "children" | "onClick" | "disabled" | "aria-disabled" | "aria-busy" | "aria-label"
> & Readonly<{
  /** What the press does: "Buy PIP", "Place order". Its text, a hidden ticker included, is the button's name. */
  verb: ReactNode;
  /** Null once nothing stands in the way. */
  block?: ActionBlock | null;
  /** Off with no reason yet, while a balance or session is read. The verb stays, so no reason flashes past. */
  waiting?: boolean;
  /** The step under way: "Placing order…". Blocks further presses. */
  working?: string | null;
  /** What just happened: "Bought". Shows a check. */
  done?: string | null;
  onPress: () => void;
}>;

/** The second tap of a double tap on a fix lands on the action it uncovered. */
const DOUBLE_TAP_MS = 500;

/**
 * The one main button of a form or sheet: full width, 48px, pink when a press acts. When it cannot act, the
 * button itself says why and what to do, where the trader already looks, and never beside it in small print.
 * It keeps the focus in every state. A long reason takes a second line rather than being cut.
 */
export function MainAction({ verb, block = null, waiting = false, working = null, done = null, onPress, className, ...props }: MainActionProps) {
  const fixedAt = useRef(-Infinity);
  const progress = done ?? working;
  const reason = progress === null ? block : null;
  const fix = reason?.fix;
  const wrong = reason?.tone === "wrong";

  const press = (event: MouseEvent<HTMLButtonElement>) => {
    const doubleTap = event.timeStamp - fixedAt.current < DOUBLE_TAP_MS;
    // A submit button must not send the form before the fix has reached it.
    if (doubleTap || fix) event.preventDefault();
    if (doubleTap) return;
    if (!fix) return onPress();
    fixedAt.current = event.timeStamp;
    fix();
  };

  return <>
    <KitButton
      {...props}
      aria-busy={(working !== null && done === null) || undefined}
      aria-disabled={reason ? !fix : waiting}
      block
      className={clsx(reason && !fix && styles.blocked, className)}
      onClick={press}
      onUnavailablePress={reason?.goTo}
      size="xl"
      status={done === null ? "idle" : "done"}
      variant={fix ? "ink" : "primary"}
      wrap
    >
      <span className={clsx("num", styles.words)}>
        {wrong && !fix ? <AlertIcon className={styles.warning} /> : null}
        {progress ?? reason?.reason ?? verb}
      </span>
    </KitButton>
    <span className="vh" role="status">{progress ?? (wrong ? reason.reason : "")}</span>
  </>;
}
