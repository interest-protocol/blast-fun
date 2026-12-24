import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastBody } = await import("./Toasts.tsx");

/** The top and left of a 48px Buy button in a 1440x900 window, whose messages are 112px tall and end at 820. */
type Button = Readonly<{ top: number; left?: number }>;

for (const [what, messages, button, over] of [
  ["a button in the corner has the message right over it", 1, { top: 740 }, "168px"],
  ["a button higher up leaves the message in its corner", 1, { top: 608 }, ""],
  ["a second message that would reach the button moves both over it", 2, { top: 608 }, "300px"],
  ["a button in another column moves nothing", 1, { top: 740, left: 200 }, ""],
] as const satisfies readonly (readonly [string, number, Button, string])[]) {
  test(what, async (t) => {
    const place: Button = button;
    t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
      return this.matches("[data-trade]") ? new window.DOMRect(place.left ?? 1090, place.top, 320, 48) : new window.DOMRect(1080, 708, 344, 112);
    });
    t.mock.getter(window.HTMLElement.prototype, "offsetHeight", () => 112);
    t.mock.property(window, "innerHeight", 900);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    t.after(async () => { await act(async () => root.unmount()); host.remove(); });
    await act(async () => root.render(<>
      <aside id="coin-trade"><button data-trade="" type="button">Buy</button></aside>
      <ol data-sonner-toaster="">
        {Array.from({ length: messages }, (_, id) => <li data-sonner-toast="" key={id}><ToastBody id={id} options={{}} title="Bought JOEY" /></li>)}
      </ol>
    </>));
    assert.equal(host.querySelector("ol")!.style.getPropertyValue("--over-button"), over);
  });
}
