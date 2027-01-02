import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { onDemand } from "./on-demand.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

test("code that failed to load says so, and the next ask draws it", async (t) => {
  const answers = [() => Promise.reject(new Error("offline")), () => Promise.resolve("drawn")];
  let asks = 0;
  const part = onDemand<string>(() => answers[asks++]!());
  function Part() {
    const { code, failed } = part.useCode();
    return <p>{failed ? "failed" : code ?? "waiting"}</p>;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(<Part />));
  assert.equal(container.textContent, "waiting");
  await act(async () => { await part.load(); });
  assert.equal(container.textContent, "failed");
  await act(async () => { await Promise.all([part.load(), part.load()]); });
  assert.equal(container.textContent, "drawn");
  assert.equal(asks, 2);
});
