"use client";

import clsx from "clsx";
import { useLayoutEffect, useRef, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";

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

export type MainActionProps = Pick<ComponentPropsWithRef<"button">, "id" | "ref" | "className" | "aria-describedby" | "aria-haspopup" | "aria-expanded"> & Readonly<{
  /** What the press does: "Buy PIP", "Place order". Its text, a hidden ticker included, is the button's name. */
  verb: ReactNode;
  /** Null once nothing stands in the way. */
  block?: ActionBlock | null;
  /** Off with no reason yet, while a price, balance or session is read. The verb stays, so no reason flashes past; words are read out. */
  waiting?: boolean | string;
  /** The step under way: "Placing order…". Blocks further presses. */
  working?: string | null;
  /** What just happened: "Bought". Shows a check. */
  done?: string | null;
  onPress: () => void;
  /** `onPress` runs as it was when the press began, so an order goes as it was on screen though a price moved before the release. */
  asPressed?: boolean;
}>;

/** The kit look of each state; a reason sits on the quiet fill. */
const VARIANTS = { blocked: "default", wrong: "default", fix: "ink", done: "primary" } as const;

/** The second tap of a double tap lands on whatever the first one uncovered. */
const DOUBLE_TAP_MS = 500;
/** A finger's click may come this long after it lifts. */
const TAP_DELAY_MS = 500;

type Act = Readonly<{ kind: "trade" | "fix" | "go"; run: () => void }>;

/** One finger, mouse or key on the button. */
type Press = Readonly<{
  /** The pointer's number, or the key. */
  id: number | string;
  /** What the button offered when the press began: null while off, and for a press that began elsewhere. */
  kind: Act["kind"] | null;
  /** What it did then. */
  run: Act["run"] | null;
  /** The button's words then, without the figures a live quote moves. */
  words: string;
  at: number;
  down: boolean;
}>;

/** When a press last did something, and the last one that found the button off, with the words it showed. */
type Recent = Readonly<{ actedAt: number; offAt: number; offWords: string }>;

/** What a button that goes leaves to the one that takes its place in the same update: a retry often draws a new form. */
let handedOver: Recent | null = null;

const wordsOf = (button: HTMLButtonElement) => button.textContent.replace(/[\d.,]+/g, "");

/**
 * A press does only what the button offered when it began (`act`, null while it is off). Otherwise a finger down
 * on "Not enough SUI" or "Sign in" buys if the button turns ready before it lifts, and a held Enter keeps
 * pressing by itself.
 */
function usePress(act: Act | null, asPressed: boolean) {
  const presses = useRef<readonly Press[]>([]);
  const recent = useRef<Recent>({ actedAt: -Infinity, offAt: -Infinity, offWords: "" });
  const kind = act?.kind ?? null;

  const isDown = (id: Press["id"]) => presses.current.some((press) => press.id === id && press.down);
  /** The second tap of a double tap: the first did something, or found the button off and saying something else. */
  const isSecondTap = (began: number, words: string) => {
    const { actedAt, offAt, offWords } = recent.current;
    return began - actedAt < DOUBLE_TAP_MS || (began - offAt < DOUBLE_TAP_MS && offWords !== words);
  };
  const seeOff = ({ currentTarget, nativeEvent }: SyntheticEvent<HTMLButtonElement>) => {
    recent.current = { ...recent.current, offAt: nativeEvent.timeStamp, offWords: wordsOf(currentTarget) };
  };
  useLayoutEffect(() => {
    if (handedOver) recent.current = handedOver;
    return () => {
      handedOver = recent.current;
      queueMicrotask(() => { handedOver = null; });
    };
  }, []);
  const keep = (isKept: (press: Press) => boolean) => { presses.current = presses.current.filter(isKept); };

  function begin(id: Press["id"], event: SyntheticEvent<HTMLButtonElement>, beganHere = true) {
    keep((press) => press.id !== id);
    if (kind === null) seeOff(event);
    presses.current = [...presses.current, { id, kind: beganHere ? kind : null, run: act?.run ?? null, words: wordsOf(event.currentTarget), at: event.nativeEvent.timeStamp, down: true }];
  }
  /** The click comes next, within `clickDelay`. */
  function end(id: Press["id"], event: SyntheticEvent<HTMLButtonElement>, clickDelay: number) {
    if (!isDown(id)) begin(id, event, false);
    const ended = presses.current.filter((press) => press.id === id).map((press) => ({ ...press, down: false }));
    presses.current = [...presses.current.filter((press) => press.id !== id), ...ended];
    setTimeout(() => keep((press) => !ended.includes(press)), clickDelay);
  }
  /** The press behind a click, or every press it may be when the browser does not say. A screen reader's click has none; a click that comes too late finds none either. */
  function take({ nativeEvent: click }: MouseEvent<HTMLButtonElement>): readonly Press[] {
    // Only a finger or a mouse counts its clicks.
    const source = click.detail > 0 ? "number" : "string";
    const pointerId = click instanceof window.PointerEvent ? click.pointerId : null;
    // A finger or mouse clicks once it has lifted: one still down, or let go somewhere else, did not click.
    const candidates = presses.current.filter(({ id, down }) => typeof id === source && (source === "string" || !down));
    const own = candidates.filter(({ id }) => id === pointerId);
    const behind = own.length > 0 ? own : candidates;
    const clicked = behind.find(({ down }) => !down);
    keep((press) => press !== clicked);
    return behind;
  }

  return {
    // Without it a key on an off button would not reach the handlers below.
    onUnavailablePress: seeOff,
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.isPrimary) begin(event.pointerId, event);
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      if (event.isPrimary) end(event.pointerId, event, TAP_DELAY_MS);
    },
    onPointerCancel(event: PointerEvent<HTMLButtonElement>) { keep(({ id }) => id !== event.pointerId); },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      const { key, repeat } = event;
      if (key !== "Enter" && key !== " ") return;
      if (repeat && key === "Enter") event.preventDefault();
      // A repeat with no press of its own: the key was already down when the focus arrived.
      if (!repeat || !isDown(key)) begin(key, event, !repeat);
    },
    onKeyUp(event: KeyboardEvent<HTMLButtonElement>) {
      // Enter clicked when it went down. Space clicks right after this event.
      if (event.key === "Enter") keep(({ id }) => id !== "Enter");
      if (event.key === " ") end(" ", event, 0);
    },
    onBlur() { keep(({ id }) => typeof id === "number"); },
    onClick(event: MouseEvent<HTMLButtonElement>) {
      const { buttons, detail, timeStamp } = event.nativeEvent;
      // Another mouse button is still down: the browser never said when this press began.
      if (buttons !== 0) return;
      const words = wordsOf(event.currentTarget);
      const behind = take(event);
      const began = Math.min(timeStamp, ...behind.map(({ at }) => at));
      if (act === null || isSecondTap(began, words)) return;
      if (behind.some((press) => press.kind !== kind || press.words !== words)) return;
      // Which press this click ends is not known, so neither is what was on screen when it began. Only a screen reader's click has no press.
      if (asPressed && behind.length !== 1 && (detail > 0 || behind.length > 1)) return;
      recent.current = { ...recent.current, actedAt: timeStamp };
      const run = asPressed ? behind[0]?.run : null;
      (run ?? act.run)();
    },
  };
}

/**
 * The one main button of a form or sheet: full width, 48px, pink when a press acts. When it cannot act, the
 * button itself says why and what to do, where the trader already looks, and never beside it in small print.
 * It keeps the focus in every state. A long reason takes a second line rather than being cut.
 */
export function MainAction({ verb, block, waiting, working, done, onPress, asPressed = false, className, ...props }: MainActionProps) {
  const { words, spoken = "", look, act = null, busy } = stateOf({ verb, block, waiting, working, done, onPress });
  const pressHandlers = usePress(act, asPressed);
  return <>
    <KitButton
      {...props}
      {...pressHandlers}
      aria-busy={busy}
      aria-disabled={act === null}
      block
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
function stateOf({ verb, block, waiting, working, done, onPress }: Omit<MainActionProps, "className" | "asPressed">): State {
  if (done) return { words: done, spoken: done, look: "done" };
  if (working) return { words: working, spoken: working, busy: true };
  if (block) {
    const { reason, tone, fix, goTo } = block;
    if (fix) return { words: reason, spoken: reason, look: "fix", act: { kind: "fix", run: fix } };
    return { words: reason, spoken: reason, look: tone === "wrong" ? "wrong" : "blocked", ...(goTo && { act: { kind: "go", run: goTo } }) };
  }
  if (waiting) return { words: verb, spoken: typeof waiting === "string" ? waiting : undefined, busy: true };
  return { words: verb, act: { kind: "trade", run: onPress } };
}
