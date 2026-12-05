import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { initialLaunchState, launchStore, type LaunchState } from "./launch-store.ts";
import { adoptLaunchDraft, useLaunchSave } from "./use-launch-draft.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

const RULES: LaunchRules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50,
  protocol_meme_bps: 250, protocol_quote_bps: 150, creation_fee: "0",
  protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};
const DRAFT_ID = "00000000-0000-4000-8000-000000000301";

function launching(change: Partial<LaunchState> = {}): LaunchState {
  const base = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  return { ...base, phase: "ready", accountId: "a1", draftId: DRAFT_ID, version: 3, publishing: true, dirty: true,
    draft: { ...base.draft, name: "Pip", symbol: "PIP", first_buy: 1 }, ...change };
}

/** The draft the server holds: the first buy this page tried to move. */
const stored = (): LaunchDraftResponse => ({
  draft_id: DRAFT_ID, version: 9, updated_at_ms: 1_000, created_at_ms: 1_000,
  draft: { ...launching().draft, first_buy: 100 }, rules: RULES, issues: [],
  logo_url: null, cover: null, publishing: true, published_launch_id: null,
});

/**
 * Renders the save hook over the current store and answers its `save`. The
 * refusal answers the save itself; a read after it answers the stored draft,
 * the way the server does.
 */
async function saver(t: TestContext, answer: Readonly<{ status: number; body: unknown }>, readFails = false): Promise<() => Promise<void>> {
  const api = () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: ((_input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(init?.method === "GET"
      ? new Response(readFails ? "" : JSON.stringify(stored()), { status: readFails ? 503 : 200, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } }))) as typeof fetch,
  });
  let save: (() => Promise<void>) | null = null;
  function Probe() {
    const state = launchStore.get();
    save = useLaunchSave(api, { draft: state.draft, dirty: false, phase: state.phase });
    return <output />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  await act(async () => root.render(<Probe />));
  return save!;
}

test("a conflicting save stops the launch waiting on it instead of launching the server's amounts", async (t) => {
  launchStore.reset(launching());
  const save = await saver(t, { status: 409, body: { error: { code: "draft_conflict", draft: stored() } } });

  // The shown draft becomes the stored one, so the creator sees what is saved;
  // the save rejects, which is what keeps `runLaunch` from signing it.
  await assert.rejects(save(), /changed in another tab/);
  assert.equal(launchStore.get().version, 9);
  assert.equal(launchStore.get().draft.first_buy, 100);
});

test("a save the stored draft refuses outright is not retried, and the stored amount comes back", async (t) => {
  launchStore.reset(launching());
  const save = await saver(t, { status: 409, body: { error: { code: "draft_published" } } });

  // `draft_published` is the server's last word on this draft: left dirty, the
  // page would re-send it after every pause and never let a launch resume. The
  // stored amount comes back, so Review never shows one nobody holds.
  await assert.rejects(save(), /already on chain/);
  assert.equal(launchStore.get().dirty, false);
  assert.equal(launchStore.get().draft.first_buy, 100);
  assert.equal(launchStore.get().staleDraft, false);
});

test("a refused draft whose stored version cannot be read holds the launch instead of showing amounts nobody saved", async (t) => {
  launchStore.reset(launching());
  const save = await saver(t, { status: 409, body: { error: { code: "draft_published" } } }, true);

  // The page is left showing the refused first buy, so the draft is marked
  // unreadable: `runLaunch` stops on it rather than signing this amount, and
  // only a fresh read of the stored draft clears it.
  await assert.rejects(save(), /already on chain/);
  assert.equal(launchStore.get().staleDraft, true);
  assert.equal(launchStore.get().draft.first_buy, 1);
  assert.equal(launchStore.get().dirty, false);

  // Reading the stored draft is what clears it.
  adoptLaunchDraft(stored(), false);
  assert.equal(launchStore.get().staleDraft, false);
  assert.equal(launchStore.get().draft.first_buy, 100);
});
