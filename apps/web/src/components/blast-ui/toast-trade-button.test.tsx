import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastBody } = await import("./Toasts.tsx");
// Not `t.mock.property`: on jsdom's window it stops every later render.
Object.defineProperty(window, "innerHeight", { value: 900, configurable: true, writable: true });

/** The top and left of a 48px Buy button in a 1440x900 window, whose messages are 112px tall and end at 820. */
type Button = Readonly<{ top: number; left?: number }>;

/** Some messages on a coin page. `button` can be moved; `page` draws the page with or without its trade card. */
async function shown(t: TestContext, messages: number, button: Button) {
  const place = { button };
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
    return this.matches("[data-trade]") ? new window.DOMRect(place.button.left ?? 1090, place.button.top, 320, 48) : new window.DOMRect(1080, 708, 344, 112);
  });
  t.mock.getter(window.HTMLElement.prototype, "offsetHeight", () => 112);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const toasts = <ol data-sonner-toaster="">
    {Array.from({ length: messages }, (_, id) => <li data-sonner-toast="" key={id}><ToastBody id={id} options={{}} title="Bought JOEY" /></li>)}
  </ol>;
  const page = (card: boolean) => act(async () => root.render(<>{card ? <aside id="coin-trade"><button data-trade="" type="button">Buy</button></aside> : null}{toasts}</>));
  await page(true);
  return { place, page, over: () => host.querySelector("ol")!.style.getPropertyValue("--over-button") };
}

for (const [what, messages, button, over] of [
  ["a button in the corner has the message right over it", 1, { top: 740 }, "168px"],
  ["a button higher up leaves the message in its corner", 1, { top: 608 }, ""],
  ["a second message that would reach the button moves both over it", 2, { top: 608 }, "300px"],
  ["a button in another column moves nothing", 1, { top: 740, left: 200 }, ""],
] as const satisfies readonly (readonly [string, number, Button, string])[]) {
  test(what, async (t) => {
    assert.equal((await shown(t, messages, button)).over(), over);
  });
}

test("a button that comes under a message later has it right over it, and a page without one gives it its corner back", async (t) => {
  t.mock.method(globalThis, "requestAnimationFrame", (look: FrameRequestCallback) => { look(0); return 1; });
  const sizes = new Map<Element, () => void>();
  t.mock.property(globalThis, "ResizeObserver", class {
    changed: () => void;
    constructor(changed: () => void) { this.changed = changed; }
    observe(box: Element) { sizes.set(box, this.changed); }
    unobserve(box: Element) { sizes.delete(box); }
    disconnect() { sizes.clear(); }
  } as unknown as typeof ResizeObserver);
  const { place, page, over } = await shown(t, 1, { top: 608 });

  place.button = { top: 740 };
  window.dispatchEvent(new window.Event("scroll"));
  assert.equal(over(), "168px", "the page scrolled");
  place.button = { top: 608 };
  window.dispatchEvent(new window.Event("resize"));
  assert.equal(over(), "", "the window changed");
  place.button = { top: 740 };
  window.dispatchEvent(new window.Event("transitionend"));
  assert.equal(over(), "168px", "it slid in");
  place.button = { top: 608 };
  window.dispatchEvent(new window.Event("resize"));
  place.button = { top: 740 };
  sizes.get(document.querySelector("#coin-trade")!)!();
  assert.equal(over(), "168px", "the card grew");

  const card = document.querySelector("#coin-trade")!;
  const left = sizes.get(card)!;
  await page(false);
  left();
  assert.equal(over(), "", "the trader left the coin");
});
