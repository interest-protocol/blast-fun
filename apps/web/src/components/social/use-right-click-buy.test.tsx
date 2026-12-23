import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useRightClickBuy, useRightClickBuyPresses } = await import("./use-right-click-buy.ts");

test("the switch is off at first, belongs to one account, and is not there without a mouse or signed out", async (t) => {
  const page = document.createElement("div");
  page.setAttribute("data-blast-ui", "");
  document.body.append(page);
  let mouse = true;
  let has = true;
  t.mock.method(globalThis.CSS, "supports", () => has);
  t.mock.method(window, "matchMedia", () => ({ matches: mouse, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  let choice: ReturnType<typeof useRightClickBuy> = null;
  function Shell({ account }: { account: string | null }) {
    choice = useRightClickBuy(account);
    useRightClickBuyPresses(account);
    return null;
  }
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  const as = async (account: string | null) => {
    await act(async () => root.render(<Shell account={account} key={`${account}-${mouse}`} />));
    const listening = page.hasAttribute("data-right-click-buy");
    assert.equal(listening, choice?.on ?? false, "it listens only while it is on");
    return choice?.on ?? null;
  };
  assert.equal(await as("mira"), false);
  await act(async () => choice!.onChange(true));
  assert.equal(await as("mira"), true);
  assert.equal(window.localStorage.getItem("blast.rightClickBuy"), '["mira"]');
  assert.equal(await as("kai"), false, "another account on this device does not inherit it");
  assert.equal(await as(null), null, "signed out");
  mouse = false;
  assert.equal(await as("mira"), null, "a phone");
  mouse = true;
  has = false;
  assert.equal(await as("mira"), null, "a browser that cannot show the bolt over a coin");
  has = true;
  assert.equal(await as("mira"), true, "kept until it is turned off");
  t.mock.method(window.Storage.prototype, "setItem", () => { throw new Error("QuotaExceeded"); });
  await act(async () => choice!.onChange(false));
  assert.equal(await as("mira"), false);
  for (const key of ["blast.celebrate", "blast.rightClickBuy"]) {
    await act(async () => window.dispatchEvent(new window.StorageEvent("storage", { key })));
    assert.equal(await as("mira"), false, `off stays off when storage refused it and another tab changes ${key}`);
  }
});
