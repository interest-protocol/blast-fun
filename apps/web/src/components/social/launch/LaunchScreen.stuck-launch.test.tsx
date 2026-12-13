import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";
import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { LaunchApiOptions } from "./launch-client";

/**
 * A launch that cannot finish has a way out: the creator starts another coin,
 * and the one that started stays where it is.
 *
 * The case that found this: a coin published from the creator's wallet, then
 * its pool step could not run because the venue was paused. Nothing failed,
 * so nothing was an error — and a page that only offers the way out after an
 * error left that creator with a locked form and no second coin.
 *
 * What must stay true: the coin that started is never discarded. Its draft is
 * the only page that can finish its launch, and the server refuses to abandon
 * it, so the way out starts a second draft and writes nothing to the first.
 */

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { toast: sonner } = await import("sonner");
type ToastEntry = import("sonner").ToastT;
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { LaunchPageFrame, LaunchProgressNotice, LaunchWayOut } = await import("./LaunchScreen");
const { LaunchSheet } = await import("./LaunchReview");
const { publishingNote } = await import("./launch-review-model");
const { adoptLaunchDraft, useFreshLaunchReset } = await import("./use-launch-draft");
const { canResetToFreshLaunchDraft, canStartAnotherLaunchDraft, launchCannotProceed, launchStore, launchWaitingOnPool, initialLaunchState, useLaunchState } = await import("./launch-store");
type LaunchState = import("./launch-store").LaunchState;

const RULES: LaunchRules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
  creation_fee: "0", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE], cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

const DRAFT_ID = "00000000-0000-4000-8000-000000000501";

/**
 * The stuck launch as the page really holds it: a stored draft read back by
 * `adoptLaunchDraft`, not a state object written by hand. Its venue is the
 * paused one, which a launching draft keeps because it already signed for it.
 *
 * `coin_published: true` is the live server's shape, and it is the whole
 * point of this fixture. The deployed backend sets that field whenever the
 * coin is recorded and the read asks for it, and the page's own
 * `fetchLaunchDraft` always asks (`generationPath`). A fixture without it
 * describes a server that answers nobody: the first version of this file
 * omitted it and every one of these pins passed while the live page offered
 * the creator nothing.
 */
function stuckOnItsPool(change: Partial<LaunchState> = {}): LaunchState {
  launchStore.reset({
    ...initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } }),
    phase: "loading", accountId: "account-a", draftId: DRAFT_ID,
  });
  const base = launchStore.get().draft;
  const row: LaunchDraftResponse = {
    draft_id: DRAFT_ID, version: 3, created_at_ms: 1, updated_at_ms: 1,
    logo_url: "https://blob.example/testport.webp", cover: null, published_launch_id: null, issues: [], rules: RULES,
    publishing: true, coin_published: true,
    draft: { ...base, venue: "cetus", pool_fee: 10_000, name: "Testport", symbol: "TESTPORT", virtual_quote: 900, graduation_target: 2_500, first_buy: 25 },
  };
  adoptLaunchDraft(row, "read");
  const adopted = { ...launchStore.get(), ...change };
  launchStore.reset(adopted);
  return adopted;
}

/** The page frame, with the way out wired as the live page wires it. */
async function mountFrame(t: import("node:test").TestContext, state: LaunchState, api?: (signal?: AbortSignal) => LaunchApiOptions) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  await act(async () => launchStore.reset(state));
  sonner.dismiss();
  const noFetch = () => { throw new Error("No fetch expected"); };
  function Page() {
    const live = useLaunchState();
    const resetFresh = useFreshLaunchReset(api ?? (noFetch as never));
    return <LaunchPageFrame resetFresh={resetFresh} state={live}>{(reset) => <div className="card">{reset}</div>}</LaunchPageFrame>;
  }
  await act(async () => root.render(<ToastProvider><Page /></ToastProvider>));
  t.after(async () => { await act(async () => root.unmount()); container.remove(); sonner.dismiss(); });
  const labels = () => [...container.querySelectorAll("button")].map((button) => button.textContent ?? "");
  const wayOut = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Start another coin") ?? null;
  return {
    labels, wayOut,
    press: async () => act(async () => { wayOut()!.dispatchEvent(testEvent("click", { detail: 1 })); }),
  };
}

/** The live toast, rendered as the shell renders it. */
async function shownToast(t: import("node:test").TestContext) {
  const entry = sonner.getToasts().at(-1) as ToastEntry | undefined;
  if (!entry?.jsx) return null;
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { if (host.isConnected) { await act(async () => root.unmount()); host.remove(); } });
  await act(async () => root.render(<>{entry.jsx as React.ReactNode}</>));
  const button = (label: string) => [...host.querySelectorAll("button")].find((candidate) => candidate.textContent === label);
  return { text: host.textContent ?? "", press: async (label: string) => act(async () => { button(label)!.click(); }) };
}

test("a launch waiting on its pool cannot proceed; one that only needs another press can", () => {
  const waiting = stuckOnItsPool();
  assert.equal(launchWaitingOnPool(waiting), true, "its venue carries an issue a launching draft may not change");
  assert.equal(launchCannotProceed(waiting), true, "so the page owes its creator a way out, with nothing having failed");
  assert.equal(waiting.publishError, null, "nothing failed: this is why an error-only offer never reached it");

  // And the page says which coin is waiting, and on what. "Launching has
  // started" named neither, so a creator with one stuck launch learnt nothing
  // from it.
  const note = publishingNote(waiting) ?? "";
  assert.match(note, /\$TESTPORT/, "the coin that is holding the page is named");
  assert.match(note, /waits on its pool/, "and what it is waiting on");
  assert.match(note, /Only your first buy can still change/, "and the one field that is still open");
  assert.doesNotMatch(note, /is published/, "never a claim the page cannot prove: a saved publish transaction is not a coin on chain");

  // The same launch on a venue that still offers its pool is not stuck: Launch
  // resumes it from the step the chain is already on.
  const resumable = { ...waiting, draft: { ...waiting.draft, venue: "bluefin" as const } };
  assert.equal(launchWaitingOnPool(resumable), false);
  assert.equal(launchCannotProceed(resumable), false);
});

test("a launch that merely failed still offers the way out, with or without a publication", () => {
  const waiting = stuckOnItsPool();
  assert.equal(launchCannotProceed({ ...waiting, publishError: "Sui rejected it" }), true);

  // A wallet refusal on the first step records no publication at all. That
  // case is the one the page always offered the way out on, and it keeps it.
  const neverStarted = {
    ...initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } }),
    phase: "ready" as const, accountId: "account-a", draftId: DRAFT_ID,
    publishing: false, sheetOpen: true, publishError: "You rejected the request in your wallet.",
  };
  assert.equal(launchCannotProceed(neverStarted), true, "as before: a failure needs no publication to offer a way out");
});

test("a launch that exists is finished, never stuck", () => {
  const waiting = stuckOnItsPool();
  assert.equal(launchCannotProceed({ ...waiting, publishedLaunchId: "0x1" }), false, "its pool is settled: the launch is trading");
  assert.equal(launchCannotProceed({ ...waiting, publishError: "Sui rejected it", publishedLaunchId: "0x1" }), false,
    "a stale error on a launch that landed is not a reason to start over");

  const sheet = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} onReset={() => undefined} state={{ ...waiting, sheetOpen: true, publishedLaunchId: "0x1" }} />);
  assert.doesNotMatch(sheet, /Start another coin|Reset draft/, "the finished sheet offers the coin, not a second draft");
});

test("the sheet of a launch that has started offers the same way out, never a reset of its coin", () => {
  // The first step failed with a publication already recorded. A failure at a
  // later step is not offered a way out at all (`canResetToFreshLaunchDraft`
  // withholds it once `register_currency` or `create_launch` is in flight,
  // because the coin landed), so this is the sheet state that renders it.
  const failed = {
    ...stuckOnItsPool(), selfAddress: `0x${"1".repeat(64)}`, sheetOpen: true,
    publishStep: "publish_coin" as const, publishError: "Launching could not finish. Code: launch_failed.",
  };
  const sheet = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} onReset={() => undefined} state={failed} />);
  assert.match(sheet, /Start another coin/, "the words the page uses everywhere for this");
  assert.doesNotMatch(sheet, /Reset draft|Reset starts a new draft|Reset clears unsaved edits/,
    "a launch that has started is not reset: its draft stays, so nothing may promise otherwise");
  // The ticker is whole inside the shared class, dollar sign included, so it
  // can never wrap away from its name.
  assert.match(sheet, /<span class="ticker">\$TESTPORT<\/span> stays here\./, "and it says which coin stays");

  // A draft that never started publishing still resets, in its old words.
  const neverStarted = {
    ...stuckOnItsPool(), selfAddress: `0x${"1".repeat(64)}`, publishing: false, sheetOpen: true,
    publishStep: "publish_coin" as const, publishError: "You rejected the request in your wallet.",
  };
  const plain = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} onReset={() => undefined} state={neverStarted} />);
  assert.match(plain, /Reset draft/);
  assert.match(plain, /Reset starts a new draft\.|Reset clears unsaved edits\./);
});

test("a coin already on chain is no reason to withhold the way out", () => {
  const stuck = stuckOnItsPool();
  assert.equal(stuck.stored?.coin_published, true, "the live server marks the coin recorded, and the page reads it");

  // Opening a blank coin asks the server for nothing, so the coin on chain
  // cannot stand in its way.
  assert.equal(canStartAnotherLaunchDraft(stuck), true, "a second coin is still available to this creator");

  // Retiring the old draft is a different question, and the answer is no: the
  // server refuses that draft with `draft_published` once its coin exists.
  assert.equal(canResetToFreshLaunchDraft(stuck), false, "so the page never asks");

  // Conflating the two is the bug: the page withheld the local action because
  // the server would have refused a request it no longer makes.
  assert.notEqual(canStartAnotherLaunchDraft(stuck), canResetToFreshLaunchDraft(stuck),
    "these are two questions, and this launch answers them differently");
});

test("the notice says what is stuck and offers the way out together; a healthy draft gets neither", () => {
  const stuck = stuckOnItsPool();
  const waiting = renderToStaticMarkup(<LaunchProgressNotice onStartAnother={() => undefined} state={stuck} />);
  assert.match(waiting, /waits on its pool/, "the note names what the launch is waiting for");
  assert.match(waiting, /Start another coin/, "and the way out is in the same block, under the same condition");

  // A draft nobody has launched yet is not stuck, so it is told nothing and
  // offered nothing here: the header's own reset is its only way back.
  const fresh = { ...stuck, publishing: false, publishError: null, stored: null };
  assert.equal(renderToStaticMarkup(<LaunchProgressNotice onStartAnother={() => undefined} state={fresh} />), "",
    "a draft that has not started says nothing about pools and offers no second coin");
});

test("the stuck launch's page names the coin, offers a way out, and threatens nothing", async (t) => {
  const stuck = stuckOnItsPool();
  const page = await mountFrame(t, stuck);
  assert.ok(page.wayOut(), "the way out is on the page, not only inside a sheet the creator never opened");
  assert.equal(page.wayOut()!.matches(":disabled"), false, "and it is pressable, not locked with the form");
  assert.deepEqual(page.labels().filter((label) => /reset|discard|delete/i.test(label)), [],
    "nothing offers to reset, discard or delete a coin that is already launching");

  // The sentence beside the action promises the coin stays, and says which coin.
  const words = renderToStaticMarkup(<LaunchWayOut onStartAnother={() => undefined} state={stuck} />);
  assert.match(words, /\$TESTPORT/, "the coin that is waiting is named");
  assert.match(words, /stays here/, "the promise the page then keeps");
  assert.doesNotMatch(words, /discard|delete|lose|cancel/i, "the published coin is never presented as something to throw away");
});

test("taking the way out opens a blank coin, keeps the stuck one, and asks the server to drop nothing", async (t) => {
  const calls: string[] = [];
  const api = () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(init?.body ?? "")}`);
      return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
    },
  });
  const before = stuckOnItsPool();
  const page = await mountFrame(t, before, api as never);
  const previousUrl = dom.window.location.href;
  const previousHistory = dom.window.history.state;
  t.after(() => dom.window.history.replaceState(previousHistory, "", previousUrl));

  await page.press();
  await waitFor(() => launchStore.get().draftId !== before.draftId, "a blank coin opens at once");
  const blank = launchStore.get();
  assert.equal(blank.draft.name, "", "a fresh coin to fill in");
  assert.equal(blank.publishing, false, "and it is not locked by the launch that started");

  // Nothing is asked of the server. The stuck draft is the only page that can
  // finish its launch, so abandoning it must never be attempted: on dev that
  // request is refused outright, and the creator was told the reset had failed.
  assert.deepEqual(calls, [], "no abandon, and so no failure to report over a press that worked");

  const toast = await shownToast(t);
  assert.match(toast!.text, /\$TESTPORT stays open/, "the creator is told where their coin went");
  assert.doesNotMatch(toast!.text, /couldn’t|Retry/, "and never that the way out failed, nor offered a retry that cannot help");

  // The way back: the stuck launch returns intact, on Review, where Launch resumes it.
  await toast!.press("Finish launch");
  const back = launchStore.get();
  assert.equal(back.draftId, before.draftId, "the same draft, not a copy");
  assert.equal(back.draft.name, "Testport");
  assert.equal(back.publishing, true, "still launching: the coin on chain is untouched");
  assert.equal(back.step, "review");
  assert.equal(new URL(dom.window.location.href).searchParams.has("new_draft"), false, "a reload opens the stuck launch, not the blank one");
});
