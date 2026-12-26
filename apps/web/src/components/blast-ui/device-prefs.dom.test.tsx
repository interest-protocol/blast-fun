import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { setDevicePref, useDevicePrefs } = await import("./device-prefs.ts");

test("a choice that storage refused stays as picked when another tab changes that one or something else", async (t) => {
  const page = document.createElement("div");
  function Names() {
    return <>{String(useDevicePrefs().buyAlerts)}</>;
  }
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<Names />));
  await act(async () => setDevicePref("buyAlerts", false));
  assert.equal(window.localStorage.getItem("blast.buyAlerts"), "false");
  t.mock.method(window.Storage.prototype, "setItem", () => { throw new Error("QuotaExceeded"); });
  await act(async () => setDevicePref("buyAlerts", true));
  for (const key of ["blast.celebrate", "blast.buyAlerts"]) {
    await act(async () => window.dispatchEvent(new window.StorageEvent("storage", { key })));
    assert.equal(page.textContent, "true", key);
  }
});
