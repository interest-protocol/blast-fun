import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ComponentProps } from "react";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { PRESET_DEFAULT_PREFS, presetPrefsCookieLine, type PresetPrefs } from "#web/components/blast-ui/preset-prefs.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellActionsProvider, useShellActions } = await import("#web/components/blast-ui/shell-actions.tsx");
const { PresetPrefsProvider } = await import("#web/components/blast-ui/use-preset-prefs.tsx");
const { SocialViewerProvider } = await import("../SignInGate");
const { QuickBuySheet } = await import("./PhoneFrame.tsx");

const preset = (pay: PresetPrefs["pay"], amount: string): PresetPrefs => ({ ...PRESET_DEFAULT_PREFS, pay, amount, amounts: { ...PRESET_DEFAULT_PREFS.amounts, [pay]: amount } });

/** Opens the sheet, as the Buy that shows its amount does. */
async function openSheet(t: TestContext, start: PresetPrefs, props: ComponentProps<typeof QuickBuySheet> = {}) {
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
  document.cookie = presetPrefsCookieLine(start, false);
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn={false} getAccessToken={async () => null}>
    <ShellActionsProvider><PresetPrefsProvider initial={start}><QuickBuySheet {...props} /></PresetPrefsProvider><Runner /></ShellActionsProvider>
  </SocialViewerProvider>)));
  await act(async () => { run("openQuickBuy"); });
}

test("the open quick buy sheet never shows another tab's coin with this tab's amount", async (t) => {
  const start = preset("usdc", "100");
  await openSheet(t, start);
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
});

test("on a phone the sheet leads back to the Profile menu, and nowhere when the board opened it", async (t) => {
  t.mock.method(window, "matchMedia", (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  const ways = () => ["Back", "Close"].filter((name) => document.querySelector(`[role="dialog"] [aria-label="${name}"]`));
  await t.test("menu", async (menu) => {
    await openSheet(menu, preset("sui", "2"));
    assert.deepEqual(ways(), ["Back", "Close"]);
  });
  await t.test("board", async (board) => {
    await openSheet(board, preset("sui", "2"), { fromMenu: false });
    assert.deepEqual(ways(), ["Close"]);
  });
});
