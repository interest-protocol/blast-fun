/*
 * Buy mode's mouse, with no React: a left press on a coin buys and a right press sells (on a Mac: two fingers,
 * or Control and a click), both with the site's one hold (`FeelHoldGesture`). The trade goes at the release, and it is exactly what the coin shows
 * then: this coin, this amount, this side. If anything changed since the press, or the mouse left the coin,
 * nothing is sent and the coin says so.
 */
import { BUY_MODE_COIN, SETTLE_MS, tradeWords, type BuyModeFaceHandle, type BuyModeNews, type BuyModeView } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { FeelHoldGesture, type HoldOutcome, type HoldScope } from "#web/components/blast-feel/feel-hold-gesture.ts";
import type { FeelEventTarget, FeelScope } from "#web/components/blast-feel/feel-scope.ts";

/** A page that just moved takes no press this long. */
export const SCROLL_MS = 300;
const LOOK_MS = 250;
/** Less than this is a hover's own lift, not a move. */
const MOVED_PX = 8;
/** Nobody reads a new step faster than this: a release right on it was meant for the step before, so neither goes. Counted from the moment it was on screen. */
export const UNREAD_STEP_MS = 150;
/** A hold this long lost its release. */
export const LONGEST_HOLD_MS = 10_000;
/** A coin just sold takes no press this long, whatever became of the sale. */
export const SENT_MS = 700;
const NOTE_MS = 1_600;

/** Every press that trades nothing says so in the trader's own words: what it was, and what to do when they did not do it themselves. */
export const CANCELED = { buy: "Buy canceled", sell: "Sell canceled" } as const;
export const CLICK_AGAIN = "Click again";
export const PAGE_MOVED = "Page moved, click again";
export const CHANGED = "Changed, click again";
export const MOUSE_ONLY = "Blast mode needs a mouse";
export const LEAVE_FIRST = "Press Esc to open coins";

type Side = "buy" | "sell";

type Press = Readonly<{
  face: BuyModeFaceHandle; root: Element; key: string; side: Side; pointerId: number; at: number; steps: readonly string[]; terms: string; setting: string;
  /** `MouseEvent.buttons` at the press: any other value later is a release or a second button. */
  held: number;
  /** Made with Control, the Mac's right click: that key is part of the press. */
  control: boolean;
}>;
/** `trades` is the coin and what a trade there stands on. */
type Place = Readonly<{ trades: string; left: number; top: number; since: number }>;
/** News on a coin. `goneAt` is when the screen no longer showed it, `trades` what they were said about. */
type Shown = { timer: number | undefined; dismiss: boolean; goneAt: number; trades: string };

export type BuyModePressHost = Readonly<{
  scope: HoldScope & Pick<FeelScope, "raf">;
  /** The window: every event is heard here before the page's own handlers. */
  events: FeelEventTarget;
  clicks: FeelEventTarget;
  /** The coins on screen, by their element. */
  faces: ReadonlyMap<Element, BuyModeFaceHandle>;
  /** A menu, picker or dialog is open, or `target` has keys of its own: it owns the press and the key. */
  taken: (target: EventTarget | null) => boolean;
  /** The window has the keyboard and the page is on screen. */
  focused: () => boolean;
  /** Control and a click is this computer's right click. */
  mac: boolean;
  now: () => number;
  /** What the pressed coin shows, for the bar. */
  tell: (news: BuyModeNews) => void;
  /** The coin under the mouse, for the bar: whether the wallet holds it. Null off the coins. */
  aim: (held: boolean | null) => void;
  leave: () => void;
}>;

/** Copy, a link: what has its own job on a coin never trades here. */
const OWN_JOB = "a, button, input, select, textarea, [role='button']";

/** The coin a node belongs to, or null on a control with its own job. A link to the coin's page is the coin. */
export function faceIn(faces: ReadonlyMap<Element, BuyModeFaceHandle>, node: EventTarget | null): BuyModeFaceHandle | null {
  if (!(node instanceof Element)) return null;
  const root = node.closest(`[${BUY_MODE_COIN}]`);
  const face = root && faces.get(root);
  if (!face) return null;
  const control = node.closest(OWN_JOB);
  const ownJob = control && root.contains(control) && control.getAttribute("href") !== face.coin().href;
  return ownJob ? null : face;
}

/** The mouse was off the coin at some point of this move. The browser hands over a fast one as a single event, with the points in between inside it. */
function crossed(event: PointerEvent, root: Element): boolean {
  const points = event.getCoalescedEvents?.() ?? [];
  if (points.length < 2) return false;
  const { left, right, top, bottom } = root.getBoundingClientRect();
  return points.some(({ clientX, clientY }) => clientX < left || clientX >= right || clientY < top || clientY >= bottom);
}

/** A key is down that is no part of the press. */
function modified(event: MouseEvent, control: boolean): boolean {
  return (event.ctrlKey && !control) || event.metaKey || event.shiftKey || event.altKey;
}

/** With Control a press never buys: on a Mac it is the right click, elsewhere it is nothing. */
function sideOf(event: PointerEvent, mac: boolean): Side | null {
  if (event.pointerType !== "mouse" || modified(event, mac)) return null;
  if (event.button === 0) return event.ctrlKey ? "sell" : "buy";
  return event.button === 2 ? "sell" : null;
}

function tradesOf(face: BuyModeFaceHandle): string {
  const { key, terms } = face.coin();
  return `${key},${terms}`;
}

/** What the words on a coin were said about. */
function wordsOf(face: BuyModeFaceHandle): string {
  const { buy, sell } = face.coin().setting;
  return `${tradesOf(face)},${buy},${sell}`;
}

/** The wallet pays the first steps of a hold and not this one: "Not enough SUI". */
function notEnough([text = ""]: readonly string[]): string {
  return `Not enough ${tradeWords({ text }).pay ?? "money"}`;
}

/** Nothing but the pressed button is down. A Mac browser may call Control and a click either button. */
function alone({ button, buttons, ctrlKey }: PointerEvent): boolean {
  if (ctrlKey) return buttons === 1 || buttons === 2;
  return buttons === (button === 0 ? 1 : 2);
}

export class BuyModePress {
  readonly #host: BuyModePressHost;
  #gesture: FeelHoldGesture | null = null;
  #press: Press | null = null;
  /** Why the press being called off ends, null when the trader ended it themselves. */
  #why: string | null = null;
  /** The step a hold climbed to, and when it was on screen. The first one is what the press itself showed. */
  #climb: { seenAt: number } | null = null;
  /** When the mouse let go. */
  #releasedAt = 0;
  /** No press before this: the page scrolled, or the window just came back. */
  #calmAt = 0;
  /** Where each coin stands, and since when. */
  #places = new Map<BuyModeFaceHandle, Place>();
  /** Until when a coin just sold takes no press, by its key: its place can start over meanwhile. */
  readonly #sentUntil = new Map<string, number>();
  /** Linux and Windows open the browser's menu at the release, wherever that is. */
  #menuIsOurs = false;
  readonly #shown = new WeakMap<BuyModeFaceHandle, Shown>();
  /** The coin the bar speaks for. */
  #told: BuyModeFaceHandle | null = null;
  /** The coin under the mouse, its Copy and links included. */
  #under: BuyModeFaceHandle | null = null;

  constructor(host: BuyModePressHost) {
    this.#host = host;
    const { scope, events } = host;
    scope.on<PointerEvent>(events, "pointerover", (event) => {
      this.#aim(event.target);
      this.#follow(event);
    });
    scope.on<PointerEvent>(events, "pointermove", (event) => this.#follow(event));
    scope.on<PointerEvent>(events, "pointerdown", (event) => this.#down(event));
    scope.on<PointerEvent>(events, "pointerup", (event) => this.#up(event));
    scope.on<MouseEvent>(events, "mousedown", (event) => this.#second(event));
    scope.on<MouseEvent>(events, "click", (event) => this.#click(event));
    scope.on<MouseEvent>(events, "auxclick", (event) => this.#click(event));
    scope.on<MouseEvent>(events, "contextmenu", (event) => this.#menu(event));
    scope.on<DragEvent>(events, "dragstart", (event) => { if (this.#faceOf(event.target)) event.preventDefault(); });
    scope.on<KeyboardEvent>(events, "keydown", (event) => this.#key(event));
    scope.on<Event>(events, "wheel", () => this.#moved(), { capture: true, passive: true });
    // A bar of the browser's own that slides in pushes the whole page from under a still mouse, and no scroll says so.
    scope.on<Event>(events, "resize", () => this.#moved());
    scope.on<Event>(events, "scroll", (event) => this.#scroll(event), { capture: true, passive: true });
    scope.on<Event>(events, "focus", (event) => { if (event.target === events) this.#settle(SETTLE_MS); });
    this.#look();
  }

  /** The page went out of sight or came back: whatever is held is off, and the first click back only wakes the page. */
  rest(): void {
    this.#callOff();
    this.#settle(SETTLE_MS);
  }

  /** The mode is over: whatever is held is off. */
  dispose(): void {
    this.#callOff();
    this.#host.tell(null);
    this.#host.aim(null);
  }

  #aim(target: EventTarget | null): void {
    const root = target instanceof Element ? target.closest(`[${BUY_MODE_COIN}]`) : null;
    this.#under = root ? this.#host.faces.get(root) ?? null : null;
    this.#host.aim(this.#under?.coin().held ?? null);
  }

  #faceOf(node: EventTarget | null): BuyModeFaceHandle | null {
    return faceIn(this.#host.faces, node);
  }

  /** When the hand moved. A busy page can hear it long after, with another coin, amount or step in the same place. */
  #madeAt(event: Event): number {
    return Math.min(event.timeStamp, this.#host.now());
  }

  #callOff(why: string | null = null): void {
    this.#why = why;
    this.#gesture?.dispose();
  }

  #settle(ms: number): void {
    this.#calmAt = Math.max(this.#calmAt, this.#host.now() + ms);
  }

  /** Looks where every coin stands, again and again, and drops a hold whose coin left or whose release was lost. */
  #look(): void {
    const { scope, faces, now } = this.#host;
    const places = new Map<BuyModeFaceHandle, Place>();
    for (const face of faces.values()) {
      places.set(face, this.#place(face));
      // Words about how things stood before.
      const shown = this.#shown.get(face);
      if (shown && shown.goneAt === Number.POSITIVE_INFINITY && shown.trades !== wordsOf(face)) this.#show(face, null);
    }
    this.#places = places;
    // What the wallet holds can change under a still mouse.
    if (this.#under && !places.has(this.#under)) this.#under = null;
    this.#host.aim(this.#under?.coin().held ?? null);
    const press = this.#press;
    if (press && (!places.has(press.face) || now() - press.at >= LONGEST_HOLD_MS)) this.#callOff();
    else if (press && (press.face.coin()[press.side].blocked || this.#changed(press))) this.#callOff(CHANGED);
    scope.after(() => this.#look(), LOOK_MS);
  }

  /** Where the coin stands now. `since` starts again when it came, moved, became another coin or got other terms. */
  #place(face: BuyModeFaceHandle): Place {
    const before = this.#places.get(face);
    const trades = tradesOf(face);
    const { left, top } = face.box();
    if (before?.trades !== trades) return { trades, left, top, since: this.#host.now() };
    const moved = Math.abs(left - before.left) > MOVED_PX || Math.abs(top - before.top) > MOVED_PX;
    return moved ? { trades, left, top, since: this.#host.now() } : before;
  }

  /** From when the coin takes a press: it stood still long enough, and its last sale was not just now. */
  #readyAt(face: BuyModeFaceHandle): number {
    const place = this.#place(face);
    this.#places.set(face, place);
    return Math.max(this.#calmAt, place.since + SETTLE_MS, this.#sentUntil.get(face.coin().key) ?? 0);
  }

  /** The mouse left the coin, another button joined, or the release happened where the page could not hear it. */
  #follow(event: PointerEvent): void {
    const press = this.#press;
    if (press?.pointerId !== event.pointerId) return;
    // Only a real move knows the buttons: Chrome also makes up a `pointerover`, with none, when the page changes under a still mouse.
    const released = event.type === "pointermove" && event.buttons !== press.held;
    if (released || this.#faceOf(event.target) !== press.face || crossed(event, press.root)) this.#callOff();
  }

  /** Another coin can be under the mouse now. */
  #moved(): void {
    this.#settle(SCROLL_MS);
    this.#callOff(PAGE_MOVED);
  }

  /** Only a scroll that carries coins; a ticker running on its own does not count. */
  #scroll(event: Event): void {
    const scroller = event.target;
    if (scroller instanceof Element && !scroller.querySelector(`[${BUY_MODE_COIN}]`)) return;
    this.#moved();
  }

  #down(event: PointerEvent): void {
    const { scope, events, clicks, mac } = this.#host;
    this.#callOff();
    const face = this.#faceOf(event.target);
    this.#menuIsOurs = face !== null && event.button === 2;
    if (!face) return;
    const shown = this.#shown.get(face);
    if (shown && this.#madeAt(event) < shown.goneAt) {
      // The press was made on the words, not on the coin under them. Words that still hold stay: the second of two fast clicks must not hide why neither bought.
      const pressed = sideOf(event, mac);
      const blocked = pressed && face.coin()[pressed].blocked;
      if (blocked) this.#note(face, blocked);
      else if (shown.dismiss) this.#show(face, null);
      return;
    }
    const { clear } = face.coin();
    if (clear) {
      // Without the words it is another coin, which takes no press at once.
      this.#places.set(face, this.#place(face));
      return clear();
    }
    const side = sideOf(event, mac);
    if (side === null) return this.#note(face, event.pointerType === "mouse" ? LEAVE_FIRST : MOUSE_ONLY);
    if (this.#refused(event, face, side)) return;
    const coin = face.coin();
    const root = (event.target as Element).closest(`[${BUY_MODE_COIN}]`)!;
    const press: Press = {
      face, root, key: coin.key, side, pointerId: event.pointerId, at: this.#host.now(), steps: coin[side].steps, terms: coin.terms, setting: coin.setting[side],
      held: event.buttons, control: event.ctrlKey,
    };
    const gesture = new FeelHoldGesture({
      scope, events, clicks,
      amounts: press.steps.map((_, at) => at + 1),
      availableUsd: () => face.coin()[side].covered,
      onCharge: (level) => {
        if (level === null) return;
        this.#show(face, this.#view(press, level));
        if (level === 0) return;
        const climb = { seenAt: Number.POSITIVE_INFINITY };
        this.#climb = climb;
        this.#seen(() => { climb.seenAt = this.#host.now(); });
      },
      onRelease: ({ level }) => this.#commit(press, level),
      onEnd: (outcome) => this.#ended(press, outcome),
    });
    this.#press = press;
    this.#gesture = gesture;
    this.#climb = null;
    this.#show(face, this.#view(press, 0));
    gesture.press({ pointerId: event.pointerId, x: event.clientX, y: event.clientY, contains: (node) => this.#faceOf(node as EventTarget | null) === face });
  }

  /** Says why this press trades nothing, on the coin. False lets it through. */
  #refused(event: PointerEvent, face: BuyModeFaceHandle, side: Side): boolean {
    const { focused, taken, now } = this.#host;
    if (!alone(event)) return true;
    const readyAt = this.#readyAt(face);
    const { blocked } = face.coin()[side];
    // Said first, whatever else stands in the way: "Click again" while a buy is on its way would ask for a second one.
    if (blocked) {
      this.#note(face, blocked);
      return true;
    }
    const away = taken(null) || !focused();
    // A click made before the amount in the bar was there was meant for the one before it.
    if (!away && this.#madeAt(event) >= Math.max(readyAt, face.setAt())) return false;
    // Gone as soon as the next press counts.
    this.#show(face, { note: CLICK_AGAIN }, { ms: Math.max(readyAt - now(), SCROLL_MS), dismiss: false });
    return true;
  }

  /** Heard before the hold's own release: with a key or another button down, or off the coin, it trades nothing. */
  #up(event: PointerEvent): void {
    const press = this.#press;
    if (press?.pointerId !== event.pointerId) return;
    this.#releasedAt = this.#madeAt(event);
    if (modified(event, press.control) || event.buttons !== 0 || this.#faceOf(event.target) !== press.face) this.#callOff();
  }

  /** The system counts a double click by the trader's own speed: its second click sells nothing, whatever the first one did. A buy goes at every click, however fast (Jose, 2026-12-25). */
  #second(event: MouseEvent): void {
    if (this.#faceOf(event.target)) event.preventDefault();
    if (event.detail > 1 && this.#press?.side === "sell") this.#callOff(CLICK_AGAIN);
    this.#notABuy(event);
  }

  /** The system took the press for a right click after all, so it buys nothing. */
  #notABuy({ type, button, ctrlKey }: MouseEvent): void {
    if (this.#press?.side === "buy" && (type === "contextmenu" || button !== 0 || ctrlKey)) this.#callOff();
  }

  /** The mouse opens no coin while it trades. A key's click has no count, and still does. */
  #click(event: MouseEvent): void {
    if (event.detail === 0 || !this.#faceOf(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  #menu(event: MouseEvent): void {
    this.#notABuy(event);
    if (this.#menuIsOurs || this.#faceOf(event.target)) event.preventDefault();
    this.#menuIsOurs = false;
  }

  /** Any key drops the trade being held, except the Control it was made with. With none, Escape leaves; an open menu, a toast or a field keeps its own. */
  #key(event: KeyboardEvent): void {
    if (this.#press?.control && event.key === "Control") return;
    if (this.#press) this.#callOff();
    else if (event.key === "Escape" && !event.repeat && !this.#host.taken(event.target)) this.#host.leave();
  }

  #ended(press: Press, outcome: HoldOutcome): void {
    this.#press = null;
    this.#gesture = null;
    if (outcome === "tap") this.#commit(press, 0);
    else if (outcome !== "released") this.#note(press.face, this.#whyNot(press, outcome));
  }

  /** Why a press that was called off traded nothing. */
  #whyNot(press: Press, outcome: HoldOutcome): string {
    const blocked = this.#blocked(press);
    if (blocked) return blocked;
    if (outcome === "unaffordable") return notEnough(press.steps);
    return this.#why ?? CANCELED[press.side];
  }

  /** What is said first, as in `#refused`: the pressed coin's own reason, like a trade of it on its way. The reason of another coin that took its place is not the trader's. */
  #blocked({ face, side, key }: Press): string | undefined {
    const coin = face.coin();
    return coin.key === key ? coin[side].blocked : CHANGED;
  }

  #commit(press: Press, step: number): void {
    const { face, side } = press;
    const trade = face.coin()[side];
    const problem = this.#problem(press, step);
    if (problem) return this.#note(face, problem);
    if (side === "sell") this.#sentUntil.set(press.key, this.#host.now() + SENT_MS);
    trade.send(step);
    // From here the coin shows the trade itself, on its way.
    this.#show(face, null);
  }

  /** What stands between the release and the trade the coin shows. */
  #problem(press: Press, step: number): string | undefined {
    const { faces, focused, taken } = this.#host;
    const { face, side, steps } = press;
    const { steps: latest, covered } = face.coin()[side];
    const blocked = this.#blocked(press);
    if (blocked) return blocked;
    if (taken(null) || !focused() || ![...faces.values()].includes(face)) return CANCELED[side];
    const unread = this.#climb !== null && this.#releasedAt - this.#climb.seenAt < UNREAD_STEP_MS;
    if (unread || this.#changed(press) || latest[step] !== steps[step]) return CHANGED;
    return step >= covered ? notEnough(steps) : undefined;
  }

  /** The place holds another coin now, or what a trade there stands on is no longer the same. */
  #changed({ face, side, key, terms, setting }: Press): boolean {
    const coin = face.coin();
    return coin.key !== key || coin.terms !== terms || coin.setting[side] !== setting;
  }

  #view({ face, side, steps }: Press, step: number): Extract<BuyModeView, { side: Side }> {
    return { side, text: steps[step] ?? "", into: face.coin()[side].into, step, steps: steps.length };
  }

  #note(face: BuyModeFaceHandle, note: string): void {
    this.#show(face, { note }, { ms: NOTE_MS, dismiss: true });
  }

  /** The bar follows the latest coin: an older note that ends does not silence it. */
  #tell(face: BuyModeFaceHandle, view: BuyModeView): void {
    if (!view && this.#told !== face) return;
    this.#told = view ? face : null;
    this.#host.tell(view && { symbol: face.coin().symbol, view });
  }

  /** Runs `then` once a frame with the latest words was on screen: a busy page can be late to show it. */
  #seen(then: () => void): void {
    const { scope } = this.#host;
    scope.raf(() => scope.raf(then));
  }

  /** Shows `view` on the coin and in the bar; for `ms` when it is only news, sooner when a press dismisses it. */
  #show(face: BuyModeFaceHandle, view: BuyModeView, news?: Readonly<{ ms: number; dismiss: boolean }>): void {
    const { scope, now } = this.#host;
    const before = this.#shown.get(face);
    scope.clear(before?.timer);
    face.show(view);
    this.#tell(face, view);
    if (news) this.#shown.set(face, { dismiss: news.dismiss, trades: wordsOf(face), goneAt: Number.POSITIVE_INFINITY, timer: scope.after(() => this.#show(face, null), news.ms) });
    else if (view) this.#shown.delete(face);
    else if (before) this.#seen(() => { before.goneAt = Math.min(before.goneAt, now()); });
  }
}
