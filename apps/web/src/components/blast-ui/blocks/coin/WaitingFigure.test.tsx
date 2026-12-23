import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HeaderFacts } = await import("./HeaderFacts.tsx");

// This fails if a figure that never arrives keeps its skeleton or changes its width, or a figure its read had no answer for looks like it is still coming.
test("a waiting figure ends as a dash in the same space, and a settled one is a dash at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const box = document.createElement("div");
  const root = createRoot(box);
  t.after(() => act(async () => root.unmount()));
  const facts = [{ label: "Holders", value: undefined }];
  await act(async () => root.render(<><HeaderFacts waiting facts={facts} /><HeaderFacts facts={facts} /></>));
  const figures = () => [...box.querySelectorAll("dd")].map((dd) => dd.textContent);
  assert.deepEqual(figures(), ["00.0K", "\u2014No figure"]);
  await act(async () => t.mock.timers.tick(15_000));
  assert.deepEqual(figures(), ["00.0K\u2014No figure", "\u2014No figure"]);
});
