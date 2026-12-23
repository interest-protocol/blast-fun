"use client";

import clsx from "clsx";
import { useRef, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";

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

type FormAction =
  | Readonly<{ type?: "button"; onPress: () => void }>
  /** The form's own `onSubmit` acts. Enter in a field goes through the same checks as a press. */
  | Readonly<{ type: "submit"; onPress?: undefined }>;

export type MainActionProps = Pick<ComponentPropsWithRef<"button">, "id" | "ref" | "className" | "form" | "aria-describedby"> & FormAction & Readonly<{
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
}>;

/** The second tap of a double tap on a fix lands on the action it uncovered. */
const DOUBLE_TAP_MS = 500;

/** What a press would do now. */
type Offer = "act" | "fix" | "none";
type PressStart = Readonly<{ offer: Offer; at: number; keyed: boolean }>;

function offerOf(blocked: boolean, fixable: boolean): Offer {
  if (fixable) return "fix";
  return blocked ? "none" : "act";
}

/**
 * A press acts only on what the button offered when it began. Otherwise a finger down on "Not enough SUI" buys
 * if the balance lands before it lifts, and a held Enter keeps pressing by itself.
 */
function usePressStart(offer: Offer) {
  const start = useRef<PressStart | null>(null);
  const forget = () => { start.current = null; };
  return {
    forget,
    /** The start of the press this click ends. A click with none (a screen reader, Enter in a field) starts now. */
    take(event: MouseEvent): PressStart {
      const { current } = start;
      forget();
      const keyed = event.detail === 0;
      return current?.keyed === keyed ? current : { offer, at: event.nativeEvent.timeStamp, keyed };
    },
    handlers: {
      onBlur: forget,
      onPointerCancel: forget,
      onPointerDown(event: PointerEvent) { start.current = { offer, at: event.nativeEvent.timeStamp, keyed: false }; },
      onKeyDown(event: KeyboardEvent) {
        if (!event.repeat) start.current = { offer, at: event.nativeEvent.timeStamp, keyed: true };
        else if (event.key === "Enter") event.preventDefault();
      },
    },
  };
}

/**
 * The one main button of a form or sheet: full width, 48px, pink when a press acts. When it cannot act, the
 * button itself says why and what to do, where the trader already looks, and never beside it in small print.
 * It keeps the focus in every state. A long reason takes a second line rather than being cut.
 * Of the states given, the first of done, working, block and waiting shows.
 */
export function MainAction({ verb, block = null, waiting = false, working = null, done = null, onPress, className, ...props }: MainActionProps) {
  const fixedAt = useRef(-Infinity);
  const progress = done ?? working;
  const reason = progress === null ? block : null;
  const fix = reason?.fix;
  const wrong = reason?.tone === "wrong";
  const offer = offerOf(progress !== null || reason !== null || waiting, fix !== undefined);
  const start = usePressStart(offer);

  const press = (event: MouseEvent<HTMLButtonElement>) => {
    const { offer: offered, at } = start.take(event);
    const stale = offered !== offer || at - fixedAt.current < DOUBLE_TAP_MS;
    // A submit button must not send the form for a stale press, or before the fix has reached it.
    if (stale || fix) event.preventDefault();
    if (stale) return;
    if (!fix) return onPress?.();
    fixedAt.current = event.nativeEvent.timeStamp;
    fix();
  };
  const pressWhileOff = () => {
    start.forget();
    reason?.goTo?.();
  };

  return <>
    <KitButton
      {...props}
      {...start.handlers}
      aria-busy={(done === null && (working !== null || (waiting && !reason))) || undefined}
      aria-disabled={offer === "none"}
      block
      className={clsx(reason && !fix && styles.blocked, className)}
      onClick={press}
      onUnavailablePress={pressWhileOff}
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
