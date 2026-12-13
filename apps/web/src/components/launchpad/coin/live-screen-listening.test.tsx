import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LiveScreen, useLiveListening, useReportListening } = await import("./LiveScreen.tsx");

/**
 * The rule: while anything on the page is listening, the page's listening flag is true.
 *
 * `marketPoll` reads that flag to choose between a 60 s pace and a 15 s one, so a flag that goes
 * false while the stream is still live quadruples every market read on the page with nothing wrong
 * on screen. The flag is what the rest of the page trusts, and this is the promise it makes.
 *
 * Written as the rule rather than as today's hazard on purpose. The hook sets a boolean and clears
 * it on unmount -- it does not count its callers -- so a second reporter clears the flag out from
 * under the first, which is why the coin page has exactly one. A test that asserted *that* would
 * pass for a page that added a second reporter and fail the day somebody taught the hook to count:
 * it would punish the repair and wave through the fault. This one fails for both.
 */
function Reporter() {
  useReportListening(true);
  return null;
}

function harness() {
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  return { container, root: createRoot(container) };
}

function Listening() {
  return <span data-listening={useLiveListening() || undefined} />;
}

test("while one reporter is listening, the page is listening", async () => {
  const { container, root } = harness();
  const listening = () => container.querySelector("[data-listening]") !== null;

  await act(async () => root.render(<LiveScreen enabled><Reporter /><Listening /></LiveScreen>));
  assert.equal(listening(), true);

  // Nothing is listening any more, and the flag says so.
  await act(async () => root.render(<LiveScreen enabled><Listening /></LiveScreen>));
  assert.equal(listening(), false);

  await act(async () => root.unmount());
  container.remove();
});

/*
 * The case that broke the coin page: one of two reporters goes away and the other is still
 * listening. The flag must stay true, because the page still is. Today that means the page keeps a
 * single owner and anything else subscribes with `useLiveCoin`, which reports nothing; if the hook
 * is ever taught to count its callers, this passes for that reason instead. Either way the page's
 * reads stay at their 60 s pace, which is the thing being protected.
 */
test("a reporter leaving does not stop the page listening while another still is", async () => {
  const { container, root } = harness();
  const listening = () => container.querySelector("[data-listening]") !== null;
  const draw = (second: boolean) => <LiveScreen enabled>
    <Reporter />
    {second ? <Reporter key="second" /> : null}
    <Listening />
  </LiveScreen>;

  await act(async () => root.render(draw(true)));
  assert.equal(listening(), true);

  await act(async () => root.render(draw(false)));
  assert.equal(listening(), true,
    "the first reporter is still mounted and still listening, so the page is");

  await act(async () => root.unmount());
  container.remove();
});
