import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellPrefsBoot } = await import("../../../ShellPrefsBoot.tsx");
const { SHELL_PREF_KEYS } = await import("../../../prefs.ts");
const { ownAmount, useRememberedAmounts } = await import("../../../use-shell-prefs.ts");
const { TradeBalance } = await import("../../coin/CoinTradeCard.tsx");
const { DesktopBalance } = await import("../desktop/DesktopPortfolio.tsx");
const { PortfolioWallet } = await import("./PortfolioWallet.tsx");
const { PRESET_DEFAULT_PREFS } = await import("../../../preset-prefs.ts");
const { PresetPrefsProvider } = await import("../../../use-preset-prefs.tsx");
const { useKitPopoverTrigger } = await import("../../../kit/KitPopover.tsx");
const { HomeDock } = await import("../../../../social/HomeDock.tsx");
type Account = Parameters<typeof useRememberedAmounts>[0];

const noop = () => {};
const drawer = { today: null, coins: [], page: null, open: true, onPage: noop, onSell: noop, onBuy: noop };

function Dock() {
  return <HomeDock balances={{ sui: "14300000000", usdc: "2360000" }} guest={false} onPortfolio={noop} presetTrigger={useKitPopoverTrigger()} ready />;
}

/** A page whose device still remembers the eye that was pressed on the old site. */
async function oldVisit(t: test.TestContext) {
  window.localStorage.setItem(SHELL_PREF_KEYS.amountsHidden, "true");
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  t.after(async () => {
    await act(async () => root.unmount());
    mount.remove();
    window.localStorage.clear();
  });
  function Page({ account }: Readonly<{ account: Account }>) {
    useRememberedAmounts(account);
    return <>
      <p id="own"><TradeBalance figure="2.6" unit="SUI" /></p>
      <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><Dock /></PresetPrefsProvider>
      <div id="phone"><PortfolioWallet balances={[]} today={null} total="$44.00" /></div>
      <DesktopBalance header={{ value: "$44", today: null }} onWallet={noop} portfolio={{ ...drawer, total: "$44.00" }} tokens={null} />
    </>;
  }
  const show = (account: Account) => act(async () => root.render(<><ShellPrefsBoot nonce={null} /><Page account={account} /></>));
  return { show, own: () => mount.querySelector("#own")!.textContent, remembered: () => window.localStorage.getItem(SHELL_PREF_KEYS.amountsHidden) };
}

for (const place of ["#phone", "#pf-sheet"]) {
  test(`balances hidden on the old site show again after one press on the eye in ${place}`, async (t) => {
    const page = await oldVisit(t);
    await page.show("signed-in");
    assert.equal(page.own(), "Balance ••••\u00a0SUI");
    const eye = document.querySelector<HTMLButtonElement>(`${place} button[aria-label="Show balances"]`)!;
    await act(async () => eye.click());
    assert.deepEqual([page.own(), page.remembered(), eye.getAttribute("aria-label")], ["Balance 2.6\u00a0SUI", "false", "Hide balances"]);
    assert.equal(ownAmount("2.6 SUI"), "2.6 SUI");
    await act(async () => eye.click());
    assert.deepEqual([page.own(), page.remembered(), ownAmount("2.6 SUI")], ["Balance ••••\u00a0SUI", "true", "••••"]);
  });
}

test("the eye pressed in another tab hides and shows balances here too", async (t) => {
  const page = await oldVisit(t);
  await page.show("signed-in");
  for (const [remembered, own] of [["false", "2.6"], ["true", "••••"]] as const) {
    window.localStorage.setItem(SHELL_PREF_KEYS.amountsHidden, remembered);
    const pressed = new window.Event("storage");
    Object.assign(pressed, { key: SHELL_PREF_KEYS.amountsHidden });
    await act(async () => window.dispatchEvent(pressed));
    assert.equal(page.own(), `Balance ${own}\u00a0SUI`);
  }
});

test("a visitor, who has no eye to press, sees every figure, and hides again once signed in", async (t) => {
  const page = await oldVisit(t);
  await page.show("loading");
  assert.equal(page.own(), "Balance ••••\u00a0SUI", "nobody knows yet who is looking");
  await page.show("guest");
  assert.deepEqual([page.own(), page.remembered()], ["Balance 2.6\u00a0SUI", "true"]);
  await page.show("guest-pending");
  await page.show("signed-in");
  assert.equal(page.own(), "Balance ••••\u00a0SUI");
});

test("hidden balances leave what one press spends readable in the dock", async (t) => {
  const page = await oldVisit(t);
  await page.show("signed-in");
  const dock = document.querySelector("[data-shell-dock]")!;
  const balances = [...dock.querySelectorAll("[data-balance]")].map((one) => one.textContent);
  assert.deepEqual([...balances, dock.querySelector("[data-guide-preset]")!.textContent], ["••• SUI", "••• USDC", "Buy preset 2 SUI"]);
});
