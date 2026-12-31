// The rule, tested row by row in `preset-press.test.ts`. "Changed" is what the ⚡ preset spends, between the press and its click.
//
// | The click's press                          | Unchanged                  | Changed | Changed back                                 |
// | ------------------------------------------ | -------------------------- | ------- | -------------------------------------------- |
// | Seen, on this button and coin              | Buys                       | Nothing | Buys what was pressed; nothing if a tab did it |
// | Seen, on another button or coin            | Nothing                    | Nothing | Nothing                                      |
// | Began before the page watched              | Nothing, however often     | Nothing | Nothing                                      |
// | None, and clicked as a pointer does        | Nothing, then the same one a second later buys | Starts over | Starts over          |
// | None, clicked by a tool without a pointer  | Buys what it shows         | Buys what it shows, a second after another tab changed it | Same |
//
// Which press a click is of: the only one just let go, or the one with its pointer's number. Safari on a phone doesn't give
// that number: older ones say nothing, from 18.2 every tap is the mouse's (WebKit bug 282988). When it may be any of several,
// none of those clicks buys while one of the presses was made on another amount or coin. Each counts until a second later.

/** Less than this between a new amount and a press on it: the trader pressed for the one before. */
const READ_MS = 1_000;

/** What a press was made on: the button, the coin and amount its name says, and what the ⚡ preset spent then. */
type Press = Readonly<{ at: number; spends: string | null; button: Element | null; name: string | null }>;

/** One let go. Null: this page never saw it begin. */
type Release = Readonly<{ at: number; pointerId: number; press: Press | null }> & { clicked: boolean };

/** What one ⚡ spends now. */
let spends: string | null = null;
let replacedAt = -Infinity;
/** Each press on its way, by its pointer or its key: another finger or key in between is a press of its own. */
const held = new Map<number | string, Press>();
/** Pointer presses let go of that may still get their click. It can come late, so each goes only when another is let go `CLICK_MS` after it, or at a click that can be no other's. */
let released: Release[] = [];
/** A browser clicks well within this after a release. */
const CLICK_MS = 1_000;
/** The key press whose click the browser makes in this very turn. Null: this page never saw it begin. */
let typed: Press | null | undefined;
/** What the browser reports now, a release or a click: whether it answers an old press, or the click itself when it had none. */
let answered: boolean | Press | undefined;
/** The last click refused because it had no press. The same one again, once its trader could read why, buys, unless the ⚡ spent something else in between. */
let refused: Press | undefined;

/** What one tap of the ⚡ preset spends from now on. */
export function presetSpends(now: string): void {
  if (now !== spends) refused = undefined;
  spends = now;
}

/** The same, changed without this tab's trader doing it: another tab's choice, or the stored one after a page that came without it. */
export function presetReplaced(now: string): void {
  replacedAt = performance.now();
  presetSpends(now);
}

const buttonOf = (target: EventTarget | null) => target instanceof Element ? target.closest("button") : null;
/** A ⚡ says the coin and the amount in its name ("Quick buy 10 SUI of Paper Moon"). */
const nameOf = (button: Element | null) => button?.hasAttribute("data-quick-buy") ? button.getAttribute("aria-label") : null;

function pressOn(target: EventTarget | null): Press {
  const button = buttonOf(target);
  return { at: performance.now(), spends, button, name: nameOf(button) };
}

/** Returning to a tab by pressing a Buy brings the other tab's amount first, then the press. */
const unread = (at: number) => at - replacedAt < READ_MS;
const outdated = (press: Press) => press.spends !== spends || unread(press.at);

/** Another amount or coin than when it was made, or nobody knows. */
const old = ({ press }: Release) => !press || outdated(press) || nameOf(press.button) !== press.name;

/** The press a pointer's click belongs to. Null: it may be an old one. Undefined: there was none. */
function pressOf({ target, pointerId, pointerType }: MouseEvent & Partial<PointerEvent>): Press | null | undefined {
  // A mouse's may be a finger's.
  const possible = pointerId === undefined || pointerType === "mouse" ? released : released.filter((release) => release.pointerId === pointerId);
  const waiting = possible.filter(({ clicked }) => !clicked);
  const its = waiting.find(({ press }) => press?.button === buttonOf(target)) ?? waiting[0];
  if (!its) return undefined;
  // Of several, the click may be another's, so all of them stay.
  its.clicked = true;
  if (possible.length === 1) released = released.filter((release) => release !== its);
  else if (possible.some(old)) return null;
  return its.press;
}

/** Remembers what each press was made on, until its own click. */
export function watchPresses(): () => void {
  const stops: (() => void)[] = [];
  const listen = <Type extends keyof WindowEventMap>(type: Type, note: (event: WindowEventMap[Type]) => void) => {
    window.addEventListener(type, note, true);
    stops.push(() => window.removeEventListener(type, note, true));
  };
  const clicksNow = (press: Press | null) => {
    typed = press;
    setTimeout(() => { if (typed === press) typed = undefined; });
  };
  listen("pointerdown", (event) => held.set(event.pointerId, pressOn(event.target)));
  listen("pointercancel", (event) => held.delete(event.pointerId));
  listen("pointerup", (event) => {
    const press = held.get(event.pointerId) ?? null;
    held.delete(event.pointerId);
    const at = performance.now();
    released = [...released.filter((release) => at - release.at < CLICK_MS), { at, pointerId: event.pointerId, press, clicked: false }];
    // Blast mode buys here, before any click, and checks its coin itself.
    answered = !press || outdated(press);
  });
  listen("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!event.repeat) held.set(event.key, pressOn(event.target));
    // Enter clicks again and again while it is held: always the press it began as.
    if (event.key === "Enter") clicksNow(held.get("Enter") ?? null);
  });
  listen("keyup", (event) => {
    if (event.key === " ") clicksNow(held.get(" ") ?? null);
    held.delete(event.key);
  });
  listen("click", (event) => {
    const click = pressOn(event.target);
    // Only a pointer's click counts presses.
    const press = event.detail === 0 ? typed : pressOf(event);
    if (event.detail === 0) typed = undefined;
    if (press) answered = outdated(press) || press.button !== click.button || press.name !== click.name;
    else if (press === null) answered = true;
    // Most assistive tools click without a pointer or a key: there was no press that could be old.
    else answered = event.detail === 0 ? unread(click.at) : click;
  });
  return () => {
    for (const stop of stops) stop();
    held.clear();
    released = [];
    typed = answered = refused = undefined;
  };
}

/** Whether the press being answered buys nothing: see the table above. */
export function pressedForOldPreset(): boolean {
  const click = answered ?? unread(performance.now());
  answered = undefined;
  if (typeof click === "boolean") return click;
  const again = refused?.button === click.button && refused.name === click.name;
  if (!again) refused = click;
  if (!again || click.at - refused!.at < READ_MS) return true;
  refused = undefined;
  return false;
}
