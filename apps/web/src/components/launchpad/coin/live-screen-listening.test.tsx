import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LiveScreen, useLiveListening, useReportListening } = await import("./LiveScreen.tsx");

/**
 * `useReportListening` sets one boolean and clears it on unmount. It does not count its callers.
 *
 * Pinned, because a second reporter on the same page is an easy thing to add and a quiet thing to
 * get wrong: when it unmounts it clears the flag while the first is still listening, and
 * `marketPoll` reads that flag to choose between a 60 s pace and a 15 s one. Every market read on
 * the page would quadruple its rate, with nothing on screen to show for it. One owner per page.
 */
function Reporter() {
  useReportListening(true);
  return null;
}

test("a second reporter clears the flag the first one set, so only one may report", async () => {
  // Read through the DOM rather than out of a captured variable: that is what a consumer of the
  // flag actually does, and a render that writes to an outer binding is the thing the compiler
  // cannot optimize.
  function Listening() {
    return <span data-listening={useLiveListening() || undefined} />;
  }
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  const listening = () => container.querySelector("[data-listening]") !== null;
  const draw = (second: boolean) => <LiveScreen enabled>
    <Reporter />
    {second ? <Reporter /> : null}
    <Listening />
  </LiveScreen>;

  await act(async () => root.render(draw(true)));
  assert.equal(listening(), true, "both reporters say they are listening");

  // The second unmounts. The first is still mounted and still listening.
  await act(async () => root.render(draw(false)));
  assert.equal(listening(), false,
    "and the flag is cleared anyway: the hook sets a boolean, it does not count");

  await act(async () => root.unmount());
  container.remove();
});
