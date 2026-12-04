import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { HotTag } from "./Tag.tsx";

/**
 * A hot coin says so once.
 *
 * Each HOT pill sits inside a link whose hidden label already ends in "hot", so a pill that is not
 * hidden is read on top of it: the phone row announced "HOT" from the pill and "hot" again from the
 * label, one after the other, on every hot coin in the list.
 */
test("every form of the HOT pill is hidden from assistive tech, so the row's own label says it once", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  for (const form of ["phone", "desktop", "card", "image"] as const) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<HotTag form={form} />));
    const pill = host.firstElementChild!;
    assert.equal(pill.getAttribute("aria-hidden"), "true", `the ${form} pill is read on top of the link's own name`);
    assert.match(pill.textContent ?? "", /HOT/, `the ${form} pill still shows the word`);
    await act(async () => root.unmount());
    host.remove();
  }
});
