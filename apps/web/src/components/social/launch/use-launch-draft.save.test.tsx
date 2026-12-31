import { getQueryClient } from "#web/lib/query/client.ts";
import { walletCoinBalanceQuery } from "../coins/use-wallet-coin-balance";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test, { mock, type TestContext } from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";

import { fastTimeouts } from "../../../../test/fixtures/social/fast-timeouts.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { LaunchPriceChanged } from "./launch-pay-refusal.ts";
import { launchCosts, payRouteBase } from "./launch-payment.ts";
import { initialLaunchState, launchStore, startLaunchAgain, type LaunchState } from "./launch-store.ts";
import { DRAFT_REQUEST_TIMEOUT_MS, adoptLaunchDraft, showCompletedLaunch, useLaunchImages, useLaunchLoad, useLaunchPublish, useLaunchSave, type SaveLaunch } from "./use-launch-draft.ts";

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
  return { ...base, selfAddress: "0x" + "1".repeat(64), phase: "ready", accountId: "a1", draftId: DRAFT_ID, version: 3, publishing: true, dirty: true,
    draft: { ...base.draft, name: "Pip", symbol: "PIP", first_buy: 1 }, ...change };
}

const funded = (change: Partial<LaunchState> = {}) => {
  const base = launching(change);
  const key = walletCoinBalanceQuery(base.selfAddress!, CREATE_SUI_QUOTE_TYPE, async () => null).queryKey;
  getQueryClient().setQueryData(key, { atoms: 200_000_000_000n, asOfMs: 1, revision: 0 });
  return { ...base, networkFees: "wallet" as const, logoUrl: "https://example.com/pip.png",
    draft: { ...base.draft, graduation_target: 759, virtual_quote: 268 } };
};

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
async function saver(t: TestContext, answer: Readonly<{ status: number; body: unknown }> | (() => Promise<Response>), read: "ok" | "failure" | Promise<Response> = "ok"): Promise<SaveLaunch> {
  const api = () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = { "content-type": "application/json" };
      if (init?.method !== "GET") return typeof answer === "function" ? answer() : Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status, headers }));
      if (typeof read !== "string") return read;
      return Promise.resolve(read === "ok"
        ? new Response(JSON.stringify(stored()), { status: 200, headers })
        : new Response(null, { status: 503, headers }));
    },
  });
  let save: SaveLaunch | null = null;
  function Probe() {
    const state = launchStore.get();
    save = useLaunchSave(api, { ...state, dirty: false });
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

  // The creator keeps the unsaved amount available to copy, but cannot sign it.
  await assert.rejects(save(), /Copy your unsaved edits/);
  assert.equal(launchStore.get().version, 3);
  assert.equal(launchStore.get().draft.first_buy, 1);
  assert.equal(launchStore.get().saveConflict, true);
});

test("Undo waiting behind a reset save cannot write into a replacement account", async (t) => {
  launchStore.reset(launching({ publishing: false }));
  const reset = Promise.withResolvers<Response>();
  const calls: number[] = [];
  const save = await saver(t, () => {
    calls.push(launchStore.get().version);
    return reset.promise;
  });
  const saved = save();
  await waitFor(() => calls.length, "the reset request left the page");
  const { accountId } = launchStore.get();
  const undo = assert.rejects(save(() => launchStore.get().accountId === accountId), /draft changed/);
  launchStore.reset(launching({ accountId: "replacement", publishing: false }));
  reset.resolve(new Response(JSON.stringify(stored()), { status: 200, headers: { "content-type": "application/json" } }));
  await Promise.all([saved, undo]);
  assert.equal(launchStore.get().dirty, true, "the replacement account's edits were not sent");
  assert.equal(calls.length, 1, "only the already-started reset request was sent");
});

for (const publishing of [false, true]) {
  test(`Retry confirms a committed save without writing again (${publishing ? "first buy" : "coin draft"})`, async (t) => {
    const initial = launching({ publishing });
    launchStore.reset(initial);
    let writes = 0;
    const recovered = { ...stored(), draft: initial.draft, publishing, version: initial.version + 1 };
    const answer = Promise.resolve(Response.json(recovered));
    const save = await saver(t, async () => {
      writes++;
      throw new Error("lost acknowledgement");
    }, answer);
    await assert.rejects(save(), /couldn’t save/);
    await save();
    assert.equal(writes, 1, "the current version confirmed content, not permission for another PUT");
    assert.equal(launchStore.get().version, recovered.version);
    assert.deepEqual(launchStore.get().draft, initial.draft);
    assert.equal(launchStore.get().dirty, false);
    assert.equal(launchStore.get().saveConflict, false);
  });

  test(`An ordinary save can recover after a lost PUT and offline read (${publishing ? "first buy" : "coin draft"})`, async (t) => {
    const initial = launching({ publishing });
    launchStore.reset(initial);
    let writes = 0;
    let reads = 0;
    const recoveredRead = Response.json({ ...stored(), publishing, draft: initial.draft, version: 3 });
    const api = () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "GET") {
          if (++reads === 1) return new Response(null, { status: 503 });
          return recoveredRead;
        }
        const { version, draft } = JSON.parse(String(init?.body));
        if (++writes === 1) throw new Error("offline");
        return Response.json({ ...stored(), publishing, draft, version: version + 1 });
      },
    });
    let flush!: SaveLaunch;
    function Probe() {
      flush = useLaunchSave(api, { ...launchStore.get(), dirty: false });
      return <output />;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    t.after(() => act(async () => root.unmount()));
    await act(async () => root.render(<Probe />));
    await assert.rejects(flush(), /couldn’t save/);
    await assert.rejects(flush(), /couldn’t be confirmed/);
    assert.equal(launchStore.get().staleDraft, false);
    if (!publishing) launchStore.set({ staleDraft: true });
    launchStore.edit((draft) => publishing ? { ...draft, first_buy: 42 } : { ...draft, name: "Online again" });
    await flush();
    assert.equal(reads, 2);
    assert.equal(publishing ? launchStore.get().draft.first_buy : launchStore.get().draft.name, publishing ? 42 : "Online again");
    assert.equal(launchStore.get().staleDraft, !publishing, "ordinary save doesn't clear a prior publish hold");
    assert.equal(launchStore.get().version, 4);
    assert.equal(launchStore.get().dirty, false);
  });
}

test("A guarded action confirms a matching committed result after an ordinary save loses its acknowledgement", async (t) => {
  const initial = launching({ publishing: false });
  launchStore.reset(initial);
  let writes = 0;
  const saved = { ...stored(), draft: initial.draft, publishing: false, version: 4 };
  const save = await saver(t, async () => {
    writes++;
    throw new Error("lost acknowledgement");
  }, Promise.resolve(Response.json(saved)));
  await assert.rejects(save(), /couldn’t save/);
  await save(() => true);
  assert.equal(writes, 1, "matching text confirms an outcome but does not permit a new guarded PUT");
  assert.equal(launchStore.get().version, 4);
  assert.equal(launchStore.get().dirty, false);
  assert.equal(launchStore.get().saveConflict, false);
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
  const save = await saver(t, { status: 409, body: { error: { code: "draft_published" } } }, "failure");

  // The page is left showing the refused first buy, so the draft is marked
  // unreadable: `runLaunch` stops on it rather than signing this amount, and
  // only a fresh read of the stored draft clears it.
  await assert.rejects(save(), /already on chain/);
  assert.equal(launchStore.get().staleDraft, true);
  assert.equal(launchStore.get().draft.first_buy, 1);
  assert.equal(launchStore.get().dirty, true, "the refused first buy was never saved");

  // Reading the stored draft is what clears it.
  adoptLaunchDraft(stored(), "read");
  assert.equal(launchStore.get().staleDraft, false);
  assert.equal(launchStore.get().draft.first_buy, 100);
});

test("a published save refusal holds Reset draft while the stored draft is still loading", async (t) => {
  launchStore.reset(launching({ publishing: false }));
  const response = Promise.withResolvers<Response>();
  const save = await saver(t, { status: 409, body: { error: { code: "draft_published" } } }, response.promise);
  const refused = assert.rejects(save(), /already on chain/);
  try {
    await waitFor(() => launchStore.get().staleDraft, "the save refusal's reset hold", 2_000);
    assert.equal(startLaunchAgain(), null);
    assert.equal(launchStore.get().draft.first_buy, 1);
  } finally {
    response.resolve(new Response(JSON.stringify(stored()), { headers: { "content-type": "application/json" } }));
    await refused;
  }
  assert.equal(launchStore.get().publishing, true);
  assert.equal(startLaunchAgain(), null);
});

test("a failed publish holds Reset draft until the saved draft can be reconciled", async (t) => {
  const initial = funded({ publishing: false });
  launchStore.reset({ ...initial, stored: { ...stored(), draft: initial.draft, version: initial.version, publishing: false } });
  let canRead = false;
  let removal: Promise<void> | undefined;
  const coverReply = Promise.withResolvers<Response>();
  const api = () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE") return coverReply.promise;
      assert.equal(init?.method, "GET");
      return Promise.resolve(new Response(canRead ? JSON.stringify({ ...stored(), publishing: false }) : "", {
        status: canRead ? 200 : 503,
        headers: { "content-type": "application/json" },
      }));
    },
  });
  function Probe() {
    // The test DOM cannot open a wallet. The launch fails, but its real
    // reconciliation still needs the saved draft before the reset is safe.
    const save = () => Promise.resolve();
    const launch = useLaunchPublish(api, save, { current: null });
    const { removeCover } = useLaunchImages(api, save);
    return <>
      <ButtonBase onClick={launch}>Launch</ButtonBase>
      <ButtonBase onClick={() => { removal = removeCover(); }}>Remove cover</ButtonBase>
    </>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<Probe />));

  async function attempt() {
    await act(async () => host.querySelector("button")?.click());
    await waitFor(() => launchStore.get().publishError, "publish failure");
    await act(async () => launchStore.set({ sheetOpen: false }));
  }
  // The review still shows the banner that is going: nothing launches before the server has answered.
  await act(async () => host.querySelectorAll("button")[1]?.click());
  assert.ok(removal);
  await act(async () => host.querySelector("button")?.click());
  assert.equal(launchStore.get().sheetOpen, false);
  await act(async () => {
    coverReply.resolve(new Response(JSON.stringify({ ...stored(), logo_url: initial.logoUrl, version: 4, draft: initial.draft, publishing: false }), {
      status: 200, headers: { "content-type": "application/json" },
    }));
    await removal;
  });
  assert.equal(launchStore.get().version, 4);

  await attempt();
  assert.equal(launchStore.get().staleDraft, true);
  assert.equal(startLaunchAgain(), null);
  assert.equal(launchStore.get().draft.first_buy, 1);

  canRead = true;
  await act(async () => host.querySelector("button")?.click());
  assert.equal(launchStore.get().staleDraft, true, "a stale draft cannot submit");
  adoptLaunchDraft({ ...stored(), publishing: false }, "read");
  assert.equal(launchStore.get().staleDraft, false);
  assert.equal(launchStore.get().draft.first_buy, 100);
  assert.ok(startLaunchAgain(), "the server confirmed this draft is still editable");
});

test("a price that changed is reviewed on the card at its new figure before the launch resumes", async (t) => {
  const worker = "0x" + "9".repeat(64);
  const priced = { ...RULES, creation_fee: "2000000000" };
  const context = { rules: RULES, launch_fee: "0", post_quantum: { worker, fee_mist: "3000000000" }, publish: { available: true, reasons: [] } };
  let save = () => Promise.resolve();
  const { draft } = funded({});
  let answer: Partial<LaunchDraftResponse> = {};
  const api = () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: () => Promise.resolve(Response.json({ ...stored(), draft, publishing: false, logo_url: "https://example.com/pip.png", rules: priced, launch_fee: "2000000000", ...answer })),
  });
  const locks = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: {} });
  let launch = () => {};
  function Probe() {
    launch = useLaunchPublish(api, () => save(), { current: null });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    if (locks) Object.defineProperty(navigator, "locks", locks);
    else Reflect.deleteProperty(navigator, "locks");
  });
  await act(async () => root.render(<Probe />));
  const press = async (nextSave: () => Promise<void>, reviewed: Partial<LaunchState> = {}) => {
    save = nextSave;
    launchStore.reset(funded({ publishing: false, dirty: false, context, ...reviewed }));
    await act(async () => launch());
    await waitFor(() => launchStore.get().publishError, "refusal");
    const { publishError, reviewAgain } = launchStore.get();
    assert.equal(/The launch cost changed|The saved draft changed/.test(publishError!), reviewAgain);
    return launchStore.get();
  };

  // The save that comes first answers the new launch price.
  const launched = await press(async () => launchStore.set({ rules: priced }));
  assert.equal(launched.reviewAgain, true);
  assert.equal(launchCosts(launched)?.fee, 2_000_000_000n);
  assert.equal(launchCosts(initialLaunchState(launched.context))?.fee, 2_000_000_000n, "the next blank coin starts at the new price too");
  // Another failure, and only the draft read back after it carries the new price.
  assert.equal((await press(() => Promise.reject(new Error("offline")))).reviewAgain, true);
  // Nor may Resume pay for the post-quantum coin another tab has begun in this draft meanwhile.
  answer = { publishing: true, rules: RULES, launch_fee: "0", payment_state: "waiting", post_quantum: context.post_quantum };
  assert.equal((await press(() => Promise.reject(new Error("offline")))).reviewAgain, true);
  // Nor its larger first buy, even at a lower launch price, while the same amounts are simply tried again.
  answer = { rules: RULES, launch_fee: "0", draft: { ...draft, first_buy: draft.first_buy + 99 } };
  assert.equal((await press(() => Promise.reject(new Error("offline")), { rules: priced })).reviewAgain, true);
  answer = { rules: RULES, launch_fee: "0" };
  assert.equal((await press(() => Promise.reject(new Error("offline")))).reviewAgain, false);
  // Nor a team wallet another tab changed, though it costs the same.
  answer = { rules: RULES, launch_fee: "0", draft: { ...draft, recipients: [{ label: "Team", address: `0x${"4".repeat(64)}`, bps: 100 }] } };
  const edited = await press(() => Promise.reject(new Error("offline")));
  assert.equal(edited.reviewAgain, true);
  assert.match(edited.publishError!, /saved draft changed/);
  // Nor when that tab has begun to publish it.
  answer = { ...answer, publishing: true };
  assert.equal((await press(() => Promise.reject(new Error("offline")))).reviewAgain, true);
  answer = {};
  // A post-quantum coin does not pay the launch price, so a new one never stops it.
  assert.equal((await press(async () => launchStore.set({ rules: priced, stored: { ...stored(), publishing: false, launch_fee: "2000000000" } }), { selectPostQuantum: true })).reviewAgain, false);
  // The post-quantum price is not on the draft, so the refusal's own terms replace the page's.
  const quantum = await press(() => Promise.reject(new LaunchPriceChanged({ worker, fee_mist: "1000000000" })));
  assert.equal(launchCosts({ ...quantum, selectPostQuantum: true })?.fee, 1_000_000_000n);
});

test("Confirm keeps the swap it was pressed on, even when the wallet check fails before anything is signed", async (t) => {
  const locks = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: {} });
  const api = () => ({ getAccessToken: () => Promise.resolve("token"), fetch: () => Promise.reject(new Error("offline")) });
  let launch = () => {};
  function Probe() {
    launch = useLaunchPublish(api, () => Promise.resolve(), { current: null });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    if (locks) Object.defineProperty(navigator, "locks", locks);
    else Reflect.deleteProperty(navigator, "locks");
  });
  await act(async () => root.render(<Probe />));
  const state = { ...funded({ publishing: false, dirty: false }), walletSigner: "privy" as const, reviewing: true };
  const address = state.selfAddress!;
  getQueryClient().setQueryData(walletCoinBalanceQuery(address, CREATE_SUI_QUOTE_TYPE, async () => null).queryKey, { atoms: 5n, asOfMs: 1, revision: 0 }, { updatedAt: 1 });
  t.mock.method(globalThis, "fetch", async () => Response.json({ address, coin_type: SUI_COIN_TYPE, atoms: "200000000000", as_of_ms: 2 }));
  const costs = launchCosts(state);
  const pay = { coinType: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 };
  const plan = { fee: "none" as const, firstBuy: "routed" as const, spentSui: 0n, routes: [{
    leg: "first_buy" as const, field: "first_buy_quote_id" as const, pay, amountIn: 4_000_000n, lands: { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9 },
    need: 1_000_000_000n, minOut: 1_000_000_000n, quoteId: "q1.quote_aaaaaaaaaaaaaa", expiresAtMs: 1,
  }] };
  launchStore.reset({ ...state, payRoute: { base: payRouteBase(state, costs, 5n, null)!, key: "k", status: "ready", plan } });
  await act(async () => launch());
  assert.equal(launchStore.get().confirmed?.route, plan);
  await waitFor(() => launchStore.get().publishError, "the launch stops");
  assert.equal(launchStore.get().pressedRoute?.plan, plan, "a resume is held to this swap, not to a newer quote");
});

test("an older draft response cannot reopen publishing, but a newer server row can", () => {
  const editable = { ...stored(), publishing: false };
  launchStore.reset(launching({ version: editable.version, dirty: false }));
  assert.equal(adoptLaunchDraft(editable, "save"), false, "publishing can start at the same version");
  assert.equal(launchStore.get().publishing, true);
  assert.equal(startLaunchAgain(), null);

  const reopened = { ...editable, version: editable.version + 1 };
  assert.equal(adoptLaunchDraft(reopened, "read"), true, "the service reopened the draft in a newer version");
  assert.equal(launchStore.get().publishing, false);
  assert.equal(adoptLaunchDraft(stored(), "save"), false, "an older save cannot resurrect that publication");
  assert.equal(launchStore.get().publishing, false);

  const launchId = `0x${"a".repeat(64)}`;
  launchStore.set({ publishing: true, publishedLaunchId: launchId });
  assert.equal(adoptLaunchDraft({ ...reopened, publishing: true }, "save"), false);
  assert.equal(launchStore.get().publishedLaunchId, launchId, "a late reply cannot unpublish a finished launch");
});

for (const { outcome, answers, uploads, conflict } of [
  { outcome: "is sent again by itself", answers: ["busy", "stored"], uploads: 2, conflict: false },
  { outcome: "leaves the launch page open for another try", answers: ["busy", "busy", "busy"], uploads: 3, conflict: false },
  { outcome: "after an unclear answer still holds the page", answers: ["service_unavailable"], uploads: 1, conflict: true },
] as const) {
  test(`A picture Blast had no place for ${outcome}`, async (t) => {
    launchStore.reset(launching({ publishing: false, dirty: false }));
    let calls = 0;
    const api = () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async () => {
        const answer = answers[calls++]!;
        return answer === "stored" ? Response.json({ ...stored(), draft: launchStore.get().draft, publishing: false, logo_url: "https://example.com/pip.png" })
          : Response.json({ error: { code: answer } }, { status: 503, headers: { "retry-after": "1" } });
      },
    });
    let upload!: Promise<void>;
    function Probe() {
      const images = useLaunchImages(api, async () => {});
      return <ButtonBase onClick={() => { upload = images.upload("logo", new File(["image"], "pip.png", { type: "image/png" })); }}>Upload</ButtonBase>;
    }
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = () => "blob:logo";
    URL.revokeObjectURL = () => undefined;
    const host = document.createElement("div");
    const view = createRoot(host);
    t.after(async () => {
      mock.restoreAll();
      Object.assign(URL, { createObjectURL, revokeObjectURL });
      await act(async () => view.unmount());
    });
    await act(async () => view.render(<Probe />));
    fastTimeouts(undefined, DRAFT_REQUEST_TIMEOUT_MS);
    await act(async () => { host.querySelector("button")?.click(); await upload; });
    assert.equal(calls, uploads);
    assert.equal(launchStore.get().saveConflict, conflict);
  });
}

for (const change of ["replacement draft", "same-draft conflict"] as const) {
  test(`An upload waiting for a save doesn't attach after a ${change}`, async (t) => {
    const first = launching({ publishing: false });
    launchStore.reset(first);
    const saving = Promise.withResolvers<void>();
    let upload!: Promise<void>;
    let calls = 0;
    const api = () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async () => { calls++; return Response.json(stored()); },
    });
    function Probe() {
      const images = useLaunchImages(api, () => saving.promise);
      return <ButtonBase onClick={() => { upload = images.upload("logo", new File(["image"], "pip.png", { type: "image/png" })); }}>Upload</ButtonBase>;
    }
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => "blob:first-draft";
    URL.revokeObjectURL = () => undefined;
    t.after(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });
    const host = document.createElement("div");
    const view = createRoot(host);
    t.after(() => act(async () => view.unmount()));
    await act(async () => view.render(<Probe />));
    await act(async () => host.querySelector("button")?.click());
    assert.equal(launchStore.get().logoPreview, "blob:first-draft");
    if (change === "replacement draft") {
      launchStore.reset(launching({ draftId: "00000000-0000-4000-8000-000000000302", logoPreview: "blob:second-draft", publishing: false }));
    } else {
      adoptLaunchDraft({ ...stored(), publishing: false }, "conflict");
    }
    saving.resolve();
    await upload;
    assert.equal(calls, 0);
    assert.equal(launchStore.get().logoPreview, change === "replacement draft" ? "blob:second-draft" : null);
  });
}

test("Launch preserves unconfirmed local fields when its pre-publish save times out", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: {} });
  t.after(() => {
    if (descriptor) Object.defineProperty(navigator, "locks", descriptor);
    else Reflect.deleteProperty(navigator, "locks");
  });
  const initial = funded({ publishing: false });
  launchStore.reset(initial);
  const started = Promise.withResolvers<void>();
  const calls: string[] = [];
  const api = () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init?.method ?? "GET");
      if (init?.method === "GET") return Promise.resolve(Response.json({ ...stored(), publishing: false, version: initial.version }));
      started.resolve();
      return new Promise<Response>(() => {});
    },
  });
  function Probe() {
    const save = useLaunchSave(api, { ...launchStore.get(), dirty: false });
    const launch = useLaunchPublish(api, save, { current: null });
    return <ButtonBase onClick={launch}>Launch</ButtonBase>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<Probe />));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await act(async () => { host.querySelector("button")?.click(); await started.promise; });
  await act(async () => { t.mock.timers.tick(DRAFT_REQUEST_TIMEOUT_MS); });
  assert.match(launchStore.get().publishError ?? "", /couldn’t save/);
  assert.deepEqual(calls, ["PUT"]);
  assert.equal(launchStore.get().dirty, true);
  assert.equal(launchStore.get().draft, initial.draft);
});

for (const replacement of ["account", "same draft", "stored draft changed"] as const) {
  test(`a launch press does not reach the wallet after opening a replacement editor (${replacement}) during save`, async (t) => {
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", { configurable: true, value: {} });
    t.after(() => {
      if (descriptor) Object.defineProperty(navigator, "locks", descriptor);
      else Reflect.deleteProperty(navigator, "locks");
    });
    const firstSave = Promise.withResolvers<void>();
    const nextSave = Promise.withResolvers<void>();
    let saves = 0;
    let requests = 0;
    const api = () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: () => {
        requests++;
        return Promise.resolve(new Response(null, { status: 503 }));
      },
    });
    const save = () => ++saves === 1 ? firstSave.promise : nextSave.promise;
    function Probe() {
      const launch = useLaunchPublish(api, save, { current: null });
      return <ButtonBase onClick={launch}>Launch</ButtonBase>;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    t.after(async () => {
      launchStore.reset(funded());
      nextSave.resolve();
      await act(async () => root.unmount());
    });

    launchStore.reset(funded());
    await act(async () => root.render(<Probe />));
    const launch = () => host.querySelector("button")?.click();
    await act(async () => { launch(); });
    assert.equal(saves, 1, "the first attempt is waiting for its draft save");
    if (replacement === "stored draft changed") {
      adoptLaunchDraft({ ...stored(), logo_url: "https://example.com/pip.png", draft: { ...funded().draft, name: "Other tab" }, publishing: false }, "conflict");
    } else {
      launchStore.reset(funded(replacement === "account" ? { accountId: "a2", draftId: "00000000-0000-4000-8000-000000000302", dirty: false } : { dirty: false }));
    }
    firstSave.resolve();
    if (replacement === "stored draft changed") {
      await waitFor(() => launchStore.get().publishError, "the current sheet explains that the draft changed");
      assert.match(launchStore.get().publishError ?? "", /Review it before launching/);
    }

    // An explicit new press can start again after the superseded attempt
    // settles. Hold its save as well so it cannot make its own wallet request.
    await waitFor(() => {
      launch();
      return saves === 2;
    }, "the replacement draft can be launched explicitly");
    assert.equal(requests, 0, "the first press made neither a wallet request nor a draft refetch for the replacement account");
  });
}

test("a confirmed coin with an empty wallet can finish saving without another launch", async (t) => {
  const confirmedLaunchId = "0x" + "b".repeat(64);
  const initial = funded({ receipt: { launchId: confirmedLaunchId }, dirty: false });
  launchStore.reset(initial);
  const key = walletCoinBalanceQuery(initial.selfAddress!, CREATE_SUI_QUOTE_TYPE, async () => null).queryKey;
  getQueryClient().setQueryData(key, { atoms: 0n, asOfMs: 2, revision: 0 });
  const calls: unknown[] = [];
  const api = () => ({
    getAccessToken: async () => "token",
    fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([init?.method, JSON.parse(String(init?.body))]);
      return Response.json({ ...stored(), published_launch_id: confirmedLaunchId });
    },
  });
  function Probe() {
    const launch = useLaunchPublish(api, async () => assert.fail("must not edit a paid draft"), { current: null });
    return <ButtonBase onClick={launch}>Finish saving</ButtonBase>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<Probe />));
  await act(async () => host.querySelector("button")?.click());
  await waitFor(() => launchStore.get().publishedLaunchId || launchStore.get().publishError, "record confirmed coin");
  assert.deepEqual(calls, [["POST", { launch_id: confirmedLaunchId }]]);
  assert.equal(launchStore.get().publishedLaunchId, confirmedLaunchId);
  const previous = window.location.href;
  const historyState = window.history.state;
  t.after(() => window.history.replaceState(historyState, "", previous));
  const finished = launchStore.get();
  showCompletedLaunch(finished);
  const fresh = launchStore.get();
  assert.equal(fresh.completedLaunch?.publishedLaunchId, confirmedLaunchId);
  assert.equal(fresh.completedLaunch?.draft.symbol, initial.draft.symbol);
  assert.equal(fresh.sheetOpen, true);
  assert.notEqual(fresh.draftId, initial.draftId);
  assert.equal(fresh.draft.symbol, "");
  assert.equal(fresh.logoUrl, null);
  assert.equal(fresh.stored, null);
  assert.equal(fresh.receipt, undefined);
  assert.equal(fresh.publishing, false);
  assert.equal(fresh.selfAddress, initial.selfAddress);
  assert.equal(fresh.publishedLaunchId, null);
  assert.equal(new URL(window.location.href).searchParams.get("new_draft"), fresh.draftId);
  showCompletedLaunch(finished);
  assert.equal(launchStore.get().draftId, fresh.draftId);
  assert.equal(calls.length, 1);
});

for (const { newest, version, opens, again } of [
  { newest: DRAFT_ID, version: 9, opens: "and opens it", again: [] },
  { newest: DRAFT_ID, version: 10, opens: "and reads it again when another tab saved meanwhile", again: [DRAFT_ID] },
  { newest: "00000000-0000-4000-8000-000000000302", version: 1, opens: "and still opens a newer one", again: ["00000000-0000-4000-8000-000000000302"] },
]) {
  test(`Launch reads the draft last open here beside the list, ${opens}`, async (t) => {
    window.localStorage.clear();
    const context = { rules: RULES, publish: { available: true, reasons: [] } };
    const draft = { ...stored(), publishing: false };
    launchStore.reset({ ...initialLaunchState(context), accountId: "a1" });
    adoptLaunchDraft(draft, "read");
    const list = Promise.withResolvers<Response>();
    const reads: string[] = [];
    const api = () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (url: RequestInfo | URL) => {
        const id = new URL(String(url), "https://blast.test").pathname.split("/").at(-1)!;
        reads.push(id);
        return id === "launches" ? list.promise : Response.json({ ...draft, draft_id: id });
      },
    });
    function Loader() {
      useLaunchLoad({ context, signedIn: true, sessionPending: false, ready: true, accountId: "a1", api });
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    t.after(async () => { await act(async () => root.unmount()); window.localStorage.clear(); });
    await act(async () => root.render(<Loader />));
    await waitFor(() => reads.length === 2, "both reads leave together");
    assert.equal(launchStore.get().phase, "loading", "the list still says which draft opens");
    await act(async () => list.resolve(Response.json({ drafts: [{ draft_id: newest, version, updated_at_ms: 1, name: "", symbol: "", logo_url: null }] })));
    await waitFor(() => launchStore.get().phase === "ready", "the draft opens");
    assert.equal(launchStore.get().draftId, newest);
    assert.deepEqual(reads, ["launches", DRAFT_ID, ...again]);
  });
}
