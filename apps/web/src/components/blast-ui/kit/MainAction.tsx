"use client";

import clsx from "clsx";
import { useRef, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";

import { AlertIcon } from "./icons-overlay.tsx";
import { KitButton } from "./KitButton.tsx";
import styles from "./MainAction.module.css";

/** Why the main button cannot act yet, in the words it shows. */
export type ActionBlock = Readonly<{
  /** Replaces the verb: what to do ("Enter an amount") or what is wrong ("Not enough SUI"). No full stop. */
  reason: string;
  /** `fill` (default): something is still missing. `wrong`: what was entered cannot go through; it gets a warning mark. */
  tone?: "fill" | "wrong";
  /** A press solves it, and `reason` names what the press does ("Use $5 minimum"). It never runs the action itself. */
  fix?: () => void;
  /** Without a fix, where a press leads: focus the field to fill in, open the part of the form that holds it, or read a balance again. */
  goTo?: () => void;
}>;

export type MainActionProps = Pick<ComponentPropsWithRef<"button">, "id" | "ref" | "className" | "aria-describedby"> & Readonly<{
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

/** The kit look of each state; a reason sits on the quiet fill. */
const VARIANTS = { blocked: "default", wrong: "default", fix: "ink", done: "primary" } as const;

/** The second tap of a double tap on a fix lands on the action it uncovered. */
const DOUBLE_TAP_MS = 500;

type Act = Readonly<{ kind: "trade" | "fix" | "go"; run: () => void }>;
/** A press when it began: `words` are the button's own, without the figures a live quote moves. */
type PressStart = Readonly<{ kind: Act["kind"] | null; words: string; at: number }>;

const wordsOf = (button: HTMLButtonElement) => button.textContent.replace(/[\d.,]+/g, "");

/**
 * A press does only what the button offered when it began (`act`, null while it is off). Otherwise a finger down
 * on "Not enough SUI" or "Sign in" buys if the button turns ready before it lifts, and a held Enter keeps
 * pressing by itself.
 */
function usePress(act: Act | null) {
  const pointer = useRef<PressStart | null>(null);
  /** Enter and Space, while they are down. */
  const keys = useRef<Readonly<Record<string, PressStart | undefined>>>({});
  const fixedAt = useRef(-Infinity);
  const kind = act?.kind ?? null;
  const now = (event: SyntheticEvent<HTMLButtonElement>): PressStart => ({ kind, words: wordsOf(event.currentTarget), at: event.nativeEvent.timeStamp });

  /** Where the press behind a click began. A screen reader's click has none: it begins and ends here. */
  const startsOf = (event: MouseEvent<HTMLButtonElement>): readonly PressStart[] => {
    // Only a finger or a mouse counts its clicks.
    if (event.detail > 0) {
      const start = pointer.current ?? now(event);
      pointer.current = null;
      return [start];
    }
    // With two keys down, which one clicked is unknown, so both count.
    const starts = Object.values(keys.current).filter((start) => start !== undefined);
    return starts.length > 0 ? starts : [now(event)];
  };

  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.isPrimary) pointer.current = now(event);
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      const { key, repeat } = event;
      if (key !== "Enter" && key !== " ") return;
      if (repeat && key === "Enter") event.preventDefault();
      // A key already down when the focus arrived did not press this button.
      if (!keys.current[key]) keys.current = { ...keys.current, [key]: { ...now(event), ...(repeat && { kind: null }) } };
    },
    onKeyUp({ key }: KeyboardEvent<HTMLButtonElement>) {
      // Space clicks right after this event.
      setTimeout(() => { keys.current = { ...keys.current, [key]: undefined }; });
    },
    onBlur() { keys.current = {}; },
    onClick(event: MouseEvent<HTMLButtonElement>) {
      const { words, at } = now(event);
      const fresh = startsOf(event).every((start) => start.kind === kind && start.words === words && start.at - fixedAt.current >= DOUBLE_TAP_MS);
      if (act === null || !fresh) return;
      if (act.kind === "fix") fixedAt.current = at;
      act.run();
    },
  };
}

/**
 * The one main button of a form or sheet: full width, 48px, pink when a press acts. When it cannot act, the
 * button itself says why and what to do, where the trader already looks, and never beside it in small print.
 * It keeps the focus in every state. A long reason takes a second line rather than being cut.
 */
export function MainAction({ verb, block, waiting, working, done, onPress, className, ...props }: MainActionProps) {
  const { words, spoken = "", look, act = null, busy } = stateOf({ verb, block, waiting, working, done, onPress });
  const pressHandlers = usePress(act);
  return <>
    <KitButton
      {...props}
      {...pressHandlers}
      aria-busy={busy}
      aria-disabled={act === null}
      block
      onUnavailablePress={seePress}
      className={clsx((look === "blocked" || look === "wrong") && styles.blocked, className)}
      size="xl"
      status={look === "done" ? "done" : "idle"}
      variant={look ? VARIANTS[look] : "primary"}
      wrap
    >
      <span className={clsx("num", styles.words)}>
        {look === "wrong" ? <AlertIcon className={styles.warning} /> : null}
        {words}
      </span>
    </KitButton>
    <span className="vh" role="status">{spoken}</span>
  </>;
}

/** Lets a key on an off button reach `usePress`: Firefox still clicks when Space lifts. */
const seePress = () => {};

type State = Readonly<{
  words: ReactNode;
  /** Read out when it appears. */
  spoken?: string;
  look?: keyof typeof VARIANTS;
  /** What a press does. Without it the button is off. */
  act?: Act;
  busy?: true;
}>;

/** One state at a time: of those given, the first of done, working, block and waiting shows. */
function stateOf({ verb, block, waiting, working, done, onPress }: Omit<MainActionProps, "className">): State {
  if (done) return { words: done, spoken: done, look: "done" };
  if (working) return { words: working, spoken: working, busy: true };
  if (block) {
    const { reason, tone, fix, goTo } = block;
    if (fix) return { words: reason, spoken: reason, look: "fix", act: { kind: "fix", run: fix } };
    return { words: reason, spoken: reason, look: tone === "wrong" ? "wrong" : "blocked", ...(goTo && { act: { kind: "go", run: goTo } }) };
  }
  if (waiting) return { words: verb, busy: true };
  return { words: verb, act: { kind: "trade", run: onPress } };
}
