/*
 * The hand on the board. The press (`BuyModePress`) knows one mouse with two buttons. This stands between it and the
 * window and hands it a finger as that mouse: the left button while a tap buys, the right one while it sells. A finger
 * also swipes, so it presses only while it lies still, and it trades only when it lifts from where it came down, with
 * the same square still under it.
 */
import type { BoardHand, BoardSide } from "#web/components/blast-ui/blocks/home/board/BoardView.tsx";
import type { BuyModeFaceHandle } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import type { FeelEventTarget, FeelScope } from "#web/components/blast-feel/feel-scope.ts";

/** A finger that lies still this long is no swipe: the square may show what it would trade. */
export const REST_MS = 100;
/** A finger that went further than this trades nothing. */
export const STILL_PX = 10;
/** Nor does a flick: this far, faster than this, in pixels per millisecond. */
export const FLICK_PX = 5;
export const FLICK_SPEED = .16;
/** A finger that comes down this soon after the squares moved only stops them. */
export const GLIDE_MS = 100;

export type BoardHandHost = Readonly<{
  scope: Pick<FeelScope, "after" | "clear" | "on">;
  /** The window. */
  events: FeelEventTarget;
  /** The hand the board is drawn for, and what its tap does. */
  hand: () => BoardHand;
  side: () => BoardSide;
  /** The other hand came down. It only changes the board: that press trades nothing. */
  onHand: (hand: BoardHand) => void;
  /** The square there. */
  faceOf: (target: EventTarget | null) => BuyModeFaceHandle | null;
  /** What lies there now. A finger's own events name what it came down on, wherever that and the finger went since. */
  under: (at: Pick<PointerEvent, "clientX" | "clientY">) => EventTarget | null;
  now: () => number;
}>;

type Finger = Readonly<{ down: PointerEvent; target: EventTarget | null; side: BoardSide; timer: number }>;
type Heard = Readonly<{ type: string; listener: EventListener; pass: EventListener }>;

const handOf = ({ pointerType }: PointerEvent): BoardHand => pointerType === "mouse" ? "mouse" : "finger";
/** `button` and `buttons` of the mouse button that trades each side. */
const BUTTON: Readonly<Record<BoardSide, Readonly<{ button: number; buttons: number }>>> = { buy: { button: 0, buttons: 1 }, sell: { button: 2, buttons: 2 } };
const wayOf = ({ down }: Finger, { clientX, clientY }: PointerEvent) => Math.hypot(clientX - down.clientX, clientY - down.clientY);

export class BoardHandEvents implements FeelEventTarget {
  readonly #host: BoardHandHost;
  readonly #heard = new Set<Heard>();
  #finger: Finger | null = null;
  /** The press heard the finger that is down. */
  #given = false;
  /** The press that brought the other hand. */
  #change: Event | null = null;
  #glidedAt = Number.NEGATIVE_INFINITY;

  constructor(host: BoardHandHost) {
    this.#host = host;
    const { scope, events, now } = host;
    scope.on<PointerEvent>(events, "pointerdown", (event) => this.#down(event));
    scope.on<PointerEvent>(events, "pointermove", (event) => this.#move(event));
    scope.on<PointerEvent>(events, "pointerup", (event) => this.#up(event));
    scope.on<PointerEvent>(events, "pointercancel", (event) => { if (this.#owns(event)) this.#drop(event); });
    scope.on<MouseEvent>(events, "contextmenu", (event) => { if (host.hand() === "finger" && host.faceOf(event.target)) event.preventDefault(); });
    scope.on<Event>(events, "scroll", () => { this.#glidedAt = now(); }, { capture: true, passive: true });
  }

  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void {
    const pass: EventListener = (event) => { if (this.#passes(event)) listener(this.#seen(event)); };
    this.#heard.add({ type, listener, pass });
    this.#host.events.addEventListener(type, pass, options);
  }

  removeEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions): void {
    const gone = [...this.#heard].find((one) => one.type === type && one.listener === listener);
    if (!gone) return;
    this.#heard.delete(gone);
    this.#host.events.removeEventListener(type, gone.pass, options);
  }

  /**
   * The press hears the mouse as it is. Of a finger it hears only what `#give` makes of it, and nothing of the menu a
   * phone opens under one that stays: that is no right click, and the finger still holds its trade.
   */
  #passes(event: Event): boolean {
    if (event.type === "contextmenu") return this.#host.hand() === "mouse";
    return !("pointerType" in event) || !event.type.includes("pointer") || (handOf(event as PointerEvent) === "mouse" && event !== this.#change);
  }

  /** The press knows the window by this object: only the window's own focus and blur count for it. */
  #seen(event: Event): Event {
    return event.target === this.#host.events && /^(focus|blur)$/.test(event.type) ? { type: event.type, target: this } as unknown as Event : event;
  }

  #owns(event: PointerEvent): boolean {
    return this.#finger?.down.pointerId === event.pointerId;
  }

  #down(event: PointerEvent): void {
    const { scope, side, now } = this.#host;
    // Two fingers never trade.
    this.#drop(event);
    const hand = handOf(event);
    if (hand !== this.#host.hand()) {
      this.#change = event;
      this.#host.onHand(hand);
      return;
    }
    if (hand === "mouse" || !event.isPrimary || now() - this.#glidedAt < GLIDE_MS) return;
    const { target } = event;
    const timer = scope.after(() => { if (this.#finger && this.#trades(this.#finger)) this.#press(this.#finger); }, REST_MS);
    this.#finger = { down: event, target, side: side(), timer };
    this.#given = false;
  }

  /** Where nothing can be traded, the square says why only when the finger lifts, so a swipe says nothing. */
  #trades({ target, side }: Finger): boolean {
    const face = this.#host.faceOf(target);
    return face !== null && face.coin()[side].blocked === undefined;
  }

  #move(event: PointerEvent): void {
    if (this.#owns(event) && wayOf(this.#finger!, event) > STILL_PX) this.#drop(event);
  }

  /** Where the finger lifts counts too: a quick swipe can end without a single move before it. */
  #up(event: PointerEvent): void {
    if (!this.#owns(event)) return;
    const finger = this.#finger!;
    const way = wayOf(finger, event);
    const flick = way > FLICK_PX && way > FLICK_SPEED * (event.timeStamp - finger.down.timeStamp);
    if (way > STILL_PX || flick) return this.#drop(event);
    if (!this.#given) this.#press(finger);
    this.#end();
    this.#give("pointerup", { ...finger, target: this.#host.under(event) }, event);
  }

  #end(): void {
    this.#host.scope.clear(this.#finger?.timer);
    this.#finger = null;
  }

  /** The finger does something else now: what it held is called off. */
  #drop(event: PointerEvent): void {
    const finger = this.#finger;
    this.#end();
    if (finger && this.#given) this.#give("pointercancel", finger, event);
  }

  #press(finger: Finger): void {
    this.#given = true;
    this.#give("pointerdown", finger, finger.down);
  }

  #give(type: "pointerdown" | "pointerup" | "pointercancel", { down, side, target }: Finger, { clientX, clientY, timeStamp }: PointerEvent): void {
    const { button, buttons } = BUTTON[side];
    const event = new PointerEvent(type, { pointerId: down.pointerId, pointerType: "mouse", clientX, clientY, button, buttons: type === "pointerdown" ? buttons : 0, cancelable: true });
    Object.defineProperties(event, { target: { value: target }, timeStamp: { value: timeStamp } });
    for (const one of [...this.#heard]) {
      // One that an earlier one took away hears nothing, as in any page.
      if (one.type === type && this.#heard.has(one)) one.listener(event);
    }
  }
}
