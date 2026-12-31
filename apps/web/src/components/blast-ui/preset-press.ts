// The rule, tested row by row in `preset-press.test.ts`: a Quick Buy buys only what its button showed when it was pressed.
//
// A pointer's click doesn't say which press it is of: Safari gives a finger's the mouse's number (WebKit bug 282988), and a
// click can come late or on a button that moved. So nobody guesses. Each purchase uses up one whole tap, down and up, on
// this very button, begun after what it buys last changed. There are never more purchases than such taps, whichever click
// comes first. Every other click buys nothing and says to press again:
//
// | The click                                   | Buys                                                                      |
// | ------------------------------------------- | ------------------------------------------------------------------------- |
// | A pointer's, on a button with a whole tap   | Once for each tap begun after the last change                             |
// | The same, an older tap was just let go of   | Nothing, once for each older one                                          |
// | A pointer's, on a button without one        | Nothing. Again a second later it buys, if no press waits for its click    |
// | Enter's or the space bar's                  | If the key went down on this button after the last change                 |
// | A tool's, without a pointer                 | What the button shows                                                     |
//
// Another tab's change counts for a second longer: coming back to this one by pressing a Buy brings it first, then the press.

/** Less than this between another tab's amount and a press on it: the trader pressed for the one before. */
const READ_MS = 1_000;
/** A browser clicks well within this after a release. */
const CLICK_MS = 1_000;

/** What was pressed: the button, and the coin and amount its name said. `change` counts what the ⚡ preset spent until then. */
type Press = Readonly<{ at: number; change: number; button: Element | null; name: string | null }>;
/** One let go of, on `button`. Without a tap this page never saw it begin. */
type Release = Readonly<{ at: number; button: Element; tap: Press | null }>;

/** What one ⚡ spends now, and how often that changed. */
let spends: string | null = null;
let change = 0;
let replacedAt = -Infinity;
/** Each press on its way, by its pointer or its key: another finger or key in between is a press of its own. */
const held = new Map<number | string, Press>();
/** Pointer presses let go of that no click used up. Each goes when another is let go `CLICK_MS` after it. */
let released: Release[] = [];
/** How many pointer presses still wait for a click, wherever they were: a link's can land on a Buy that took its place. */
let waiting = 0;
let releasedAt = -Infinity;
/** No click comes this late. Until then a tap on nothing, which on a phone never gets one, counts as waiting. */
const NEVER_MS = 60_000;
/** The key press whose click the browser makes in this very turn. Null: this page never saw it begin. */
let typed: Press | null | undefined;
/** What the browser reports now, a release or a click: whether it buys nothing, or the click itself when it had no press. */
let answered: boolean | Press | undefined;
/** The last click refused because it had no press. The same one again, once its trader could read why, buys, unless the ⚡ spent something else in between. */
let refused: Press | undefined;

/** What one tap of the ⚡ preset spends from now on. */
export function presetSpends(now: string): void {
  if (now === spends) return;
  spends = now;
  change += 1;
  refused = undefined;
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
  return { at: performance.now(), change, button, name: nameOf(button) };
}

const unread = (at: number) => at - replacedAt < READ_MS;
/** What it was made on has changed since. */
const outdated = (press: Press | null) => !press || press.change !== change || press.name !== nameOf(press.button) || unread(press.at);

/** What a pointer's click on `click`'s button does: whether it buys nothing, or the click itself when it had no press. */
function pointerClick(click: Press): boolean | Press {
  const unanswered = waiting > 0 && click.at - releasedAt < NEVER_MS;
  waiting = unanswered ? waiting - 1 : 0;
  if (!click.button) return true;
  // An older press on another Quick Buy counts too: a list that moves can bring its click here.
  const may = released.filter(({ button }) => button === click.button || (click.name !== null && nameOf(button) !== null));
  const used = may.find(({ tap }) => outdated(tap)) ?? may.find(({ button }) => button === click.button);
  if (!used) return unanswered || click;
  released = released.filter((release) => release !== used);
  return outdated(used.tap);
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
    // The mouse's other buttons make no click.
    if (event.button) return;
    const press = held.get(event.pointerId) ?? null;
    held.delete(event.pointerId);
    const at = performance.now();
    const button = buttonOf(event.target);
    released = released.filter((release) => at - release.at < CLICK_MS);
    // A drag that ends here is no tap, and browsers click neither end of it: it must not cost the next tap its click.
    if (button && (!press || press.button === button)) released.push({ at, button, tap: press });
    waiting = at - releasedAt < NEVER_MS ? waiting + 1 : 1;
    releasedAt = at;
    // Blast mode buys here, before any click, and checks its coin itself.
    answered = !press || press.change !== change || unread(press.at);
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
    if (event.detail !== 0) {
      answered = pointerClick(click);
      return;
    }
    // Most assistive tools click without a pointer or a key: there was no press that could be old.
    answered = typed === undefined ? unread(click.at) : outdated(typed) || typed?.button !== click.button;
    typed = undefined;
  });
  return () => {
    for (const stop of stops) stop();
    held.clear();
    released = [];
    waiting = 0;
    releasedAt = -Infinity;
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
