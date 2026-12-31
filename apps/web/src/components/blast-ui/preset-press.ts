/** Less than this between a new amount and a press on it: the trader pressed for the one before. */
const READ_MS = 1_000;

/** What a press was made on: the button, the coin and amount its name says, and what the ⚡ preset spent then. */
type Press = Readonly<{ at: number; spends: string | null; button: Element | null; name: string | null }>;

/** What one ⚡ spends now. */
let spends: string | null = null;
let replacedAt = -Infinity;
/** Each press on its way, by its pointer, or the space bar: another finger or key in between is a press of its own. */
const held = new Map<number | "space", Press>();
/** The pointer press that was just let go: the click after it is its own. */
let released: Press | undefined;
/** The key press whose click the browser makes in this very turn. */
let typed: Press | undefined;
/** Whether what the browser reports now, a release or a click, answers an old press. Null once a buy has asked. */
let old: boolean | null = null;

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

/** Remembers what each press was made on, until its own click. */
export function watchPresses(): () => void {
  const stops: (() => void)[] = [];
  const listen = <Type extends keyof WindowEventMap>(type: Type, note: (event: WindowEventMap[Type]) => void) => {
    window.addEventListener(type, note, true);
    stops.push(() => window.removeEventListener(type, note, true));
  };
  const clicksNow = (press: Press | undefined) => {
    typed = press;
    setTimeout(() => { if (typed === press) typed = undefined; });
  };
  listen("pointerdown", (event) => held.set(event.pointerId, pressOn(event.target)));
  listen("pointercancel", (event) => held.delete(event.pointerId));
  listen("pointerup", (event) => {
    released = held.get(event.pointerId);
    held.delete(event.pointerId);
    // Blast mode buys here, before any click, and checks its coin itself.
    old = released ? outdated(released) : null;
  });
  listen("keydown", (event) => {
    if (event.repeat) return;
    if (event.key === "Enter") clicksNow(pressOn(event.target));
    if (event.key === " ") held.set("space", pressOn(event.target));
  });
  listen("keyup", (event) => {
    if (event.key !== " ") return;
    clicksNow(held.get("space"));
    held.delete("space");
  });
  listen("click", (event) => {
    // A key's click counts no presses, and neither does an assistive tool's, which has no press before it.
    const press = event.detail === 0 ? typed : released;
    if (event.detail === 0) typed = undefined;
    else released = undefined;
    const button = buttonOf(event.target);
    old = press ? outdated(press) || press.button !== button || press.name !== nameOf(button) : null;
  });
  return () => {
    for (const stop of stops) stop();
    held.clear();
    released = typed = undefined;
    old = null;
  };
}

/** Whether the press being answered was made on another button, coin or amount, or before its trader could read the amount. */
export function pressedForOldPreset(): boolean {
  const answer = old ?? unread(performance.now());
  old = null;
  return answer;
}
