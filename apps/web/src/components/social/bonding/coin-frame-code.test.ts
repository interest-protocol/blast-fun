import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

test("chart code that fails to load leaves the plain frame, and the next press asks for it again", async (t) => {
  installTestDom();
  const { coinFrame, onCoinFrame, warmCoinPage } = await import("./coin-frame-code.ts");
  let asked = 0;
  const hooks = registerHooks({ resolve: (specifier, context, next) => {
    if (specifier.endsWith("/OpeningPoolChart.tsx") && ++asked === 1) throw new Error("chunk lost");
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  let drawn = 0;
  t.after(onCoinFrame(() => { drawn += 1; }));
  warmCoinPage();
  await waitFor(() => asked === 1 && coinFrame(), "the plain frame", 10_000);
  const plain = coinFrame();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(drawn, 1);
  warmCoinPage();
  await waitFor(() => drawn === 2, "the frame with its chart", 10_000);
  assert.notEqual(coinFrame(), plain);
  assert.equal(asked, 2);
  warmCoinPage();
  assert.equal(drawn, 2);
});
