"use client";

import clsx from "clsx";
import { useRef, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";

import { useStateReveal } from "./form-motion.tsx";
import { guardDoubleTap, isSecondTap } from "./double-tap.ts";
import { AlertCircleIcon } from "../Icons.tsx";
import { KitButton } from "./KitButton.tsx";
import { Spinner } from "./Spinner.tsx";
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

export type MainActionProps = Pick<ComponentPropsWithRef<"button">, "id" | "ref" | "type" | "className" | "aria-describedby" | "aria-haspopup" | "aria-expanded"> & Readonly<{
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
  /** The press buys, so the mouse carries the bolt over the button while it is ready. */
  buys?: boolean;
  /** `onPress` runs as it was when the press began, so an order goes as it was on screen though a price moved before the release. */
  asPressed?: boolean;
  /** What a press sends, such as the coin, amount and address. A press that began on other terms does nothing. */
  terms?: string;
}>;

/** The kit look of each state; a reason sits on the quiet fill. */
const VARIANTS = { blocked: "default", wrong: "default", waiting: "default", fix: "ink", done: "primary" } as const;

/** A finger's click may come this long after it lifts. */
const TAP_DELAY_MS = 500;
/** A mouse's comes right away, or not at all: the middle button, or a press that began beside the button. */
const MOUSE_DELAY_MS = 50;

type Act = Readonly<{ kind: "trade" | "fix" | "go"; run: () => void }>;

/** One finger, mouse or key on the button. */
type Press = Readonly<{
  /** The pointer's number, or the key. */
  id: number | string;
  /** What the button offered when the press began: null while off, and for a press that began elsewhere. */
  kind: Act["kind"] | null;
  /** What it did then. */
  run: Act["run"] | null;
  /** The button's words then, without the figures a live quote moves, and its terms. */
  offer: string;
  /** Where the button stood then, and how far what holds it was scrolled. */
  place: DOMRect;
  scrolled: number;
  at: number;
  down: boolean;
  /** Its click is overdue. It may still come, until the button is pressed again. */
  late?: boolean;
}>;

const offerOf = (button: HTMLButtonElement, terms: string) => `${button.textContent.replace(/[\d.,]+/g, "")} ${terms}`;

/** A button may move this far under a finger that is never quite still, and what holds it may scroll this far. The finger itself stays on the button, or it does not press. */
const DRIFT_PX = 8;
const scrollOf = (button: Element) => {
  let scrolled = 0;
  for (let at = button.parentElement; at; at = at.parentElement) scrolled += at.scrollTop;
  return scrolled;
};
/** What a sheet or dialog is marked with while it leaves, and a part that is put away. A dialog opened again before it was gone keeps `data-ending-style` for a frame. */
const LEAVING = "[data-closing], [data-closed], [data-ending-style]:not([data-open]), [inert]";

/** Whether a finger or mouse is on `place`. A page that is not drawn has no places to miss. */
const isOn = ({ left, right, top, bottom, width }: DOMRect, { clientX, clientY }: PointerEvent) =>
  width === 0 || (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom);

/** A second finger never clicks, nor does a mouse's right button. */
const canClick = ({ isPrimary, button }: PointerEvent<HTMLButtonElement>) => isPrimary && button === 0;

/**
 * A press does only what the button offered when it began (`act`, null while it is off). Otherwise a finger down
 * on "Not enough SUI" or "Sign in" buys if the button turns ready before it lifts, and a held Enter keeps
 * pressing by itself. Lifting off the button, or while its sheet closes, does nothing.
 */
export function usePress(act: Act | null, { asPressed, terms }: Readonly<{ asPressed: boolean; terms: string }>) {
  const presses = useRef<readonly Press[]>([]);
  const kind = act?.kind ?? null;

  const isDown = (id: Press["id"]) => presses.current.some((press) => press.id === id && press.down);
  const keep = (isKept: (press: Press) => boolean) => { presses.current = presses.current.filter(isKept); };

  function begin(id: Press["id"], event: SyntheticEvent<HTMLButtonElement>, beganHere = true) {
    // One that lifted may still wait for its click, and the next touch can carry the same number.
    keep((press) => !press.late && (press.id !== id || !press.down));
    presses.current = [...presses.current, { id, kind: beganHere ? kind : null, run: act?.run ?? null, offer: offerOf(event.currentTarget, terms), place: event.currentTarget.getBoundingClientRect(), scrolled: scrollOf(event.currentTarget), at: event.nativeEvent.timeStamp, down: true }];
  }
  /**
   * The finger or mouse left the button, the button moved, or the press became a scroll: a way out, so its click does
   * nothing, also when everything is back in place by then. A finger's events stay with the button wherever it goes,
   * and a sheet that is pulled takes the button along.
   */
  function voidIfOff(event: PointerEvent<HTMLButtonElement>) {
    if (!isDown(event.pointerId)) return;
    const button = event.currentTarget;
    const now = button.getBoundingClientRect();
    const stays = ({ place, scrolled }: Press) => isOn(now, event) && [now.left - place.left, now.top - place.top, scrollOf(button) - scrolled].every((moved) => Math.abs(moved) <= DRIFT_PX);
    presses.current = presses.current.map((press) => press.id !== event.pointerId || !press.down || stays(press) ? press : { ...press, kind: null });
  }
  /** The click comes next, within `clickDelay`. On a slow page it can come later: terms are compared at the click, so the last press may wait for it. */
  function end(id: Press["id"], event: SyntheticEvent<HTMLButtonElement>, clickDelay: number) {
    if (!isDown(id)) begin(id, event, false);
    const ended = { ...presses.current.find((press) => press.id === id && press.down)!, down: false };
    presses.current = [...presses.current.filter((press) => press.id !== id || !press.down), ended];
    const mayWait = typeof id === "number" && terms !== "" && !asPressed;
    setTimeout(() => {
      const waits = mayWait && presses.current.at(-1) === ended;
      presses.current = presses.current.flatMap((press) => press !== ended ? press : waits ? { ...press, late: true } : []);
    }, clickDelay);
  }
  /** The press behind a click, or every press it may be when the browser does not say. A screen reader's click has none; a click that comes too late finds none either. */
  function take({ nativeEvent: click }: MouseEvent<HTMLButtonElement>): readonly Press[] {
    // Only a finger or a mouse counts its clicks.
    const source = click.detail > 0 ? "number" : "string";
    const { pointerId, pointerType } = click instanceof window.PointerEvent ? click : { pointerId: -1, pointerType: "" };
    // Enter clicks when it goes down, every other press once it has lifted: one still down, let go somewhere else, or put down since did not click.
    const candidates = presses.current.filter(({ id, down, at }) => typeof id === source && (id === "Enter" || !down) && at <= click.timeStamp);
    const own = candidates.filter(({ id }) => id === pointerId);
    // A click that names its finger or mouse ends that one's press, or one too old to be remembered: never another's.
    const named = source === "number" && (pointerType !== "" || pointerId > 0);
    const behind = own.length > 0 || named ? own : candidates;
    // Which one of several clicked is not known, so each stays until its own time is up.
    if (behind.length === 1) keep((press) => press.down || press !== behind[0]);
    return behind;
  }

  return {
    onOffClick(event: MouseEvent<HTMLButtonElement>) {
      take(event);
      guardDoubleTap(event);
    },
    /** Lets a key on an off button reach the handlers below, so its release does not trade once the button is ready. */
    onUnavailablePress() {},
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (canClick(event)) begin(event.pointerId, event);
    },
    onPointerMove: voidIfOff,
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      voidIfOff(event);
      if (canClick(event)) end(event.pointerId, event, event.pointerType === "mouse" ? MOUSE_DELAY_MS : TAP_DELAY_MS);
    },
    /** A menu that opens under a press takes it over, whether or not the browser says so. */
    onContextMenu() { presses.current = presses.current.map((press) => typeof press.id === "number" ? { ...press, kind: null } : press); },
    onPointerCancel(event: PointerEvent<HTMLButtonElement>) { keep(({ id, down }) => id !== event.pointerId || !down); },
    /** A finger's button lets go of it only once it has lifted; before that, something else took the finger. */
    onLostPointerCapture(event: PointerEvent<HTMLButtonElement>) {
      presses.current = presses.current.map((press) => (press.id === event.pointerId && press.down ? { ...press, kind: null } : press));
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      const { key, repeat } = event;
      if (key !== "Enter" && key !== " ") return;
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
      if (buttons !== 0) {
        guardDoubleTap(event);
        return;
      }
      const offer = offerOf(event.currentTarget, terms);
      const behind = take(event);
      const began = Math.min(timeStamp, ...behind.map(({ at }) => at));
      if (act === null || isSecondTap(began) || event.currentTarget.closest(LEAVING)) return;
      guardDoubleTap(event);
      if (behind.some((press) => press.kind !== kind || press.offer !== offer)) return;
      // Which press this click ends is not known, so neither is what was on screen when it began. Only a screen reader's click has no press.
      const exact = asPressed || terms !== "";
      if (exact && behind.length !== 1 && (detail > 0 || behind.length > 1)) return;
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
export function MainAction({ verb, block, waiting, working, done, onPress, buys = false, asPressed = false, terms = "", className, ...props }: MainActionProps) {
  const { words, spoken = "", look, act = null, busy } = stateOf({ verb, block, waiting, working, done, onPress });
  const pressHandlers = usePress(act, { asPressed, terms });
  const shown = useRef<HTMLSpanElement>(null);
  useStateReveal(stepOf(words, look, Boolean(working)), shown);
  return <>
    <KitButton
      {...props}
      {...pressHandlers}
      aria-busy={busy}
      aria-disabled={act === null}
      block
      data-cursor={buys && act?.kind === "trade" ? "buy" : undefined}
      className={clsx(styles.main, (look === "blocked" || look === "wrong" || look === "waiting") && styles.blocked, look === "waiting" && styles.waiting, className)}
      size="xl"
      status={look === "done" ? "done" : "idle"}
      variant={look ? VARIANTS[look] : "primary"}
      wrap
    >
      <span className={clsx("num", styles.words)} ref={shown}>
        {look === "wrong" ? <AlertCircleIcon strokeWidth={2.2} className={styles.warning} /> : null}
        {busy ? <span className={styles.ring}><Spinner weight="thin" /></span> : null}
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

/** What the button is saying, so its words fade in when that changes. A price being read again, or a figure a live quote moves, is no change. */
const stepOf = (words: ReactNode, look: State["look"], working: boolean) =>
  (look && look !== "waiting") || working ? `${look ?? "working"} ${typeof words === "string" ? words.replace(/[\d.,]+/g, "") : ""}` : "ready";

/** One state at a time: of those given, the first of done, working, block and waiting shows. */
function stateOf({ verb, block, waiting, working, done, onPress }: Omit<MainActionProps, "className" | "buys" | "asPressed" | "terms">): State {
  if (done) return { words: done, spoken: done, look: "done" };
  if (working) return { words: working, spoken: working, busy: true };
  if (block) {
    const { reason, tone, fix, goTo } = block;
    if (fix) return { words: reason, spoken: reason, look: "fix", act: { kind: "fix", run: fix } };
    return { words: reason, spoken: reason, look: tone === "wrong" ? "wrong" : "blocked", ...(goTo && { act: { kind: "go", run: goTo } }) };
  }
  if (waiting) return { words: verb, spoken: typeof waiting === "string" ? waiting : undefined, look: "waiting", busy: true };
  return { words: verb, act: { kind: "trade", run: onPress } };
}
