import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, pasteText } from "../../../../test/fixtures/social/test-dom.ts";
import { parsePresetPrefs, PRESET_DEFAULT_PREFS, PRESET_PREFS_COOKIE, presetPrefsCookieLine, type PresetPrefs } from "#web/components/blast-ui/preset-prefs.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellActionsProvider, useShellActions } = await import("#web/components/blast-ui/shell-actions.tsx");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { SocialViewerProvider } = await import("../SignInGate");
const { QuickBuySheet } = await import("./PhoneFrame.tsx");

const preset = (pay: PresetPrefs["pay"], amount: string): PresetPrefs => ({ ...PRESET_DEFAULT_PREFS, pay, amount, amounts: { ...PRESET_DEFAULT_PREFS.amounts, [pay]: amount } });

test("the open quick buy sheet never shows another tab's coin with this tab's amount", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  let run: ReturnType<typeof useShellActions> = () => false;
  function Runner() {
    run = useShellActions();
    return null;
  }
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const start = preset("usdc", "100");
  document.cookie = presetPrefsCookieLine(start, false);
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn={false} getAccessToken={async () => null}>
    <ShellActionsProvider><PresetPrefsProvider initial={start}><QuickBuySheet /></PresetPrefsProvider><Runner /></ShellActionsProvider>
  </SocialViewerProvider>)));
  await act(async () => { run("openQuickBuy"); });
  const field = () => document.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const otherTab = (prefs: PresetPrefs) => act(async () => {
    document.cookie = presetPrefsCookieLine(prefs, false);
    window.dispatchEvent(new window.Event("focus"));
  });
  assert.equal(field().value, "100");
  await type("");
  await otherTab({ ...start, percents: [10, 20, 30] });
  assert.equal(field().value, "", "new percents leave what is being typed");
  await otherTab(preset("sui", "7"));
  assert.equal(field().value, "7");
  // Astra, 2026-12-31: 1e-3 was saved as 13, and -5 as 5, for every Quick Buy after it.
  const saved = () => parsePresetPrefs(document.cookie.split("; ").find((pair) => pair.startsWith(`${PRESET_PREFS_COOKIE}=`))!.slice(PRESET_PREFS_COOKIE.length + 1)).amount;
  for (const odd of ["1e-3", "-5", "1 2", "2."]) {
    await type(odd);
    assert.deepEqual([field().value, saved()], [odd, "7"]);
  }
  for (const text of ["1,234", "1,2 4", "1 234,56"]) {
    await type("7");
    await act(async () => { field().select(); pasteText(field(), text); });
    assert.deepEqual([field().value, saved()], ["", "7"], text);
  }
  await type("2,5");
  assert.deepEqual([field().value, saved()], ["2.5", "2.5"]);
});
