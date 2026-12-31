/** Less than this between a new amount and a press on it: the trader pressed for the one before. */
const READ_MS = 1_000;

/** What a press was made on: the button, the coin and amount its name says, and what the ⚡ preset spent then. */
type Press = Readonly<{ at: number; spends: string | null; button: Element | null; name: string | null }>;

/** What one ⚡ spends now. */
let spends: string | null = null;
let replacedAt = -Infinity;
/** Each press on its way, by its pointer or its key: another finger or key in between is a press of its own. */
const held = new Map<number | string, Press>();
/** Pointer presses let go of, until the click of each, which can come late. Null: this page never saw it begin. */
const released = new Map<number, Press | null>();
/** Releases that got no click (a drag, a swipe) are forgotten beyond this many; a click after that counts as unknown. */
const MOST_RELEASED = 10;
/** The key press whose click the browser makes in this very turn. Null: this page never saw it begin. */
let typed: Press | null | undefined;
/** What the browser reports now, a release or a click: whether it answers an old press, or the click itself when nobody knows its press. */
let answered: boolean | Press | undefined;
/** The last click refused because nobody knew its press. The same one again, once its trader could read why, buys. */
let refused: Press | undefined;

/** What one tap of the ⚡ preset spends from now on. */
export function presetSpends(now: string): void {
  spends = now;
}

/** The same, changed without this tab's trader doing it: another tab's choice, or the stored one after a page that came without it. */
export function presetReplaced(now: string): void {
  replacedAt = performance.now();
  spends = now;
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

/** The press a pointer's click belongs to. A browser that gives the click no pointer of its own means the last one let go. */
function pressOf(click: MouseEvent): Press | null | undefined {
  const { pointerId } = click as Partial<PointerEvent>;
  const id = pointerId !== undefined && released.has(pointerId) ? pointerId : [...released.keys()].at(-1);
  if (id === undefined) return undefined;
  const press = released.get(id);
  released.delete(id);
  return press;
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
  listen("pointerdown", (event) => {
    held.set(event.pointerId, pressOn(event.target));
    released.delete(event.pointerId);
  });
  listen("pointercancel", (event) => held.delete(event.pointerId));
  listen("pointerup", (event) => {
    const press = held.get(event.pointerId) ?? null;
    held.delete(event.pointerId);
    released.delete(event.pointerId);
    released.set(event.pointerId, press);
    if (released.size > MOST_RELEASED) released.delete([...released.keys()][0]!);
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
    // Most assistive tools click without a pointer or a key: there was no press that could be old.
    else answered = press === undefined && event.detail === 0 ? unread(click.at) : click;
  });
  return () => {
    for (const stop of stops) stop();
    held.clear();
    released.clear();
    typed = answered = refused = undefined;
  };
}

/**
 * Whether the press being answered was made on another button, coin or amount, or before its trader could read the amount.
 * A click whose press nobody saw (it began before the page ran, or an assistive tool made it as a pointer would) is refused
 * once. The same click again buys, when a second has passed and nothing changed.
 */
export function pressedForOldPreset(): boolean {
  const click = answered ?? unread(performance.now());
  answered = undefined;
  if (typeof click === "boolean") return click;
  const same = refused && refused.button === click.button && refused.name === click.name && refused.spends === click.spends && replacedAt < refused.at;
  if (!same) refused = click;
  if (!same || click.at - refused!.at < READ_MS) return true;
  refused = undefined;
  return false;
}
