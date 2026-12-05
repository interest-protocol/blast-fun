import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LaunchPageFrame } = await import("./LaunchScreen");
const { initialLaunchState, launchStore, useLaunchState } = await import("./launch-store");
type LaunchState = import("./launch-store").LaunchState;

const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "0",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

/** A coin the creator has filled in, on the step they reached. */
function typed(change: Partial<LaunchState> = {}): LaunchState {
  const base = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  return {
    ...base,
    phase: "ready",
    step: "details",
    draftId: "00000000-0000-4000-8000-000000000101",
    version: 2,
    logoUrl: "https://blob.example/pip.webp",
    amountsFor: null,
    draft: { ...base.draft, name: "Pip", symbol: "PIP", tagline: "The friendliest coin on Sui", virtual_quote: 1_694, graduation_target: 4_800, first_buy: 25 },
    ...change,
  };
}

/** The launch page's own frame, with the toast it would show. */
async function mountPage(t: import("node:test").TestContext, state: LaunchState) {
  const toasts: { title: string; undo?: () => void }[] = [];
  const { ToastContext } = await import("#web/components/blast-ui/Toasts.tsx");
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  launchStore.reset(state);
  function Page() {
    return <LaunchPageFrame state={useLaunchState()}><div className="card" /></LaunchPageFrame>;
  }
  await act(async () => root.render(
    <ToastContext value={(title, options) => { toasts.push({ title, undo: options?.action?.onClick }); }}>
      <Page />
    </ToastContext>,
  ));
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const action = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("New coin")) ?? null;
  return { action, toasts, press: async () => act(async () => action()!.click()) };
}

test("New coin empties the form to the defaults, and its undo brings the coin back", async (t) => {
  const page = await mountPage(t, typed());
  assert.ok(page.action(), "a creator with a coin of their own is offered a new one");

  await page.press();
  const after = launchStore.get();
  assert.deepEqual([after.draft.name, after.draft.symbol, after.draft.tagline, after.draft.first_buy], ["", "", "", 0]);
  assert.deepEqual([after.draft.virtual_quote, after.draft.graduation_target], [0, 0], "the raise amounts wait for the coin's price again");
  assert.equal(after.amountsFor, after.draft.quote_type, "and they are asked for");
  assert.equal(after.step, "coin", "the creator starts at the first step");
  assert.equal(after.dirty, true, "the empty coin is queued to save");
  assert.equal(after.touched.size, 0, "nothing counts as typed, so an empty form shows no errors");
  assert.equal(page.toasts.length, 1, "one toast, with the undo");

  page.toasts[0]!.undo!();
  const back = launchStore.get();
  assert.deepEqual([back.draft.name, back.draft.symbol, back.draft.first_buy], ["Pip", "PIP", 25], "the undo brings the coin back whole");
});

test("New coin stays away from an untouched coin and from one that is launching", async (t) => {
  const base = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  const untouched = await mountPage(t, { ...base, phase: "ready", draftId: "00000000-0000-4000-8000-000000000102" });
  assert.equal(untouched.action(), null, "an untouched coin has nothing to throw away");

  const launching = await mountPage(t, typed({ publishing: true, step: "review" }));
  assert.equal(launching.action(), null, "a coin on its way to the chain is fixed");
});
