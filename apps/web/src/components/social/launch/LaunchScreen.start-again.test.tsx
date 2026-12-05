import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { toast: sonner } = await import("sonner");
type ToastEntry = import("sonner").ToastT;
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { LaunchPageFrame } = await import("./LaunchScreen");
const { fillLaunchAmounts, initialLaunchState, launchStore, useLaunchState } = await import("./launch-store");
type LaunchState = import("./launch-store").LaunchState;

/**
 * The launch page's "New coin": it offers itself only once the creator has
 * something of their own, empties every field and picture, and its undo puts
 * the whole page back. The page fills the raise amounts from the raise coin's
 * price on its own, which is why `priced()` is here: those two numbers are the
 * page's work, not the creator's, so they must not summon the control.
 */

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

const fresh = (change: Partial<LaunchState> = {}): LaunchState => ({
  ...initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } }),
  phase: "ready",
  accountId: "account-a",
  ...change,
});

/** A coin the creator has filled in, on the step they reached, with errors already shown. */
function typed(change: Partial<LaunchState> = {}): LaunchState {
  const base = fresh();
  return {
    ...base,
    step: "details",
    draftId: "00000000-0000-4000-8000-000000000101",
    version: 2,
    logoUrl: "https://blob.example/pip.webp",
    amountsFor: null,
    touched: new Set(["name", "symbol"]),
    reviewed: true,
    draft: { ...base.draft, name: "Pip", symbol: "PIP", tagline: "The friendliest coin on Sui", virtual_quote: 1_694, graduation_target: 4_800, first_buy: 25 },
    ...change,
  };
}

/** The launch page's own frame, under the shell's real toasts. */
async function mountPage(t: import("node:test").TestContext, state: LaunchState) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  // A page from an earlier case may still be subscribed, so the seed is an act too.
  await act(async () => launchStore.reset(state));
  sonner.dismiss();
  function Page() {
    return <LaunchPageFrame state={useLaunchState()}><div className="card" /></LaunchPageFrame>;
  }
  await act(async () => root.render(<ToastProvider><Page /></ToastProvider>));
  const unmount = async () => { await act(async () => root.unmount()); container.remove(); };
  let live = true;
  t.after(async () => { if (live) await unmount(); sonner.dismiss(); });
  const action = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("New coin")) ?? null;
  /** The toast the page handed the shell, and its undo as the trader presses it. */
  const offer = async () => {
    // sonner's list also carries dismissals; a live toast is the one with markup.
    const entry = sonner.getToasts().at(-1) as ToastEntry | undefined;
    if (!entry?.jsx) return null;
    const shown = dom.document.createElement("div");
    dom.document.body.append(shown);
    const toastRoot = createRoot(shown);
    await act(async () => toastRoot.render(<>{entry.jsx as React.ReactNode}</>));
    const undo = [...shown.querySelectorAll("button")].find((button) => button.textContent === "Undo");
    return {
      id: entry.id, duration: entry.duration,
      press: async () => { await act(async () => undo!.click()); await act(async () => toastRoot.unmount()); shown.remove(); },
    };
  };
  return { action, offer, press: async () => act(async () => action()!.click()), unmount: async () => { live = false; await unmount(); } };
}

test("New coin empties the form to the defaults, and its undo brings the whole page back", async (t) => {
  const page = await mountPage(t, typed());
  assert.ok(page.action(), "a creator with a coin of their own is offered a new one");

  await page.press();
  const after = launchStore.get();
  assert.deepEqual([after.draft.name, after.draft.symbol, after.draft.tagline, after.draft.first_buy], ["", "", "", 0]);
  assert.deepEqual([after.draft.virtual_quote, after.draft.graduation_target], [0, 0], "the raise amounts wait for the coin's price again");
  assert.equal(after.amountsFor, after.draft.quote_type, "and they are asked for");
  assert.deepEqual([after.logoUrl, after.logoPreview, after.cover, after.coverPreview], [null, null, null, null], "a fresh coin carries no picture of the old one");
  assert.equal(after.step, "coin", "the creator starts at the first step");
  assert.equal(after.dirty, true, "the empty coin is queued to save");
  assert.equal(after.touched.size, 0, "nothing counts as typed, so an empty form shows no errors");
  assert.equal(after.reviewed, false, "and the errors Review had shown are gone");
  assert.equal(page.action(), null, "with nothing of the creator's left, the control stands down");

  const offer = await page.offer();
  assert.equal(offer?.duration, 7000, "the undo goes away on its own, so it cannot be pressed against a coin typed later");
  assert.equal(offer?.id, "launch-start-again", "a second press replaces the offer instead of stacking one");

  await offer!.press();
  const back = launchStore.get();
  assert.deepEqual([back.draft.name, back.draft.symbol, back.draft.first_buy], ["Pip", "PIP", 25], "the undo brings the coin back whole");
  assert.deepEqual([back.draft.virtual_quote, back.draft.graduation_target], [1_694, 4_800], "with its own raise amounts");
  assert.equal(back.amountsFor, null, "which are no longer waiting on a price");
  assert.equal(back.logoUrl, "https://blob.example/pip.webp", "and its logo");
  assert.equal(back.step, "details", "on the step the creator had reached");
  assert.deepEqual([[...back.touched], back.reviewed], [["name", "symbol"], true], "with what they had filled in still counted as typed");
});

test("New coin stays away from a coin the creator has not started", async (t) => {
  const untouched = await mountPage(t, fresh({ draftId: null }));
  assert.equal(untouched.action(), null, "an untouched coin has nothing to throw away");

  // The page's own work: the raise amounts arrive from the price a second after it opens.
  await act(async () => fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "1.77"));
  const priced = launchStore.get();
  assert.ok(priced.draft.graduation_target > 0, "the price filled the raise target");
  assert.equal(untouched.action(), null, "which is the page's default, not the creator's coin");

  const launching = await mountPage(t, typed({ publishing: true, step: "review" }));
  assert.equal(launching.action(), null, "a coin on its way to the chain is fixed");
});

test("A picture on its own is something to start again from", async (t) => {
  const page = await mountPage(t, fresh({ draftId: "00000000-0000-4000-8000-000000000103", logoPreview: "data:image/webp;base64,AA" }));
  assert.ok(page.action(), "the logo is the creator's own work");

  await page.press();
  assert.equal(launchStore.get().logoPreview, null, "so a fresh coin drops it");
  const offer = await page.offer();
  assert.ok(offer, "and offers to bring it back");
  await offer!.press();
  assert.equal(launchStore.get().logoPreview, "data:image/webp;base64,AA");
});

test("The undo belongs to the draft and the account it was offered on", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  const offer = await page.offer();

  // The creator switched account while the offer stood: the old coin is not theirs to write here.
  await act(async () => launchStore.set({ accountId: "account-b", draftId: "00000000-0000-4000-8000-000000000199" }));
  await offer!.press();
  const now = launchStore.get();
  assert.equal(now.draft.name, "", "the other account's coin keeps its own empty form");
  assert.equal(now.accountId, "account-b");
});

test("Leaving the launch page takes the offer with it", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  assert.equal(sonner.getToasts().length, 1, "the undo is showing");

  await page.unmount();
  assert.equal(sonner.getToasts().length, 0, "and goes with the page, whose draft is the only one it could put back");
});
