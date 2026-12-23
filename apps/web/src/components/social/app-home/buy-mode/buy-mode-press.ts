/*
 * Buy mode's mouse, with no React: a left press on a coin buys and a right press sells, both with the
 * site's one hold (`FeelHoldGesture`). The trade goes at the release, and only when the release says the
 * same thing as the press: same coin under the mouse, same words on it, same button and nothing else held.
 * Anything else sends nothing and says so on the coin.
 */
import { BUY_MODE_FACE, type BuyModeFaceHandle, type BuyModeView } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { FeelHoldGesture, type HoldOutcome, type HoldScope } from "#web/components/blast-feel/feel-hold-gesture.ts";
import type { FeelEventTarget } from "#web/components/blast-feel/feel-scope.ts";

/** A coin that slid under the mouse, and a window just clicked back to life, take no press this long. */
export const SETTLE_MS = 500;
/** So does a page that just scrolled, and a mode that just turned on. */
export const MOVING_MS = 300;
/** A step that showed for less than this was not read yet: the one before it is sent. */
export const UNREAD_STEP_MS = 150;
/** The second click of a double click is no second trade. */
export const DOUBLE_CLICK_MS = 500;
const NOTE_MS = 1_600;
const SENT_MS = 700;

export const NOTHING_SENT = "Nothing was sent";
export const CLICK_AGAIN = "Click again";
export const CHANGED = "The amount changed. Nothing was sent";
export const NOT_ENOUGH = "Not enough for that. Nothing was sent";
export const MOUSE_ONLY = "Buy mode needs a mouse";
export const LEAVE_FIRST = "Press Esc to open coins";

type Side = "buy" | "sell";
/** `MouseEvent.buttons` for the one button that trades each side. */
const HELD: Readonly<Record<Side, number>> = { buy: 1, sell: 2 };

type Press = Readonly<{ face: BuyModeFaceHandle; key: string; side: Side; pointerId: number; steps: readonly string[] }>;

export type BuyModePressHost = Readonly<{
  scope: HoldScope;
  /** The window: every event is heard here before the page's own handlers. */
  events: FeelEventTarget;
  clicks: FeelEventTarget;
  faceOf: (node: EventTarget | null) => BuyModeFaceHandle | null;
  /** A menu, picker or dialog is open, or `target` is a field: it owns the press and the key. */
  taken: (target: EventTarget | null) => boolean;
  focused: () => boolean;
  now: () => number;
  leave: () => void;
}>;

/** The coin a node belongs to, among the faces on screen. */
export function faceIn(faces: ReadonlyMap<Element, BuyModeFaceHandle>, node: EventTarget | null): BuyModeFaceHandle | null {
  const face = node instanceof Element ? node.closest(`[${BUY_MODE_FACE}]`) : null;
  return face ? faces.get(face) ?? null : null;
}

function sideOf(event: PointerEvent): Side | null {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return null;
  if (event.button === 0) return "buy";
  return event.button === 2 ? "sell" : null;
}

export class BuyModePress {
  readonly #host: BuyModePressHost;
  #gesture: FeelHoldGesture | null = null;
  #press: Press | null = null;
  #climbedAt = 0;
  /** No press before this: something under the mouse moved, or the window just came back. */
  #calmAt = 0;
  #mouse: Readonly<{ x: number; y: number }> | null = null;
  #over: BuyModeFaceHandle | null = null;
  #sent = { key: "", at: Number.NEGATIVE_INFINITY };
  /** Linux and Windows open the browser's menu at the release, wherever that is. */
  #menuIsOurs = false;
  readonly #clears = new Map<BuyModeFaceHandle, number>();

  constructor(host: BuyModePressHost) {
    this.#host = host;
    this.#settle(MOVING_MS);
    const { scope, events } = host;
    scope.on<PointerEvent>(events, "pointerover", (event) => this.#hover(event));
    scope.on<PointerEvent>(events, "pointermove", (event) => this.#move(event));
    scope.on<PointerEvent>(events, "pointerdown", (event) => this.#down(event));
    scope.on<PointerEvent>(events, "pointerup", (event) => this.#up(event));
    scope.on<MouseEvent>(events, "contextmenu", (event) => this.#menu(event));
    scope.on<KeyboardEvent>(events, "keydown", (event) => this.#key(event));
    scope.on<Event>(events, "wheel", () => this.#moved(), { capture: true, passive: true });
    scope.on<Event>(events, "scroll", (event) => this.#scrolled(event), { capture: true, passive: true });
    scope.on<Event>(events, "focus", (event) => { if (event.target === events) this.#settle(SETTLE_MS); });
  }

  /** The mode is over: whatever is held is off. */
  dispose(): void {
    this.#gesture?.dispose();
  }

  #settle(ms: number): void {
    this.#calmAt = Math.max(this.#calmAt, this.#host.now() + ms);
  }

  #hover(event: PointerEvent): void {
    const face = this.#host.faceOf(event.target);
    if (face === this.#over) return;
    this.#over = face;
    if (face && this.#slidUnder(event.target as Element)) this.#settle(SETTLE_MS);
  }

  /** The list moved this coin to the mouse, not the mouse to the coin: its box now covers the last place the mouse was. */
  #slidUnder(node: Element): boolean {
    const box = node.closest(`[${BUY_MODE_FACE}]`)?.getBoundingClientRect();
    if (!this.#mouse || !box) return true;
    const { x, y } = this.#mouse;
    return x >= box.left && x < box.right && y >= box.top && y < box.bottom;
  }

  #move(event: PointerEvent): void {
    this.#mouse = { x: event.clientX, y: event.clientY };
    // Another button joined, or the release happened where the page could not hear it.
    if (this.#press?.pointerId === event.pointerId && event.buttons !== HELD[this.#press.side]) this.dispose();
  }

  #moved(): void {
    this.#settle(MOVING_MS);
    this.dispose();
  }

  /** Only a scroll that carries coins; a ticker running on its own does not count. */
  #scrolled(event: Event): void {
    const scroller = event.target;
    if (scroller instanceof Element && !scroller.querySelector(`[${BUY_MODE_FACE}]`)) return;
    this.#moved();
  }

  #down(event: PointerEvent): void {
    const { faceOf, scope, events, clicks } = this.#host;
    this.dispose();
    this.#hover(event);
    const face = faceOf(event.target);
    this.#menuIsOurs = face !== null && event.button === 2;
    if (!face) return;
    const side = event.pointerType === "mouse" ? sideOf(event) : null;
    const refusal = this.#refusal(event, face, side);
    if (side === null || refusal !== null) {
      if (refusal) this.#show(face, { note: refusal }, NOTE_MS);
      return;
    }
    const coin = face.coin();
    const press: Press = { face, key: coin.key, side, pointerId: event.pointerId, steps: coin[side].steps };
    const gesture = new FeelHoldGesture({
      scope, events, clicks,
      amounts: press.steps.map((_, at) => at + 1),
      availableUsd: () => face.coin()[side].covered,
      onCharge: (level) => {
        if (level === null) return;
        this.#climbedAt = this.#host.now();
        this.#show(face, this.#view(press, level));
      },
      onRelease: ({ level }) => this.#commit(press, level),
      onEnd: (outcome) => this.#ended(press, outcome),
    });
    this.#press = press;
    this.#gesture = gesture;
    this.#show(face, this.#view(press, 0));
    gesture.press({ pointerId: event.pointerId, x: event.clientX, y: event.clientY, contains: (node) => faceOf(node as EventTarget | null) === face });
  }

  /** Why this press trades nothing: words for the coin, or "" to stay quiet. Null lets it through. */
  #refusal(event: PointerEvent, face: BuyModeFaceHandle, side: Side | null): string | null {
    const { focused, now, taken } = this.#host;
    if (event.pointerType !== "mouse") return MOUSE_ONLY;
    if (side === null) return LEAVE_FIRST;
    if (event.buttons !== HELD[side]) return "";
    if (taken(null) || !focused() || now() < this.#calmAt) return CLICK_AGAIN;
    const coin = face.coin();
    if (this.#sent.key === coin.key && now() - this.#sent.at < DOUBLE_CLICK_MS) return "";
    return coin[side].blocked ?? null;
  }

  /** Heard before the hold's own release: a coin the mouse is no longer on trades nothing. */
  #up(event: PointerEvent): void {
    if (this.#press?.pointerId === event.pointerId && this.#host.faceOf(event.target) !== this.#press.face) this.dispose();
  }

  #menu(event: MouseEvent): void {
    if (this.#menuIsOurs || this.#host.faceOf(event.target)) event.preventDefault();
    this.#menuIsOurs = false;
  }

  /** Escape drops the trade being held; with none, it leaves. An open menu or a field keeps its own Escape. */
  #key(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.repeat || this.#host.taken(event.target)) return;
    if (this.#press) this.dispose();
    else this.#host.leave();
  }

  #ended(press: Press, outcome: HoldOutcome): void {
    this.#press = null;
    this.#gesture = null;
    if (outcome === "tap") this.#commit(press, 0);
    else if (outcome !== "released") this.#show(press.face, { note: outcome === "unaffordable" ? NOT_ENOUGH : NOTHING_SENT }, NOTE_MS);
  }

  #commit(press: Press, level: number): void {
    const { face, key, side, steps } = press;
    const now = this.#host.now();
    const step = level > 0 && now - this.#climbedAt < UNREAD_STEP_MS ? level - 1 : level;
    const coin = face.coin();
    const trade = coin[side];
    const problem = this.#problem(coin.key === key && trade.steps[step] === steps[step], trade, step);
    if (problem) {
      this.#show(face, { note: problem }, NOTE_MS);
      return;
    }
    this.#sent = { key, at: now };
    this.#show(face, { ...this.#view(press, step), sent: true }, SENT_MS);
    trade.send(step);
  }

  #problem(same: boolean, { blocked, covered }: Readonly<{ blocked?: string; covered: number | null }>, step: number): string | undefined {
    if (!same) return CHANGED;
    if (blocked) return blocked;
    // An unread balance allows the first step alone, as the coin's own ⚡ does.
    return step >= (covered ?? 1) ? NOT_ENOUGH : undefined;
  }

  #view({ side, steps }: Press, step: number): Extract<BuyModeView, { side: Side }> {
    return { side, text: steps[step] ?? "", step, steps: steps.length };
  }

  /** Shows `view` on the coin, for `ms` when it is only news. */
  #show(face: BuyModeFaceHandle, view: BuyModeView, ms?: number): void {
    const { scope } = this.#host;
    scope.clear(this.#clears.get(face));
    this.#clears.delete(face);
    face.show(view);
    if (ms === undefined) return;
    this.#clears.set(face, scope.after(() => {
      this.#clears.delete(face);
      face.show(null);
    }, ms));
  }
}
