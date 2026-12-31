import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DoButton } = await import("./SignalsView.tsx");

const states = [
  { label: "Buy", props: { buy: true }, presses: 1 },
  { label: "Join", props: { buy: true }, presses: 1 },
  { label: "Claim", props: {}, presses: 1 },
  { label: "Retry", props: {}, presses: 1 },
  { label: "Claiming", props: { busy: true }, presses: 0 },
  { label: "Claimed", props: { done: true }, presses: 0 },
  { label: "Sent", props: { done: true }, presses: 0 },
];

for (const { label, props, presses } of states) {
  test(`${label} on a row is quiet and ${presses ? "takes a press" : "takes no press"}`, async (t) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); container.remove(); });
    let pressed = 0;
    await act(async () => root.render(<DoButton {...props} label={label} name={`${label}: MOON`} onPress={() => { pressed += 1; }} />));
    const button = container.querySelector("button")!;
    assert.equal(button.classList.contains("pri"), false, "a button on every row is never the page\u2019s main one");
    assert.equal(button.getAttribute("aria-disabled"), presses ? null : "true");
    await act(async () => button.click());
    assert.equal(pressed, presses);
  });
}
