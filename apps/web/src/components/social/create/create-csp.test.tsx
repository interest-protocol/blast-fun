import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToString } from "react-dom/server";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { hydrateRoot } = await import("react-dom/client");
const { CreateView } = await import("./CreateView");
const { createStore } = await import("./create-store");
const { SplitBar } = await import("#web/components/blast-ui/SplitBar.tsx");
const { StyleNonceContext } = await import("../../ui-libraries/style-nonce");
const NONCE = "createStylesTestNonce0123456789abcdef";
const ringCss = readFileSync(new URL("../../blast-ui/blocks/coin/allocation-donut.module.css", import.meta.url), "utf8");

test("Create's three splits are drawn before hydration under strict CSP", () => {
  createStore.reset({ phase: "visitor", step: "raise" });
  const page = <StyleNonceContext value={NONCE}><CreateView state={createStore.get()} onLogo={() => undefined} onList={() => undefined} onRetry={() => undefined} signIn={null} /></StyleNonceContext>;
  const container = dom.document.createElement("div");
  container.innerHTML = renderToString(page);
  try {
    assert.equal(container.querySelectorAll("svg:has(> circle[data-shade])").length, 3);
    const drawn = [...container.querySelectorAll("[data-shade]")];
    for (const part of drawn) {
      assert.equal(part.hasAttribute("style"), false, "a split must not use blocked HTML style attributes");
      assert.equal(part.hasAttribute("data-csp-style"), false, "a split must not wait for hydration");
      assert.ok(ringCss.includes(`[data-shade="${part.getAttribute("data-shade")}"]`), "the stylesheet supplies every colour");
    }
  } finally {
    createStore.reset();
  }
});

test("allocation styles remain scoped and update when shares change after hydration", async () => {
  const page = (parts: readonly (readonly [number, string, string])[]) => <StyleNonceContext value={NONCE}><SplitBar parts={parts} /><SplitBar parts={[[2500, "var(--ink-tint-1)", "Pool"], [7500, "var(--ink)", "Buyers"]]} /></StyleNonceContext>;
  const initial = page([[4500, "var(--ink)", "Buyers"], [5500, "var(--ink-tint-1)", "Pool"]]);
  const container = dom.document.createElement("div");
  container.innerHTML = renderToString(initial);
  dom.document.body.append(container);
  const shares = () => [...container.querySelectorAll(".split-bar i")].map((element) => Number.parseFloat(dom.window.getComputedStyle(element).flex));
  const errors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    assert.deepEqual(shares(), [4500, 5500, 2500, 7500]);
    await act(async () => { root = hydrateRoot(container, initial, { onRecoverableError: (error) => errors.push(error) }); });
    await act(async () => { root!.render(page([[0, "var(--ink)", "Buyers"], [6000, "var(--ink-tint-1)", "Pool"], [4000, "var(--ink-tint-2)", "Team"], [NaN, "var(--faint)", "Invalid"], [Infinity, "var(--faint)", "Invalid"], [-100, "var(--faint)", "Invalid"]])); });
    assert.deepEqual(shares(), [6000, 4000, 2500, 7500]);
    assert.deepEqual(errors, []);
    for (const sheet of container.querySelectorAll("style")) assert.equal(sheet.nonce, NONCE);
    for (const sheet of container.querySelectorAll("style")) sheet.textContent = "";
    assert.deepEqual(shares(), [6000, 4000, 2500, 7500], "the shares hold where the browser refuses the page's style tag");
  } finally {
    if (root) await act(async () => root!.unmount());
    container.remove();
  }
});
