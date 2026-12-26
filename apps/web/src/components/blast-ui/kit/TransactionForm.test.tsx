import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { TransactionFormProps } from "./TransactionForm.tsx";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { FormSetting, TransactionForm } = await import("./TransactionForm.tsx");
const { SmoothHeight } = await import("./form-motion.tsx");

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  return { host, render: (node: React.ReactNode) => act(async () => root.render(node)) };
}

const form = (props: Partial<TransactionFormProps> = {}) => <TransactionForm aria-label="Swap" action={{ verb: "Buy JOEY", onPress() {} }}
  facts={[{ label: "You get at least", value: null }, { label: "Blast fee", value: "0.3%" }]} inputs={<input aria-label="You pay" />} settings={<i>Expires in</i>} {...props} />;

test("every form shows its parts in one order, and what went wrong right above the button that caused it", async (t) => {
  const { host, render } = mount(t);
  await render(form({ error: "The price changed. Nothing was sent. Code: price_moved." }));
  const alert = host.querySelector("[role=alert]")!;
  const button = host.querySelector("button")!;
  const parts = [host.querySelector("input")!, host.querySelector("i")!, host.querySelector("dl")!, alert, button];
  for (const [place, part] of parts.slice(1).entries()) assert.ok(parts[place]!.compareDocumentPosition(part) & window.Node.DOCUMENT_POSITION_FOLLOWING, part.tagName);
  assert.ok(button.getAttribute("aria-describedby")!.split(" ").some((id) => document.getElementById(id)!.contains(alert)), "the button is described by the failure");
  assert.match(host.querySelector("dl")!.textContent, /You get at least—/);

  // Nothing animates here, so a cleared failure is gone at once, never left behind.
  await render(form({ notice: "You cancelled in your wallet. Nothing was sent." }));
  assert.equal(host.querySelector("[role=alert]"), null);
  assert.match(host.querySelector("[role=status]")!.textContent, /cancelled/);
  await render(form({ waiting: true }));
  assert.doesNotMatch(host.textContent, /cancelled/);
  assert.doesNotMatch(host.querySelector("dl")!.textContent, /—/, "a value on its way is a placeholder, not a dash");
});

test("a cleared message leaves as it last was, and nothing can be set while the wallet signs, whatever the button is by then", async (t) => {
  const { host, render } = mount(t);
  t.mock.method(window.HTMLElement.prototype, "animate", () => ({ cancel() {}, finished: new Promise(() => {}) }));
  await render(form({ notice: <a href="/a">First swap</a> }));
  await render(form({ notice: <a href="/b">Second swap</a> }));
  await render(form());
  assert.equal(host.querySelector("[inert]")!.textContent, "Second swap");
  await render(form({ error: "Same words" }));
  await render(form({ notice: "Same words" }));
  await render(form());
  assert.equal(host.querySelector("[inert]")!.hasAttribute("data-failed"), false, "it leaves as a notice, not as the error before it");
  await render(form({ locked: true, action: { link: <a href="/in">Sign in</a> } }));
  assert.equal(host.querySelector("fieldset")!.disabled, true);
});

test("a setting that closes hands its focus to the switch that closed it", async (t) => {
  const { host, render } = mount(t);
  const setting = (open: boolean) => <FormSetting label="Send to another wallet" open={open} more={<input aria-label="Recipient" />}><button role="switch" aria-checked={open}>On</button></FormSetting>;
  await render(setting(true));
  host.querySelector("input")!.focus();
  await render(setting(false));
  assert.equal(document.activeElement, host.querySelector("[role=switch]"));
});

test("a state fades in once, and a quote that only refreshes never does", async (t) => {
  const { host, render } = mount(t);
  const played: Element[] = [];
  t.mock.method(window.HTMLElement.prototype, "animate", function (this: Element) { played.push(this); return { cancel() {} }; });
  const quote = (value: string | null, waiting = false) => form({ waiting, facts: [{ label: "You get at least", value }], action: { verb: `Buy ${value ?? ""} JOEY`, waiting, onPress() {} } });
  await render(quote(null, true));
  assert.equal(played.length, 0, "a form that opens does not play");
  await render(quote("10"));
  assert.deepEqual(played.map(({ parentElement }) => parentElement!.tagName), ["DD"]);
  await render(quote("11"));
  await render(quote("11", true));
  assert.equal(played.length, 1);
  await render(form({ action: { verb: "Buy 11 JOEY", working: "Confirm in your wallet…", onPress() {} }, facts: [{ label: "You get at least", value: "11" }] }));
  assert.equal(played.at(-1), host.querySelector("button .num"));
  assert.equal(played.length, 2);
});

test("a new height is reached in one move, from where the box is; a new width lands at once", async (t) => {
  let changed = () => {};
  t.mock.property(globalThis, "ResizeObserver", class { constructor(callback: () => void) { changed = callback; } observe() {} unobserve() {} disconnect() {} } as never);
  const size = { width: 300, height: 0 };
  t.mock.getter(window.HTMLElement.prototype, "offsetHeight", () => size.height);
  t.mock.getter(window.HTMLElement.prototype, "offsetWidth", () => size.width);
  const moves: string[] = [];
  t.mock.method(window.HTMLElement.prototype, "animate", (frames: { height: string }[]) => { moves.push(frames.map(({ height }) => height).join(" to ")); return { cancel() {} }; });
  const { host, render } = mount(t);
  await render(<SmoothHeight>words</SmoothHeight>);
  const resize = (next: Partial<typeof size>) => { Object.assign(size, next); changed(); };
  resize({});
  resize({ height: 72 });
  (host.firstElementChild as HTMLElement).style.height = "30px";
  resize({ height: 20 });
  resize({ width: 200, height: 90 });
  assert.deepEqual(moves, ["0px to 72px", "30px to 20px"]);
  t.mock.method(window, "matchMedia", () => ({ matches: true }));
  resize({ height: 10 });
  assert.equal(moves.length, 2, "reduced motion moves nothing");
  t.mock.method(window, "matchMedia", () => ({ matches: false }));
  resize({ height: 40 });
  assert.ok("moving" in (host.firstElementChild as HTMLElement).dataset);
  resize({ width: 250 });
  assert.ok(!("moving" in (host.firstElementChild as HTMLElement).dataset), "a new width ends a move on its way");
});

test("a form stays open to edits while its button prepares, unless its owner locks it", async (t) => {
  const { host, render } = mount(t);
  const working = { verb: "Buy JOEY", working: "Buying…", onPress() {} };
  const off = () => host.querySelector("fieldset")!.disabled;
  await render(form({ action: working }));
  assert.equal(off(), true);
  await render(form({ action: working, locked: false }));
  assert.equal(off(), false, "an edit still cancels a press that waits for its quote");
  await render(form({ locked: true }));
  assert.equal(off(), true);
});

test("a message stands on the side that leaves the button where it was pressed, and never out of sight", async (t) => {
  const { host, render } = mount(t);
  const said = () => host.querySelector<HTMLElement>("[data-said]")?.dataset.said;
  // The room a message takes over the button: it pushes the button down in a page, and up where the foot is held.
  let foot = false;
  let covered = false;
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
    const place = this.closest<HTMLElement>("[data-said]")?.dataset.said;
    const top = place === "over" && !foot ? 532 : place === "under" && foot ? 468 : 500;
    return new window.DOMRect(0, top, 300, 44);
  });
  // jsdom has no `elementFromPoint` at all.
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => (covered ? document.body : host.querySelector("[role=alert]")) });
  t.after(() => { Reflect.deleteProperty(document, "elementFromPoint"); });

  await render(form());
  assert.equal(said(), undefined, "a form with nothing to say measures nothing");
  await render(form({ error: "The price moved." }));
  assert.equal(said(), "under", "in a page the button stays over its message");
  foot = true;
  await render(form({ error: "Not enough SUI." }));
  assert.equal(said(), "under", "new words keep the place of the last ones");
  await render(form());
  await render(form({ error: "The price moved." }));
  assert.equal(said(), "over", "a sheet held at its foot grows upward");
  foot = false;
  covered = true;
  await render(form());
  await render(form({ error: "The price moved." }));
  assert.equal(said(), "over", "a message under a floating bar would not be read");
  covered = false;
  await render(form());
  await render(form({ error: "The price moved." }));
  covered = true;
  await render(form({ error: "Blast could not prepare gas sponsorship. Nothing was signed. Try again shortly." }));
  assert.equal(said(), "over", "longer words that reach under the bar move over the button");

  covered = false;
  await render(form());
  // jsdom has no `visualViewport` either.
  Object.defineProperty(window, "visualViewport", { configurable: true, value: { offsetTop: 0, height: 480 } });
  t.after(() => { Reflect.deleteProperty(window, "visualViewport"); });
  await render(form({ error: "The price moved." }));
  assert.equal(said(), "over", "a message behind a phone's keyboard would not be read");
});

test("a message with a link stands over the button where Tab would reach the link after it", async (t) => {
  const { host, render } = mount(t);
  const said = () => host.querySelector<HTMLElement>("[data-said]")?.dataset.said;
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
    return new window.DOMRect(0, this.closest<HTMLElement>("[data-said]")?.dataset.said === "over" ? 532 : 500, 300, 44);
  });
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => host.querySelector("[role=status]") });
  t.after(() => { Reflect.deleteProperty(document, "elementFromPoint"); });
  const link = { notice: <>Buy confirmed. <a href="https://suiscan.xyz/mainnet/tx/1">View transaction</a></> };

  await render(form(link));
  assert.equal(said(), "over");
  await render(form());
  t.mock.method(CSS, "supports", (property: string) => property === "reading-flow");
  await render(form(link));
  assert.equal(said(), "under", "a browser that reads in the order it shows");
});
