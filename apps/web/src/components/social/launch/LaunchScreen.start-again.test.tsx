import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { launchDefaultAmounts, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";
import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { LaunchApiOptions } from "./launch-client";
import type { SaveLaunch } from "./use-launch-draft";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { toast: sonner } = await import("sonner");
type ToastEntry = import("sonner").ToastT;
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { LaunchAccountFallback, LaunchPageFrame, LaunchSaveReopen } = await import("./LaunchScreen");
const { DRAFT_REQUEST_TIMEOUT_MS, adoptLaunchDraft, useFreshLaunchReset, useLaunchImages, useLaunchLoad, useLaunchSave } = await import("./use-launch-draft");
const { fillLaunchAmounts, initialLaunchState, launchStore, restoreLaunchDraft, startLaunchAgain, typeLaunchField, useLaunchState } = await import("./launch-store");
type LaunchState = import("./launch-store").LaunchState;

/**
 * The launch page's "Reset draft" clears fields and images, and Undo puts
 * the whole draft back.
 *
 * Two of the page's own habits must not look like the creator's work. It
 * fills the raise amounts from the raise coin's price a second after it
 * opens, and it counts a field as touched when the creator leaves it, which
 * tabbing through the Curve step does.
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
    amountsFor: null,
    touched: new Set(["name", "symbol"]),
    reviewed: true,
    draft: { ...base.draft, name: "Pip", symbol: "PIP", tagline: "The friendliest coin on Sui", virtual_quote: 1_694, graduation_target: 4_800, first_buy: 25 },
    ...change,
  };
}

/** The launch page's own frame, under the shell's real toasts. */
async function mountPage(t: import("node:test").TestContext, state: LaunchState, options: { save?: SaveLaunch; api?: (signal?: AbortSignal) => LaunchApiOptions; autoSave?: boolean; abandons?: boolean } = {}) {
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  // A page from an earlier case may still be subscribed, so the seed is an act too.
  await act(async () => launchStore.reset(state));
  sonner.dismiss();
  const mockApi = () => { throw new Error("No fetch expected"); };
  let flush!: SaveLaunch;
  let images!: ReturnType<typeof useLaunchImages>;
  function Page() {
    const state = useLaunchState();
    // Let each test initiate the first write explicitly, without a wall-clock delay.
    flush = useLaunchSave(options.api ?? mockApi, { ...state, dirty: options.autoSave === true && state.dirty });
    images = useLaunchImages(options.api ?? mockApi, flush);
    // The live page's fresh reset also abandons the old draft on the server.
    const resetFresh = useFreshLaunchReset(options.api ?? mockApi);
    return <LaunchPageFrame save={options.api ? flush : options.save} state={state} {...(options.abandons ? { resetFresh } : {})}><div className="card" /></LaunchPageFrame>;
  }
  await act(async () => root.render(<ToastProvider><Page /></ToastProvider>));
  const unmount = async () => { await act(async () => root.unmount()); container.remove(); };
  let live = true;
  t.after(async () => { if (live) await unmount(); sonner.dismiss(); });
  // Two labels, one control. A draft that never launched is reset by it, and
  // says so; a launch that has started is not — its draft stays, because it is
  // the only page that can finish that launch — so there the control reads
  // "Start another coin" (`LaunchScreen.stuck-launch.test.tsx` pins the
  // wording). This finds the control either way, so these cases keep asking
  // whether a way out is offered, not which words it uses.
  const RESET_LABELS = ["Reset draft", "Start another coin"];
  const action = () => [...container.querySelectorAll("button")].find((button) => RESET_LABELS.includes(button.textContent ?? "")) ?? null;
  /** The toast the page handed the shell, and its undo as the trader presses it. */
  const offer = async () => {
    // sonner's list also carries dismissals; a live toast is the one with markup.
    const entry = sonner.getToasts().at(-1) as ToastEntry | undefined;
    if (!entry?.jsx) return null;
    const shown = dom.document.createElement("div");
    dom.document.body.append(shown);
    const toastRoot = createRoot(shown);
    const removeToast = async () => { await act(async () => toastRoot.unmount()); shown.remove(); };
    t.after(async () => { if (shown.isConnected) await removeToast(); });
    await act(async () => toastRoot.render(<>{entry.jsx as React.ReactNode}</>));
    const undo = [...shown.querySelectorAll("button")].find((button) => button.textContent === "Undo");
    return {
      id: entry.id, duration: entry.duration,
      press: async () => { await act(async () => undo!.click()); await removeToast(); },
    };
  };
  return { action, offer, flush, ...images, press: async () => act(async () => { action()!.dispatchEvent(testEvent("click", { detail: 1 })); }), unmount: async () => { live = false; await unmount(); } };
}

/** The message the page shows when the undo could not reach the coin it was offered on. */
function liveToast(id: string): ToastEntry | null {
  const entry = sonner.getToasts().find((toast) => toast.id === id);
  return entry && "jsx" in entry ? entry : null;
}

const refusal = () => liveToast("launch-undo-error");

test("Reset draft clears the fields and images, and Undo puts them all back", async (t) => {
  const logoUrl = "https://blob.example/pip.webp";
  const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
  const page = await mountPage(t, typed({ logoUrl, cover }));
  assert.ok(page.action(), "a creator with a coin of their own is offered a new one");

  await page.press();
  const after = launchStore.get();
  assert.deepEqual([after.draft.name, after.draft.symbol, after.draft.tagline, after.draft.first_buy], ["", "", "", 0]);
  assert.deepEqual([after.draft.virtual_quote, after.draft.graduation_target], [0, 0], "the raise amounts wait for the coin's price again");
  assert.equal(after.amountsFor, after.draft.quote_type, "and they are asked for");
  assert.equal(after.logoUrl, null);
  assert.equal(after.cover, null);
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
  assert.equal(back.logoUrl, logoUrl);
  assert.deepEqual(back.cover, cover);
  assert.deepEqual([back.draft.name, back.draft.symbol, back.draft.first_buy], ["Pip", "PIP", 25], "the undo brings the coin back whole");
  assert.deepEqual([back.draft.virtual_quote, back.draft.graduation_target], [1_694, 4_800], "with its own raise amounts");
  assert.equal(back.amountsFor, null, "which are no longer waiting on a price");
  assert.equal(back.step, "details", "on the step the creator had reached");
  assert.deepEqual([[...back.touched], back.reviewed], [["name", "symbol"], true], "with what they had filled in still counted as typed");
  assert.equal(refusal(), null, "and no apology, because the press did what it said");
});

test("Undo writes immediately and waits for acknowledgement, even when leaving the page", async (t) => {
  const saved = Promise.withResolvers<void>();
  const writes: string[] = [];
  const page = await mountPage(t, typed(), { save: async (stillCurrent) => {
    assert.equal(stillCurrent?.(), true);
    writes.push(launchStore.get().draft.name);
    await saved.promise;
  } });
  await page.press();
  await (await page.offer())!.press();
  assert.deepEqual(writes, ["Pip"]);
  const pending = liveToast("launch-undo-save");
  assert.ok(pending);
  assert.equal((pending.jsx as React.ReactElement<{ title: string }>).props.title, "Saving restored draft");
  const leaving = () => window.dispatchEvent(new window.Event("beforeunload", { cancelable: true }));
  assert.equal(leaving(), false, "closing the tab could still cancel the in-flight write");
  await page.unmount();
  await act(async () => saved.resolve());
  const confirmed = liveToast("launch-undo-save");
  assert.equal((confirmed?.jsx as React.ReactElement<{ title: string }>).props.title, "Restored draft saved");
  assert.equal(leaving(), true);
});

test("A failed Undo write never says the restored draft was saved", async (t) => {
  const page = await mountPage(t, typed(), { save: async () => { throw new Error("offline"); } });
  await page.press();
  await (await page.offer())!.press();
  const failed = refusal();
  assert.equal(failed?.duration, Infinity);
  const note = (failed?.jsx as React.ReactElement<{ title: string; options: { sub: string } }>).props;
  assert.equal(note.title, "Restored draft couldn’t be confirmed");
  assert.match(note.options.sub, /request_failed/);
  assert.equal(launchStore.get().draft.name, "Pip");
  await page.press();
  assert.ok(refusal(), "another reset keeps the failed save visible");
  await page.unmount();
  assert.ok(refusal(), "leaving the editor doesn't dismiss a durable-save failure");
});

test("A second Reset draft supersedes a queued Undo instead of acknowledging the blank draft as the restoration", async (t) => {
  const reset = Promise.withResolvers<Response>();
  const writes: string[] = [];
  const initial = typed();
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      writes.push(JSON.parse(String(init?.body)).draft.name);
      return reset.promise;
    },
  }) });
  await page.press();
  const beforeUndo = launchStore.get();
  let firstSave!: Promise<void>;
  await act(async () => { firstSave = page.flush(); });
  await waitFor(() => writes.length, "the first reset has reached the service");
  await (await page.offer())!.press();
  assert.ok(liveToast("launch-undo-save"));
  await page.press();
  assert.equal(launchStore.get().draft.name, "");
  const body: LaunchDraftResponse = {
    draft: beforeUndo.draft, rules: RULES, draft_id: initial.draftId!, version: 3,
    created_at_ms: 0, updated_at_ms: 0, issues: [], logo_url: null, cover: null, publishing: false, published_launch_id: null,
  };
  await act(async () => {
    reset.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
    await firstSave;
  });
  assert.deepEqual(writes, [""]);
  assert.equal(liveToast("launch-undo-save"), null, "the superseded Undo never claims the second reset saved a restoration");
});

test("A save result from the previous page cannot replace the new page's Undo feedback", async (t) => {
  const first = Promise.withResolvers<void>();
  const previous = await mountPage(t, typed(), { save: () => first.promise });
  await previous.press();
  await (await previous.offer())!.press();
  await previous.unmount();

  const second = Promise.withResolvers<void>();
  const next = await mountPage(t, typed({ draftId: "00000000-0000-4000-8000-000000000199" }), { save: () => second.promise });
  await next.press();
  await (await next.offer())!.press();
  await act(async () => first.reject(new Error("offline")));
  const pending = liveToast("launch-undo-save");
  assert.equal((pending?.jsx as React.ReactElement<{ title: string }>).props.title, "Saving restored draft");
  await act(async () => second.resolve());
  const confirmed = liveToast("launch-undo-save");
  assert.equal((confirmed?.jsx as React.ReactElement<{ title: string }>).props.title, "Restored draft saved");
});

function draftResponse(initial: LaunchState, draft: LaunchState["draft"], version: number) {
  return Response.json({
    draft, rules: RULES, draft_id: initial.draftId!, version,
    creation_stamp: initial.stored?.creation_stamp,
    created_at_ms: 0, updated_at_ms: 0, issues: [], logo_url: null, cover: null, publishing: false, published_launch_id: null,
  } satisfies LaunchDraftResponse);
}

for (const outcome of ["committed", "committed before late Undo", "not committed", "another tab reset", "lost Undo reply"] as const) {
  test(`Queued Undo reconciles a reset with a lost reply when the write ${outcome}`, async (t) => {
    const logoUrl = "https://blob.example/pip.webp";
    const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
    const seed = typed({ logoUrl, cover });
    const creationStamp = "1796544000.123456";
    const initial = { ...seed, stored: { ...await draftResponse(seed, seed.draft, seed.version).json(), creation_stamp: creationStamp } };
    const reset = Promise.withResolvers<Response>();
    const calls: string[] = [];
    let receipt: string | null = null;
    let storedReceipt: string | null = null;
    let storedVersion = initial.version;
    let blank = initial.draft;
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (url, init) => {
        assert.equal(new URL(String(url), "https://blast.test").searchParams.get("draft_generation"), "1");
        if (init?.method === "GET") {
          calls.push("GET");
          return draftResponse(initial, blank, storedVersion);
        }
        const { version, draft, reset_receipt, after_reset, show_images, creation_stamp } = JSON.parse(String(init?.body));
        assert.equal(creation_stamp, creationStamp, "Reset, Undo and a recovered retry all target the original draft");
        calls.push(`PUT ${version} ${draft.name}`);
        if (calls.length === 1) {
          assert.match(reset_receipt, /^[0-9a-f-]{36}$/);
          assert.deepEqual(show_images, { logo: false, cover: false });
          receipt = reset_receipt;
          blank = draft;
          return reset.promise;
        }
        assert.equal(after_reset, receipt);
        assert.deepEqual(show_images, { logo: true, cover: true });
        if (outcome === "lost Undo reply" && calls.length === 2) throw new Error("lost Undo reply");
        if (version !== storedVersion && !(version + 1 === storedVersion && after_reset === storedReceipt)) {
          const conflict = await draftResponse(initial, blank, storedVersion).json();
          return Response.json({ error: { code: "draft_conflict", draft: conflict } }, { status: 409 });
        }
        const restored = await draftResponse(initial, draft, ++storedVersion).json();
        return Response.json({ ...restored, logo_url: logoUrl, cover });
      },
    }) });
    await page.press();
    let refused!: Promise<void>;
    await act(async () => { refused = assert.rejects(page.flush(), /couldn’t save/); });
    await waitFor(() => calls.length, "the reset PUT is on the wire");
    const undo = (await page.offer())!.press;
    if (outcome !== "committed before late Undo") await undo();
    if (outcome !== "not committed") {
      storedVersion++;
      storedReceipt = outcome === "another tab reset" ? crypto.randomUUID() : receipt;
    }
    await act(async () => { reset.reject(new Error("lost reply")); await refused; });
    if (outcome === "committed before late Undo") await undo();
    const expected = outcome !== "another tab reset";
    await waitFor(() => expected ? liveToast("launch-undo-save") : refusal(), "Undo settles");
    const recovery = outcome === "lost Undo reply" ? ["GET", "PUT 2 Pip"] : [];
    assert.deepEqual(calls, ["PUT 2 ", "PUT 2 Pip", ...recovery]);
    assert.equal(launchStore.get().draft.name, "Pip");
    assert.equal(launchStore.get().logoUrl, logoUrl);
    assert.deepEqual(launchStore.get().cover, cover);
    assert.equal(launchStore.get().saveConflict, !expected);
    assert.equal(launchStore.get().dirty, !expected);
  });
}

for (const outcome of ["not saved", "saved", "foreign reset"] as const) {
  test(`The next save recovers an interrupted Undo after a lost reset reply (${outcome})`, async (t) => {
    const initial = typed();
    const reset = Promise.withResolvers<Response>();
    let body = initial.draft;
    let storedVersion = initial.version;
    let receipt: string | null = null;
    let gets = 0;
    const writes: { version: number; after_reset?: string }[] = [];
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        if (init?.method === "GET") {
          if (++gets === 1) throw new Error("offline");
          return draftResponse(initial, body, storedVersion);
        }
        const { version, draft, reset_receipt, after_reset } = JSON.parse(String(init?.body));
        writes.push({ version, after_reset });
        if (writes.length === 1) {
          body = draft;
          receipt = reset_receipt;
          storedVersion++;
          return reset.promise;
        }
        assert.equal(version, initial.version);
        assert.equal(after_reset, receipt);
        if (writes.length === 2) {
          if (outcome === "saved") { body = draft; storedVersion++; }
          throw new Error("lost Undo reply");
        }
        if (outcome === "foreign reset") {
          const draft = await draftResponse(initial, body, storedVersion).json();
          return Response.json({ error: { code: "draft_conflict", draft } }, { status: 409 });
        }
        body = draft;
        return draftResponse(initial, body, ++storedVersion);
      },
    }) });
    await page.press();
    let refused!: Promise<void>;
    await act(async () => { refused = assert.rejects(page.flush(), /couldn’t save/); });
    await waitFor(() => writes.length, "reset was sent");
    await (await page.offer())!.press();
    await act(async () => { reset.reject(new Error("lost reset reply")); await refused; });
    await waitFor(refusal, "Undo cannot confirm while offline");
    await act(async () => {
      if (outcome === "foreign reset") await assert.rejects(page.flush(), /Copy your unsaved edits/);
      else await page.flush();
    });
    assert.equal(gets, 2);
    assert.equal(writes.length, outcome === "saved" ? 2 : 3);
    assert.equal(launchStore.get().draft.name, initial.draft.name);
    assert.equal(launchStore.get().saveConflict, outcome === "foreign reset");
    assert.equal(launchStore.get().dirty, outcome === "foreign reset");
    assert.equal(launchStore.get().version, outcome === "foreign reset" ? initial.version : initial.version + 2);
  });
}

test("A lost first reset can restore the existing draft without authorizing another create", async (t) => {
  const initial = typed({ version: 0 });
  const reset = Promise.withResolvers<Response>();
  const writes: { version: number; reset_receipt?: string; after_reset?: string }[] = [];
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      assert.equal(init?.method, "PUT");
      writes.push(JSON.parse(String(init?.body)) as (typeof writes)[number]);
      return writes.length === 1 ? reset.promise : Promise.resolve(draftResponse(initial, initial.draft, 2));
    },
  }) });
  await page.press();
  let refused!: Promise<void>;
  await act(async () => { refused = assert.rejects(page.flush(), /couldn’t save/); });
  await waitFor(() => writes.length, "the only create was sent");
  await (await page.offer())!.press();
  await act(async () => { reset.reject(new Error("lost reply")); await refused; });
  await waitFor(() => liveToast("launch-undo-save"), "Undo confirms the existing draft");
  assert.equal(writes.length, 2);
  assert.equal(writes[1]?.version, 0);
  assert.equal(writes[1]?.after_reset, writes[0]?.reset_receipt);
  assert.equal(launchStore.get().dirty, false);
});

for (const published of [false, true]) test(`Undo after a lost first reset cannot confirm a replacement with matching text (${published ? "published" : "not published"})`, async (t) => {
  const initial = typed({ version: 0 });
  const reset = Promise.withResolvers<Response>();
  const calls: string[] = [];
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      calls.push(init?.method ?? "GET");
      if (calls.length === 1) return reset.promise;
      if (init?.method === "PUT" && published) return Response.json({ error: { code: "draft_published" } }, { status: 409 });
      if (init?.method === "PUT") throw new Error("lost Undo reply");
      const replacement = await draftResponse(initial, initial.draft, 2).json();
      return Response.json({ ...replacement, creation_stamp: "1796544000.999999" });
    },
  }) });
  await page.press();
  let refused!: Promise<void>;
  await act(async () => { refused = assert.rejects(page.flush(), /couldn’t save/); });
  await waitFor(() => calls.length, "the first reset was sent");
  await (await page.offer())!.press();
  await act(async () => { reset.reject(new Error("lost first reset reply")); await refused; });
  await waitFor(refusal, "the matching replacement cannot acknowledge Undo");
  assert.deepEqual(calls, published ? ["PUT", "PUT"] : ["PUT", "PUT", "GET"]);
  assert.equal(launchStore.get().saveConflict, true);
  assert.equal(launchStore.get().stored, null);
  assert.equal(launchStore.get().draft, initial.draft);
});

for (const outcome of ["saved", "retry", "retry reply lost", "foreign", "offline"] as const) {
  test(`An Undo with no PUT reply clears the reopen barrier only after recovery (${outcome})`, async (t) => {
    const initial = typed();
    const first = Promise.withResolvers<Response>();
    const read = Promise.withResolvers<Response>();
    const calls: string[] = [];
    let gets = 0;
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        if (init?.method === "GET") {
          calls.push("GET");
          if (++gets === 1) return read.promise;
          return draftResponse(initial, initial.draft, 3);
        }
        const { version, draft } = JSON.parse(String(init?.body));
        calls.push(`PUT ${version} ${draft.name}`);
        if (calls.length === 1) return first.promise;
        if (outcome === "retry reply lost") throw new Error("lost retry reply");
        return draftResponse(initial, draft, version + 1);
      },
    }) });
    await page.press();
    const blank = launchStore.get().draft;
    await (await page.offer())!.press();
    await waitFor(() => calls.length, "the Undo PUT reached the service");
    await page.unmount();
    await act(async () => first.reject(new Error("lost first reply")));
    await waitFor(() => calls.length === 2, "Undo reads before releasing the barrier");
    const host = dom.document.createElement("div");
    const root = createRoot(host);
    t.after(() => act(async () => root.unmount()));
    await act(async () => root.render(<LaunchSaveReopen owner={initial.accountId} fallback={<output>Loading</output>}><output>Ready</output></LaunchSaveReopen>));
    assert.equal(host.textContent, "Loading");
    await act(async () => {
      if (outcome === "offline") read.resolve(new Response(null, { status: 503 }));
      else if (outcome === "foreign") read.resolve(draftResponse(initial, { ...blank, name: "Other tab" }, 3));
      else if (outcome === "saved") read.resolve(draftResponse(initial, initial.draft, 3));
      else read.resolve(draftResponse(initial, blank, 2));
    });
    await waitFor(() => host.textContent === "Ready", "reopen waits for the read and an eligible retry");
    const extra = outcome === "retry" ? ["PUT 2 Pip"] : outcome === "retry reply lost" ? ["PUT 2 Pip", "GET"] : [];
    assert.deepEqual(calls, ["PUT 2 Pip", "GET", ...extra]);
    if (outcome === "offline" || outcome === "foreign") assert.ok(refusal());
    else {
      assert.equal(launchStore.get().version, 3);
      assert.equal(launchStore.get().draft.name, "Pip");
      assert.equal(launchStore.get().dirty, false);
      const saved = liveToast("launch-undo-save")?.jsx as React.ReactElement<{ title: string }> | undefined;
      assert.equal(saved?.props.title, "Restored draft saved");
    }
  });
}

test("An advanced server version after a lost ordinary autosave holds but does not erase new typing", async (t) => {
  const initial = typed({ dirty: true });
  const calls: string[] = [];
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      calls.push(init?.method ?? "GET");
      if (init?.method === "GET") return draftResponse(initial, initial.draft, 3);
      throw new Error("lost reply");
    },
  }) });
  await act(async () => { await assert.rejects(page.flush(), /couldn’t save/); });
  await act(async () => typeLaunchField("description", (draft) => ({ ...draft, description: "New unsaved words" })));
  await act(async () => { await assert.rejects(page.flush(), /Copy your unsaved edits/); });
  await act(async () => { await assert.rejects(page.flush(), /Copy your unsaved edits/); });
  assert.deepEqual(calls, ["PUT", "GET"]);
  assert.equal(launchStore.get().version, 2, "the newer version does not authorize a retry");
  assert.equal(launchStore.get().draft.description, "New unsaved words");
  assert.equal(launchStore.get().dirty, true);
  assert.equal(launchStore.get().saveConflict, true);
  assert.ok(page.action(), "a save conflict still allows opening a separate blank draft");
  const alert = dom.document.querySelector('[data-launch-page] [role="alert"]');
  assert.match(alert?.textContent ?? "", /Your edits are still on this page/);
  assert.equal(alert?.querySelector("button")?.textContent, "Reload saved draft");
});

test("A media response during Undo cannot replace the payload or mark an older acknowledgement clean", async (t) => {
  const initial = typed();
  const reply = Promise.withResolvers<Response>();
  let write: LaunchState["draft"] | undefined;
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      write = JSON.parse(String(init?.body)).draft;
      return reply.promise;
    },
  }) });
  await page.press();
  await (await page.offer())!.press();
  await waitFor(() => write, "Undo PUT is on the wire");
  const advanced = await draftResponse(initial, { ...initial.draft, name: "Other tab" }, 5).json() as LaunchDraftResponse;
  await act(async () => adoptLaunchDraft(advanced, "save"));
  assert.equal(launchStore.get().draft.name, "Pip", "media data does not replace the in-flight local form");
  await act(async () => { reply.resolve(draftResponse(initial, write!, 3)); });
  await waitFor(refusal, "the stale acknowledgement is refused");
  assert.equal(launchStore.get().version, 5);
  assert.equal(launchStore.get().draft.name, "Pip");
  assert.equal(launchStore.get().dirty, true);
  assert.equal(launchStore.get().saveConflict, true);
  await act(async () => assert.equal(adoptLaunchDraft({ ...advanced, version: 6 }, "read"), false));
  assert.equal(launchStore.get().draft.name, "Pip", "late reads can't discard a held local draft");
});

for (const laterTyping of [false, true]) {
  test(`A newer media version confirms an older save without losing later typing (${laterTyping})`, async (t) => {
    const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
    const initial = typed({ dirty: true, cover });
    const reply = Promise.withResolvers<Response>();
    let write: LaunchState["draft"] | undefined;
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: (_url, init) => {
        write = JSON.parse(String(init?.body)).draft;
        return reply.promise;
      },
    }) });
    let saved!: Promise<void>;
    await act(async () => { saved = page.flush(); });
    await waitFor(() => write, "the save reaches the server");
    const newer = await draftResponse(initial, write!, 4).json() as LaunchDraftResponse;
    await act(async () => adoptLaunchDraft(newer, "save"));
    const older = await draftResponse(initial, write!, 3).json() as LaunchDraftResponse;
    if (laterTyping) await act(async () => typeLaunchField("description", (draft) => ({ ...draft, description: "New typing" })));
    await act(async () => { reply.resolve(Response.json({ ...older, cover })); await saved; });
    assert.equal(launchStore.get().version, 4);
    assert.equal(launchStore.get().cover, null, "the older acknowledgement cannot replace newer media");
    assert.equal(launchStore.get().dirty, laterTyping);
    assert.equal(launchStore.get().draft.description, laterTyping ? "New typing" : initial.draft.description);
    assert.equal(launchStore.get().saveConflict, false);
  });
}

test("An account-read failure offers a retry without mounting any previous draft", async (t) => {
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  let retries = 0;
  const { context } = typed();
  const fallback = <LaunchAccountFallback accountState={{ status: "error", message: "Account read failed. Code: not_found.", refresh: () => { retries++; } }} context={context} />;
  await act(async () => root.render(<LaunchSaveReopen fallback={fallback} owner={undefined}><output>Other account draft</output></LaunchSaveReopen>));
  assert.match(host.querySelector('[role="alert"]')?.textContent ?? "", /Your account couldn’t load/);
  assert.doesNotMatch(host.textContent ?? "", /Other account draft/);
  const retry = [...host.querySelectorAll("button")].find((button) => button.textContent === "Try again");
  assert.ok(retry);
  await act(async () => retry.click());
  assert.equal(retries, 1);
});

for (const detach of [false, true]) {
  test(`Fresh draft creation works without AbortSignal.any and still cancels when detached (${detach})`, async (t) => {
    const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, "any");
    Object.defineProperty(AbortSignal, "any", { configurable: true, value: undefined });
    t.after(() => {
      if (descriptor) Object.defineProperty(AbortSignal, "any", descriptor);
      else Reflect.deleteProperty(AbortSignal, "any");
    });
    const initial = typed({ version: 0, dirty: true });
    const started = Promise.withResolvers<AbortSignal>();
    const pending = Promise.withResolvers<Response>();
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        started.resolve(init!.signal!);
        return pending.promise;
      },
    }) });
    let outcome!: Promise<void>;
    await act(async () => { outcome = detach ? assert.rejects(page.flush(), /couldn’t save/) : page.flush(); });
    const signal = await started.promise;
    if (detach) {
      await page.unmount();
      await outcome;
      assert.equal(signal.aborted, true);
    } else {
      await act(async () => { pending.resolve(draftResponse(initial, initial.draft, 1)); await outcome; });
      assert.equal(launchStore.get().version, 1);
      assert.equal(signal.aborted, false);
    }
  });
}

test("An ordinary stalled save times out, and the next save reads the row before writing", async (t) => {
  const initial = typed({ dirty: true });
  const calls: string[] = [];
  let started!: () => void;
  const first = new Promise<void>((resolve) => { started = resolve; });
  let firstSignal: AbortSignal | null | undefined;
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      calls.push(init?.method ?? "GET");
      if (calls.length === 1) {
        firstSignal = init?.signal;
        started();
        return new Promise<Response>(() => {});
      }
      return Promise.resolve(init?.method === "GET" ? draftResponse(initial, initial.draft, 2) : draftResponse(initial, initial.draft, 3));
    },
  }) });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let refused!: Promise<void>;
  await act(async () => { refused = assert.rejects(page.flush(), /couldn’t save/); await first; });
  await act(async () => { t.mock.timers.tick(DRAFT_REQUEST_TIMEOUT_MS); await refused; });
  assert.equal(firstSignal?.aborted, true);
  await act(async () => { await page.flush(); });
  assert.deepEqual(calls, ["PUT", "GET", "PUT"]);
  assert.equal(launchStore.get().version, 3);
});

test("A cover removal in flight prevents resetting a draft with an unsettled cover", async (t) => {
  const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
  const initial = typed({ cover });
  const row = { ...await draftResponse(initial, initial.draft, 2).json() as LaunchDraftResponse, cover };
  const reply = Promise.withResolvers<Response>();
  const page = await mountPage(t, { ...initial, stored: row }, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      assert.equal(init?.method, "DELETE");
      return reply.promise;
    },
  }) });
  let removing!: Promise<void>;
  await act(async () => { removing = page.removeCover(); });
  assert.equal(page.action(), null);
  assert.equal(startLaunchAgain(), null);
  await act(async () => { reply.resolve(Response.json({ ...row, version: 3, cover: null })); await removing; });
  assert.equal(launchStore.get().cover, null);
  assert.ok(page.action());
});

test("Undo and the next cover removal use one version at a time", async (t) => {
    const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
    const initial = typed({ cover });
    const row = { ...await draftResponse(initial, initial.draft, 2).json() as LaunchDraftResponse, cover };
    const reply = Promise.withResolvers<Response>();
    const calls: string[] = [];
    const page = await mountPage(t, { ...initial, stored: row }, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (url, init) => {
        if (init?.method === "DELETE") {
          calls.push(`DELETE ${new URL(String(url), "https://blast.test").searchParams.get("version")}`);
          return draftResponse(initial, initial.draft, 4);
        }
        const { version, draft } = JSON.parse(String(init?.body));
        calls.push(`PUT ${version}`);
        assert.deepEqual(draft, initial.draft);
        return reply.promise;
      },
    }) });
    let removing!: Promise<void>;
    await page.press();
    const undo = (await page.offer())!.press;
    await undo();
    await waitFor(() => calls.length, "the first operation is on the wire");
    await act(async () => { removing = page.removeCover(); });
    assert.deepEqual(calls, ["PUT 2"], "only the first operation can reach the server");
    await act(async () => {
      reply.resolve(Response.json({ ...row, version: 3, cover }));
      await removing;
    });
    await waitFor(() => launchStore.get().version === 4, "both edits finished");
    assert.deepEqual(calls, ["PUT 2", "DELETE 3"]);
    assert.equal(launchStore.get().cover, null);
    assert.equal(launchStore.get().draft.name, "Pip");
    assert.equal(launchStore.get().saveConflict, false);
    assert.equal(launchStore.get().dirty, false);
});

test("Undo keeps both images visible while the preceding reset save is in flight", async (t) => {
  const logoUrl = "https://blob.example/pip.webp";
  const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
  const initial = typed({ logoUrl, cover });
  const original = { ...await draftResponse(initial, initial.draft, 2).json() as LaunchDraftResponse, logo_url: logoUrl, cover };
  const cleared = Promise.withResolvers<Response>();
  const restored = Promise.withResolvers<Response>();
  const calls: { version: number; draft: LaunchState["draft"]; show_images: { logo: boolean; cover: boolean } }[] = [];
  const page = await mountPage(t, { ...initial, stored: original }, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      const request = JSON.parse(String(init?.body)) as (typeof calls)[number];
      calls.push(request);
      return calls.length === 1 ? cleared.promise : restored.promise;
    },
  }) });
  await page.press();
  await act(async () => { void page.flush(); });
  assert.deepEqual(calls[0]?.show_images, { logo: false, cover: false });
  await (await page.offer())!.press();
  assert.equal(launchStore.get().logoUrl, logoUrl);
  assert.deepEqual(launchStore.get().cover, cover);
  await act(async () => {
    cleared.resolve(draftResponse(initial, calls[0]!.draft, 3));
    await waitFor(() => calls.length === 2, "Undo sent a save using the reset's version");
  });
  assert.equal(calls[1]?.version, 3);
  assert.deepEqual(calls[1]?.show_images, { logo: true, cover: true });
  assert.equal(launchStore.get().logoUrl, logoUrl);
  assert.deepEqual(launchStore.get().cover, cover);
  await act(async () => { restored.resolve(Response.json({ ...original, version: 4 })); });
  assert.equal(launchStore.get().pendingImages, null);
  assert.equal(launchStore.get().dirty, false);
  assert.ok(liveToast("launch-undo-save"));
});

test("Reset starts saving immediately and guards reload until the images and fields are confirmed", async (t) => {
  const initial = typed({ logoUrl: "https://blob.example/pip.webp" });
  const reply = Promise.withResolvers<Response>();
  const calls: { version: number; draft: LaunchState["draft"]; show_images: unknown }[] = [];
  const page = await mountPage(t, initial, {
    autoSave: true,
    api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: (_url, init) => {
        calls.push(JSON.parse(String(init?.body)) as (typeof calls)[number]);
        return reply.promise;
      },
    }),
  });
  // Keep the 800ms typing timer frozen: the explicit reset should send
  // independently of it, and reload would interrupt this request.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await page.press();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.show_images, { logo: false, cover: false });
  assert.equal(calls[0]?.draft.name, "");
  const wouldUnload = () => {
    const event = new window.Event("beforeunload", { cancelable: true });
    Object.defineProperty(event, "returnValue", { value: false, writable: true });
    const allowed = window.dispatchEvent(event);
    assert.equal(event.returnValue, !allowed, "the same warning also supplies the legacy Chromium signal");
    return allowed;
  };
  assert.equal(wouldUnload(), false);
  await page.unmount();
  assert.equal(wouldUnload(), false, "closing the new page could still interrupt the reset");
  await act(async () => { reply.resolve(draftResponse(initial, calls[0]!.draft, 3)); });
  assert.equal(wouldUnload(), true);
  assert.equal(launchStore.get().pendingReset, null);
});

for (const kind of ["logo", "cover"] as const) {
  test(`An in-flight ${kind} upload holds autosave until its version is adopted`, async (t) => {
    const initial = typed();
    const logoUrl = "https://blob.example/new-logo.webp";
    const cover = { url: "https://blob.example/new-cover.webp", width: 1_536, height: 512 };
    const answer = Promise.withResolvers<Response>();
    const calls: string[] = [];
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (url, init) => {
        const path = new URL(String(url), "https://blast.test");
        if (path.pathname.endsWith(`/${kind}`)) {
          assert.equal(path.searchParams.get("version"), "3");
          calls.push("upload");
          return answer.promise;
        }
        const { version, draft } = JSON.parse(String(init?.body));
        calls.push(`PUT ${version}`);
        return draftResponse(initial, draft, version + 1);
      },
    }) });
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => "blob:local-image";
    t.after(() => { URL.createObjectURL = createObjectURL; });
    let upload!: Promise<void>;
    await act(async () => { upload = page.upload(kind, new File(["image"], "coin.png", { type: "image/png" })); });
    await waitFor(() => calls.includes("upload"), "the upload started");
    let save!: Promise<void>;
    await act(async () => {
      typeLaunchField("name", (draft) => ({ ...draft, name: "Typing during upload" }));
      save = page.flush();
    });
    assert.deepEqual(calls, ["PUT 2", "upload"]);
    const stored = await draftResponse(initial, initial.draft, 4).json() as LaunchDraftResponse;
    await act(async () => {
      answer.resolve(Response.json({ ...stored, ...(kind === "logo" ? { logo_url: logoUrl } : { cover }) }));
      await Promise.all([upload, save]);
    });
    assert.deepEqual(calls, ["PUT 2", "upload", "PUT 4"]);
    assert.equal(launchStore.get().version, 5);
    assert.equal(launchStore.get().draft.name, "Typing during upload");
    assert.equal(launchStore.get().dirty, false);
    assert.equal(launchStore.get().saveConflict, false);
  });
}

test("Cover removal reconciles an unconfirmed text save before advancing the server version", async (t) => {
  const initial = typed({ dirty: true });
  const original = { ...initial.draft, name: "Original" };
  const calls: string[] = [];
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      const method = init?.method ?? "GET";
      calls.push(method);
      if (calls.length === 1) throw new Error("lost acknowledgement");
      if (method === "GET") return draftResponse(initial, original, 2);
      return draftResponse(initial, initial.draft, method === "PUT" ? 3 : 4);
    },
  }) });
  await act(async () => { await assert.rejects(page.flush(), /couldn’t save/); });
  await act(async () => { await page.removeCover(); });
  assert.deepEqual(calls, ["PUT", "GET", "PUT", "DELETE"]);
  assert.equal(launchStore.get().version, 4);
  assert.equal(launchStore.get().draft.name, initial.draft.name);
  assert.equal(launchStore.get().dirty, false);
  assert.equal(launchStore.get().saveConflict, false);
});

for (const [status, code] of [[422, "draft_limit"], [409, "draft_conflict"]] as const) {
  test(`A refused save prevents cover removal and explains how to recover (${code})`, async (t) => {
    const page = await mountPage(t, typed({ dirty: true }), { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        assert.equal(init?.method, "PUT");
        return Response.json({ error: { code } }, { status, headers: { "x-request-id": "cover-save-42" } });
      },
    }) });
    await act(async () => { await page.removeCover(); });
    const entry = sonner.getToasts().at(-1);
    const toast = entry && "jsx" in entry ? entry.jsx : null;
    const host = dom.document.createElement("div");
    const root = createRoot(host);
    t.after(() => act(async () => root.unmount()));
    await act(async () => root.render(<>{toast}</>));
    assert.match(host.textContent ?? "", /The banner couldn’t be removed/);
    assert.match(host.textContent ?? "", code === "draft_conflict"
      ? /Copy your unsaved edits before reloading it\./
      : /It will retry when you edit again\./);
    assert.doesNotMatch(host.textContent ?? "", /Code:|Reference:|cover-save-42|draft_limit|draft_conflict/);
  });
}

test("Confirmed media can update the preview but not the version of unconfirmed text", async (t) => {
  const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
  const initial = typed({ cover });
  const known = await draftResponse(initial, initial.draft, 2).json() as LaunchDraftResponse;
  const removed = Promise.withResolvers<Response>();
  const page = await mountPage(t, { ...initial, stored: { ...known, cover } }, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      assert.equal(init?.method, "DELETE");
      return removed.promise;
    },
  }) });
  let removing!: Promise<void>;
  await act(async () => { removing = page.removeCover(); });
  await act(async () => {
    typeLaunchField("name", (draft) => ({ ...draft, name: "Same text in this response" }));
    removed.resolve(draftResponse(initial, launchStore.get().draft, 4));
    await removing;
  });
  assert.equal(launchStore.get().cover, null);
  assert.equal(launchStore.get().version, 2);
  assert.equal(launchStore.get().draft.name, "Same text in this response");
  assert.equal(launchStore.get().dirty, true);
  assert.equal(launchStore.get().saveConflict, false);
});

test("A timed-out cover upload blocks the queued removal and retains the local draft", async (t) => {
  const initial = typed();
  const pendingUpload = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const calls: string[] = [];
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      const method = init?.method ?? "GET";
      calls.push(method);
      if (method === "POST") {
        started.resolve();
        return pendingUpload.promise;
      }
      return Promise.resolve(draftResponse(initial, initial.draft, 3));
    },
  }) });
  const createObjectURL = URL.createObjectURL;
  URL.createObjectURL = () => "blob:local-image";
  t.after(() => { URL.createObjectURL = createObjectURL; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let upload!: Promise<void>;
  await act(async () => {
    upload = page.upload("cover", new File(["image"], "coin.png", { type: "image/png" }));
    await started.promise;
  });
  let removal!: Promise<void>;
  await act(async () => { removal = page.removeCover(); });
  await act(async () => {
    t.mock.timers.tick(DRAFT_REQUEST_TIMEOUT_MS);
    await Promise.all([upload, removal]);
  });
  assert.deepEqual(calls, ["PUT", "POST"]);
  assert.equal(launchStore.get().saveConflict, true);
  assert.equal(launchStore.get().draft.name, initial.draft.name);
  await act(async () => {
    pendingUpload.resolve(draftResponse(initial, initial.draft, 4));
    await assert.rejects(page.flush(), /Copy your unsaved edits/);
  });
  assert.equal(launchStore.get().version, 3, "the late reply does not reopen the editor");
});

test("A cover version conflict keeps the local fields and pauses writes until reload", async (t) => {
  const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
  const initial = typed({ cover });
  const known = await draftResponse(initial, initial.draft, 2).json() as LaunchDraftResponse;
  const calls: string[] = [];
  const page = await mountPage(t, { ...initial, stored: { ...known, cover } }, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      calls.push(init?.method ?? "GET");
      return Response.json({ error: {
        code: "draft_conflict", draft: { ...known, version: 3, draft: { ...known.draft, name: "Other tab" } },
      } }, { status: 409, headers: { "x-request-id": "cover-conflict-42" } });
    },
  }) });
  await act(async () => { await page.removeCover(); });
  await act(async () => { await assert.rejects(page.flush(), /Copy your unsaved edits/); });
  assert.deepEqual(calls, ["DELETE"]);
  assert.deepEqual(launchStore.get().cover, cover);
  assert.equal(launchStore.get().draft.name, initial.draft.name);
  assert.equal(launchStore.get().version, 2);
  assert.equal(launchStore.get().saveConflict, true);
  assert.match(document.body.textContent ?? "", /Reload saved draft/);
});

for (const externalText of [false, true]) {
  test(`Cover removal only advances the local save version when stored text is unchanged (${externalText})`, async (t) => {
    const initial = typed();
    const known = await draftResponse(initial, initial.draft, 2).json() as LaunchDraftResponse;
    const deletion = Promise.withResolvers<Response>();
    const calls: string[] = [];
    const page = await mountPage(t, { ...initial, stored: known }, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        if (init?.method === "DELETE") {
          calls.push("DELETE");
          return deletion.promise;
        }
        const outgoing = JSON.parse(String(init?.body));
        calls.push(`PUT ${outgoing.version}`);
        return draftResponse(initial, outgoing.draft, 5);
      },
    }) });
    let removing!: Promise<void>;
    await act(async () => { removing = page.removeCover(); });
    await act(async () => launchStore.edit((draft) => ({ ...draft, name: "Local edit" })));
    const saved = externalText ? { ...initial.draft, name: "Other tab" } : initial.draft;
    await act(async () => { deletion.resolve(draftResponse(initial, saved, 4)); await removing; });
    assert.equal(launchStore.get().version, externalText ? 2 : 4);
    if (!externalText) await act(async () => { await page.flush(); });
    assert.deepEqual(calls, externalText ? ["DELETE"] : ["DELETE", "PUT 4"]);
    assert.equal(launchStore.get().draft.name, "Local edit");
    assert.equal(launchStore.get().saveConflict, externalText);
  });
}

test("A same-version publish freeze never replaces local text while recovering Undo", async (t) => {
  const initial = typed();
  const body = await draftResponse(initial, { ...initial.draft, name: "Frozen elsewhere" }, 2).json() as LaunchDraftResponse;
  const calls: string[] = [];
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      calls.push(init?.method ?? "GET");
      if (init?.method === "GET") return Response.json({ ...body, publishing: true });
      throw new Error("lost Undo reply");
    },
  }) });
  await page.press();
  await (await page.offer())!.press();
  await waitFor(refusal, "the ambiguous Undo cannot write to a frozen draft");
  assert.deepEqual(calls, ["PUT", "GET"]);
  assert.equal(launchStore.get().draft.name, "Pip");
  assert.equal(launchStore.get().saveConflict, true);
});

for (const lostReply of [false, true]) {
  test(`A publishing draft with matching text cannot replace the restored cover (${lostReply})`, async (t) => {
    const cover = { url: "https://blob.example/original-cover.webp", width: 1_536, height: 512 };
    const initial = typed({ cover });
    const body = await draftResponse(initial, initial.draft, 2).json() as LaunchDraftResponse;
    const calls: string[] = [];
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        calls.push(init?.method ?? "GET");
        if (init?.method === "GET") return Response.json({
          ...body, publishing: true, cover: { ...cover, url: "https://blob.example/other-cover.webp" },
        });
        if (lostReply) throw new Error("lost Undo reply");
        return Response.json({ error: { code: "draft_published" } }, { status: 409 });
      },
    }) });
    await page.press();
    await (await page.offer())!.press();
    await waitFor(refusal, "the publishing draft cannot accept Undo");
    assert.deepEqual(calls, ["PUT", "GET"]);
    assert.deepEqual(launchStore.get().cover, cover);
    assert.deepEqual(launchStore.get().pendingImages?.cover, cover);
    assert.equal(launchStore.get().saveConflict, true);
  });
}

for (const lostReply of [false, true]) {
  test(`A published save refusal keeps mismatching Undo text available to copy (${lostReply})`, async (t) => {
    const initial = typed();
    const server = await draftResponse(initial, { ...initial.draft, description: "Published from another tab" }, 2).json() as LaunchDraftResponse;
    const calls: string[] = [];
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        calls.push(init?.method ?? "GET");
        if (init?.method === "GET") return Response.json({ ...server, publishing: !lostReply || calls.length > 2 });
        if (lostReply && calls.length === 1) throw new Error("lost Undo reply");
        return Response.json({ error: { code: "draft_published" } }, { status: 409 });
      },
    }) });
    await page.press();
    await (await page.offer())!.press();
    await waitFor(refusal, "the publishing draft cannot accept Undo");
    assert.deepEqual(calls, lostReply ? ["PUT", "GET", "PUT", "GET"] : ["PUT", "GET"]);
    assert.equal(launchStore.get().draft, initial.draft);
    assert.equal(launchStore.get().saveConflict, true);
  });
}

test("A reset conflict cannot overwrite a creator's queued restoration", async (t) => {
  const initial = typed();
  const reply = Promise.withResolvers<Response>();
  let writes = 0;
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: () => { writes++; return reply.promise; },
  }) });
  await page.press();
  let refused!: Promise<void>;
  await act(async () => { refused = assert.rejects(page.flush(), /Copy your unsaved edits/); });
  await waitFor(() => writes, "the reset reaches the server");
  await (await page.offer())!.press();
  const other = await draftResponse(initial, { ...initial.draft, name: "Other tab" }, 3).json();
  await act(async () => { reply.resolve(Response.json({ error: { code: "draft_conflict", draft: other } }, { status: 409 })); await refused; });
  await waitFor(refusal, "the restored local draft could not save");
  assert.equal(writes, 1);
  assert.equal(launchStore.get().draft.name, "Pip");
  assert.equal(launchStore.get().dirty, true);
  assert.equal(launchStore.get().saveConflict, true);
});

test("A publishing auto-save refusal cannot install a replacement with matching text", async (t) => {
  const initial = typed({ dirty: true });
  const creation_stamp = "1796544000.123456";
  const body = await draftResponse(initial, initial.draft, initial.version).json();
  const stored = { ...body, creation_stamp };
  const calls: string[] = [];
  const page = await mountPage(t, { ...initial, stored }, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      calls.push(init?.method ?? "GET");
      if (init?.method === "GET") return Response.json({ ...body, publishing: true, creation_stamp: "1796544000.999999" });
      assert.equal(JSON.parse(String(init?.body)).creation_stamp, creation_stamp, "ordinary autosave also pins the draft");
      return Response.json({ error: { code: "draft_published" } }, { status: 409 });
    },
  }) });
  await act(async () => { await assert.rejects(page.flush(), /Copy your unsaved edits/); });
  assert.deepEqual(calls, ["PUT", "GET"]);
  assert.equal(launchStore.get().saveConflict, true);
  assert.equal(launchStore.get().stored, stored);
  assert.equal(launchStore.get().publishing, false);
});

test("Undo can recover the old fields for copying after the reset save conflicts", async (t) => {
  const initial = typed();
  let writes = 0;
  const other = await draftResponse(initial, { ...initial.draft, name: "Other tab" }, 3).json();
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async () => {
      writes++;
      return Response.json({ error: { code: "draft_conflict", draft: other } }, { status: 409 });
    },
  }) });
  await page.press();
  const offer = await page.offer();
  await act(async () => { await assert.rejects(page.flush(), /Copy your unsaved edits/); });
  await offer!.press();
  await waitFor(refusal, "locally restored fields cannot be saved");
  assert.equal(writes, 1);
  assert.equal(launchStore.get().draft.name, "Pip");
  assert.equal(launchStore.get().saveConflict, true);
});

test("A version installed after reconciliation cannot become the Undo PUT base", async (t) => {
  const initial = typed({ dirty: true });
  const first = Promise.withResolvers<Response>();
  const calls: string[] = [];
  const alternate = await draftResponse(initial, { ...initial.draft, name: "Elsewhere" }, 4).json() as LaunchDraftResponse;
  let reading = false;
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      calls.push(init?.method ?? "GET");
      if (init?.method === "GET") {
        reading = true;
        return draftResponse(initial, initial.draft, 2);
      }
      return first.promise;
    },
  }) });
  const unsubscribe = launchStore.subscribe(() => {
    if (!reading) return;
    reading = false;
    queueMicrotask(() => adoptLaunchDraft(alternate, "save"));
  });
  t.after(unsubscribe);
  let refused!: Promise<void>;
  await act(async () => { refused = assert.rejects(page.flush(), /couldn’t save/); });
  await waitFor(() => calls.length, "the ordinary autosave started before reset");
  await page.press();
  await (await page.offer())!.press();
  await act(async () => { first.reject(new Error("lost reply")); await refused; });
  await waitFor(refusal, "the write cannot proceed against the new version");
  assert.deepEqual(calls, ["PUT", "GET"]);
  assert.equal(launchStore.get().version, 4);
  assert.equal(launchStore.get().draft.name, "Pip");
  assert.equal(launchStore.get().saveConflict, true);
});

for (const versionOf of ["foreign", "matching sent fields"] as const) {
  test(`Undo recovery cannot replace or rebase a newer creator edit (${versionOf})`, async (t) => {
    const initial = typed();
    const read = Promise.withResolvers<Response>();
    const calls: string[] = [];
    const stored = versionOf === "foreign" ? { ...initial.draft, name: "Elsewhere" } : initial.draft;
    const page = await mountPage(t, initial, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        calls.push(init?.method ?? "GET");
        if (init?.method === "GET") return calls.length === 2 ? read.promise : draftResponse(initial, stored, 3);
        throw new Error("lost reply");
      },
    }) });
    await page.press();
    await (await page.offer())!.press();
    await waitFor(() => calls.length === 2, "Undo sent its recovery GET");
    await act(async () => typeLaunchField("name", (draft) => ({ ...draft, name: "New typing" })));
    await act(async () => { read.resolve(draftResponse(initial, stored, 3)); });
    await waitFor(refusal, "the newer local edit superseded the uncertain Undo");
    assert.deepEqual(calls, ["PUT", "GET"]);
    assert.equal(launchStore.get().draft.name, "New typing");
    assert.equal(launchStore.get().version, 2);
    await act(async () => { await assert.rejects(page.flush(), /Copy your unsaved edits/); });
    assert.deepEqual(calls, ["PUT", "GET", "GET"]);
    assert.equal(launchStore.get().draft.name, "New typing");
  });
}

test("An Undo conflict received after new typing keeps that typing available", async (t) => {
  const initial = typed();
  const reply = Promise.withResolvers<Response>();
  const calls: string[] = [];
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      calls.push(init?.method ?? "GET");
      return reply.promise;
    },
  }) });
  await page.press();
  await (await page.offer())!.press();
  await waitFor(() => calls.length, "Undo sent a PUT");
  await act(async () => typeLaunchField("name", (draft) => ({ ...draft, name: "Keep these words" })));
  const other = await draftResponse(initial, { ...initial.draft, name: "Other tab" }, 3).json();
  await act(async () => { reply.resolve(Response.json({ error: { code: "draft_conflict", draft: other } }, { status: 409 })); });
  await waitFor(() => launchStore.get().saveConflict, "the draft is held for inspection");
  await act(async () => { await assert.rejects(page.flush(), /Copy your unsaved edits/); });
  assert.deepEqual(calls, ["PUT"]);
  assert.equal(launchStore.get().draft.name, "Keep these words");
  assert.equal(launchStore.get().dirty, true);
});

test("A guarded version-zero Undo never creates a row with a potentially changed session cookie", async (t) => {
  let writes = 0;
  const page = await mountPage(t, typed({ version: 0 }), { api: () => ({
    getAccessToken: () => Promise.resolve(null),
    fetch: async () => { writes++; return new Response(null, { status: 500 }); },
  }) });
  await page.press();
  await (await page.offer())!.press();
  await waitFor(refusal, "Undo explains that this local draft still needs autosave");
  assert.equal(writes, 0);
  assert.equal(launchStore.get().dirty, true);
  assert.equal(launchStore.get().draft.name, "Pip");
});

test("Leaving the editor aborts a pending version-zero autosave before it can create a row", async (t) => {
  const token = Promise.withResolvers<string>();
  let requestSignal: AbortSignal | undefined;
  let created = 0;
  const page = await mountPage(t, typed({ version: 0, dirty: true }), { api: (signal) => ({
    signal,
    getAccessToken: () => { requestSignal = signal; return token.promise; },
    fetch: async (_url, init) => {
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      created++;
      return new Response(null, { status: 500 });
    },
  }) });
  let first!: Promise<void>;
  await act(async () => { first = assert.rejects(page.flush(), /couldn’t save/); });
  await waitFor(() => requestSignal, "the current editor owns the autosave's abort signal");
  await page.unmount();
  assert.equal(requestSignal?.aborted, true);
  await act(async () => { token.resolve("replacement-session"); await first; });
  assert.equal(created, 0);
});

for (const fill of [true, false]) {
  test(fill ? "Price fill is saved with the queued Undo" : "A creator's amount edit supersedes the queued Undo", async (t) => {
    const initial = typed();
    const quote = initial.draft.quote_type;
    const reset = Promise.withResolvers<Response>();
    const writes: LaunchState["draft"][] = [];
    const page = await mountPage(t, {
      ...initial, amountsFor: quote, draft: { ...initial.draft, virtual_quote: 0, graduation_target: 0 },
    }, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (_url, init) => {
        const { version, draft } = JSON.parse(String(init?.body));
        writes.push(draft);
        return writes.length === 1 ? reset.promise : draftResponse(initial, draft, version + 1);
      },
    }) });
    await page.press();
    const blank = launchStore.get().draft;
    let saved!: Promise<void>;
    await act(async () => { saved = page.flush(); });
    await waitFor(() => writes.length, "reset is saving");
    await (await page.offer())!.press();
    await act(async () => {
      if (fill) fillLaunchAmounts(quote, "1.77");
      else typeLaunchField("graduation_target", (draft) => ({ ...draft, graduation_target: 0 }));
      reset.resolve(draftResponse(initial, blank, 3));
      await saved;
    });
    if (fill) {
      await waitFor(() => launchStore.get().version === 4, "restored draft with price is saved");
      assert.equal(writes[1]?.name, "Pip");
      assert.ok(writes[1]!.graduation_target > 0);
    } else {
      await waitFor(refusal, "the queued Undo was superseded by typing zero");
      assert.equal(writes.length, 1, "Undo does not write after a creator edit, including typing the same zero amount");
      assert.equal(launchStore.get().amountsFor, null);
    }
  });
}

for (const outcome of ["reset", "undo", "undo conflict", "offline Undo", "new typing after reset", "cover removal"] as const) {
  test(`Same-owner reopening waits for the draft write and preserves held edits (${outcome})`, async (t) => {
    const cover = { url: "https://blob.example/pip-cover.webp", width: 1_536, height: 512 };
    const initial = typed(outcome === "cover removal" ? { cover } : {});
    const existing = await draftResponse(initial, initial.draft, initial.version).json() as LaunchDraftResponse;
    const reply = Promise.withResolvers<Response>();
    const writes: LaunchState["draft"][] = [];
    const page = await mountPage(t, { ...initial, stored: { ...existing, cover: initial.cover } }, { api: () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: (_url, init) => {
        if (init?.method === "GET") return Promise.resolve(new Response(null, { status: 503 }));
        writes.push(init?.method === "DELETE" ? initial.draft : JSON.parse(String(init?.body)).draft);
        return reply.promise;
      },
    }) });
    if (outcome !== "cover removal") await page.press();
    if (outcome === "cover removal") {
      await act(async () => { void page.removeCover(); });
    } else if (outcome === "reset" || outcome === "new typing after reset") {
      await act(async () => { void page.flush(); });
    } else {
      await (await page.offer())!.press();
    }
    await waitFor(() => writes.length, "the draft write reached the service");
    if (outcome === "new typing after reset") {
      await act(async () => typeLaunchField("name", (draft) => ({ ...draft, name: "Keep my new typing" })));
    }
    await page.unmount();

    const host = dom.document.createElement("div");
    const root = createRoot(host);
    t.after(() => act(async () => root.unmount()));
    const reads: string[] = [];
    let server = { version: 2, draft: initial.draft };
    const api = () => ({
      getAccessToken: () => Promise.resolve("token"),
      fetch: async (url: RequestInfo | URL) => {
        if (new URL(String(url), "https://example.test").pathname.endsWith(initial.draftId!)) {
          reads.push("draft");
          return draftResponse(initial, server.draft, server.version);
        }
        reads.push("latest");
        return Response.json({ drafts: [{
          draft_id: initial.draftId, version: server.version, updated_at_ms: 0,
          name: server.draft.name, symbol: server.draft.symbol, logo_url: null,
        }] });
      },
    });
    function Reopened() {
      const state = useLaunchState();
      useLaunchLoad({ context: initial.context, signedIn: true, sessionPending: false, ready: true, accountId: initial.accountId, api });
      return <LaunchPageFrame state={state}><output>{state.phase === "ready" ? `Loaded v${state.version}` : "Opening draft"}</output></LaunchPageFrame>;
    }
    await act(async () => root.render(<LaunchSaveReopen owner={initial.accountId} fallback={<output>Loading</output>}><Reopened /></LaunchSaveReopen>));
    assert.equal(host.textContent, "Loading");
    assert.deepEqual(reads, [], "the reopened editor hasn't read a stale version");
    assert.equal(launchStore.get().reopening, true, "the rail can't render the old draft");
    await act(async () => {
      server = { version: 3, draft: writes[0]! };
      if (outcome === "undo conflict") {
        const other = await draftResponse(initial, { ...initial.draft, name: "Other tab" }, 3).json();
        reply.resolve(Response.json({ error: { code: "draft_conflict", draft: other } }, { status: 409 }));
      } else if (outcome === "offline Undo") {
        reply.reject(new Error("lost Undo reply"));
      } else {
        reply.resolve(draftResponse(initial, server.draft, server.version));
      }
    });
    const held = outcome === "undo conflict" || outcome === "offline Undo" || outcome === "new typing after reset";
    const version = outcome === "undo conflict" || outcome === "offline Undo" ? 2 : 3;
    await waitFor(() => host.querySelector("output")?.textContent === `Loaded v${version}`, "the reopened editor is ready");
    assert.deepEqual(reads, held ? [] : ["latest", "draft"]);
    assert.equal(launchStore.get().reopening, false);
    assert.equal(launchStore.get().draft.name, outcome === "reset" ? "" : outcome === "new typing after reset" ? "Keep my new typing" : "Pip");
    if (outcome === "cover removal") assert.equal(launchStore.get().cover, null);
    assert.equal(launchStore.get().saveConflict, held);
    assert.equal(host.querySelector('[role="alert"]')?.textContent?.includes("Copy anything") ?? false, held);
  });
}

test("A late Undo response can't dirty a replacement session using the same account and draft ID", async (t) => {
  const initial = typed();
  const reply = Promise.withResolvers<Response>();
  let write: LaunchState["draft"] | undefined;
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: (_url, init) => {
      write = JSON.parse(String(init?.body)).draft;
      return reply.promise;
    },
  }) });
  await page.press();
  const blank = launchStore.get().draft;
  await (await page.offer())!.press();
  await waitFor(() => write, "Undo reached the service");
  const previous = launchStore.get().draftEpoch;
  await act(async () => launchStore.reset({ ...initial, draft: blank, version: 3 }));
  assert.ok(launchStore.get().draftEpoch > previous);
  await act(async () => { reply.resolve(draftResponse(initial, write!, 4)); });
  await waitFor(refusal, "the old Undo cannot be credited to this editor");
  assert.equal(launchStore.get().version, 3);
  assert.equal(launchStore.get().dirty, false);
  assert.equal(launchStore.get().draft.name, "");
});

test("Reset draft stays away from a coin the creator has not started", async (t) => {
  const untouched = await mountPage(t, fresh({ draftId: null }));
  assert.equal(untouched.action(), null, "an untouched coin has nothing to throw away");

  // The page's own work: the raise amounts arrive from the price a second after it opens.
  await act(async () => fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "1.77"));
  const priced = launchStore.get();
  assert.ok(priced.draft.graduation_target > 0, "the price filled the raise target");
  assert.equal(untouched.action(), null, "which is the page's default, not the creator's coin");

  const launching = await mountPage(t, typed({ publishing: true, step: "review", sheetOpen: true }));
  assert.equal(launching.action(), null, "the running launch stays active");

  const launched = await mountPage(t, typed({ publishedLaunchId: "00000000-0000-4000-8000-0000000002aa", step: "review" }));
  assert.ok(launched.action(), "the creator can start another draft after launching");
});

/** On 2026-12-25 it stood 4 px too wide at 320, took a line of its own at the first change and pushed every field down 40. */
test("Reset draft ends its words on the page's edge, which is the room it has beside the title on the narrowest phone", async (t) => {
  const page = await mountPage(t, typed());
  const reset = page.action()!;
  const margins: string[] = [];
  postcss.parse(readFileSync(new URL("./launch.module.css", import.meta.url), "utf8")).walkDecls("margin-inline-end", ({ parent, value }) => {
    if (reset.matches((parent as postcss.Rule).selector.replace(/:global\(\[data-blast-ui\]\) /g, ""))) margins.push(value);
  });
  assert.deepEqual(margins, ["calc(-1 * var(--px))"], "the button's own side padding");
});

test("Leaving a raise amount is not typing one", async (t) => {
  const page = await mountPage(t, fresh({ draftId: null }));
  await act(async () => fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "1.77"));

  // Tabbing through the Curve step leaves each field it passes.
  await act(async () => launchStore.touch("graduation_target"));
  assert.equal(page.action(), null, "passing through a field is not filling it in");

  const target = launchStore.get().draft.graduation_target;
  await act(async () => typeLaunchField("graduation_target", (draft) => ({ ...draft, graduation_target: target + 100 })));
  assert.ok(page.action(), "changing the number is");
});

test("A draft that arrives from somewhere else brings no typing with it", async (t) => {
  const page = await mountPage(t, fresh({ draftId: "00000000-0000-4000-8000-000000000104" }));
  const base = launchStore.get().draft;
  await act(async () => typeLaunchField("graduation_target", (draft) => ({ ...draft, graduation_target: 9_999 })));
  assert.ok(page.action(), "the creator wrote a raise target of their own");

  // Another tab saved over this draft, so the page takes the stored one whole.
  const elsewhere: LaunchDraftResponse = {
    draft: { ...base, ...launchDefaultAmounts(CREATE_SUI_QUOTE_TYPE, 1.77) },
    rules: RULES, draft_id: "00000000-0000-4000-8000-000000000104", version: 9,
    created_at_ms: 0, updated_at_ms: 0, issues: [], logo_url: null, cover: null, publishing: false, published_launch_id: null,
  };
  await act(async () => adoptLaunchDraft(elsewhere, "read"));
  assert.equal(launchStore.get().amountsTyped, false, "its amounts are not this page's keystrokes");
  assert.equal(page.action(), null, "a saved pair that could have been filled automatically stays untouched");
  await act(async () => adoptLaunchDraft({ ...elsewhere, version: 10, draft: { ...elsewhere.draft, graduation_target: 7_777 } }, "read"));
  assert.equal(launchStore.get().amountsTyped, false);
  assert.ok(page.action(), "the saved pair could not have been filled automatically, so it can be reset");
});

test("Clearing a raise amount is the creator's own work, whatever the number reads", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  assert.equal(sonner.getToasts().length, 1, "the undo is showing over the fresh coin");

  // The amounts are waiting on a price. Typing 0 leaves them reading 0 and
  // stops the price from filling them, which the page would otherwise do.
  await act(async () => typeLaunchField("graduation_target", (draft) => ({ ...draft, graduation_target: 0 })));
  assert.equal(launchStore.get().draft.graduation_target, 0);
  assert.ok(page.action(), "the emptied field is theirs, so a fresh coin is offered again");
  assert.equal(sonner.getToasts().length, 0, "and the old undo goes, because it would throw that away");

  // The fields already read as the defaults, so only the flags and the price
  // wait change. The press still has to do that, or the button is dead.
  await page.press();
  const after = launchStore.get();
  assert.equal(after.amountsTyped, false, "a fresh coin waits on the price again");
  assert.equal(after.amountsFor, after.draft.quote_type, "and asks for it");
  assert.equal(page.action(), null, "with nothing of the creator's left, the control stands down");
  assert.equal(sonner.getToasts().length, 1, "and the press offers its own undo");
});

test("A coin on the chain is left alone, whatever asks", async () => {
  // The screen hides the control in both states, so these call the store
  // directly: a draft that already reads as the defaults would otherwise pass
  // the landing check without the store having changed anything.
  for (const [name, change] of [
    ["launching", { publishing: true }],
    ["launched", { publishedLaunchId: "00000000-0000-4000-8000-0000000002aa" }],
  ] as const) {
    launchStore.reset({ ...fresh({ draftId: "00000000-0000-4000-8000-000000000105", amountsTyped: true, step: "review", reviewed: true }), ...change });
    const before = launchStore.get();
    assert.equal(startLaunchAgain(), null, `a ${name} coin offers nothing to put back`);
    const after = launchStore.get();
    assert.deepEqual(
      [after.draft, after.amountsTyped, after.amountsFor, after.reviewed, after.step],
      [before.draft, true, before.amountsFor, true, "review"],
      `and a ${name} coin keeps its marks and its step`,
    );
  }

  // An undo offered before the launch started is refused once it has. The
  // form here still reads as the reset's blank coin, so nothing but the
  // undo's own launch guards stands between the offer and the store.
  launchStore.reset(typed({ draftId: "00000000-0000-4000-8000-000000000106" }));
  const offered = startLaunchAgain();
  assert.ok(offered, "the reset landed while the coin was still the creator's");
  assert.equal(offered.draft.first_buy, 25, "the coin it put aside had a first buy of its own");

  launchStore.set({ publishing: true });
  assert.equal(restoreLaunchDraft(offered), false, "the undo takes no edit on a coin heading for the chain");
  assert.equal(launchStore.get().draft.first_buy, 0, "so it launches with the blank coin's buy, not the old one");

  launchStore.set({ publishing: false, publishedLaunchId: "00000000-0000-4000-8000-0000000002ab" });
  assert.equal(restoreLaunchDraft(offered), false, "and a coin already on the chain takes none either");
  assert.equal(launchStore.get().draft.name, "", "and keeps what it launched with");

  // The sharp case for the launched coin: the store's refusal to edit is
  // invisible to a value check, so without the guard the undo would go on to
  // rewrite the marks and the step of a coin on the chain.
  launchStore.reset(typed({ draftId: "00000000-0000-4000-8000-000000000107" }));
  const standing = startLaunchAgain();
  assert.ok(standing, "an offer made while the coin was still the creator's");
  launchStore.set({ publishedLaunchId: "00000000-0000-4000-8000-0000000002ac" });
  const onChain = launchStore.get();
  assert.equal(restoreLaunchDraft(standing), false, "the undo stops at the launched coin, however little it would change");
  const launched = launchStore.get();
  assert.deepEqual(
    [launched.reviewed, launched.step, launched.amountsFor, [...launched.touched]],
    [onChain.reviewed, onChain.step, onChain.amountsFor, [...onChain.touched]],
    "so its marks, the amount the price still owes and its open step are left as the chain found them",
  );
  assert.deepEqual(
    [standing.reviewed !== onChain.reviewed, standing.step !== onChain.step, standing.amountsFor !== onChain.amountsFor, standing.touched.size !== onChain.touched.size],
    [true, true, true, true],
    "and the offer it refused would have moved every one of those four, so the check above is not an identity",
  );
});

test("A stale launch can reset to a fresh draft without changing the saved attempt", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  const offer = await page.offer();
  assert.ok(offer);

  await act(async () => launchStore.set({ sheetOpen: true }));
  await offer.press();
  assert.equal(launchStore.get().draft.name, "", "Undo cannot change a draft during a publish attempt");
  const initial = typed({ staleDraft: true });
  const stored = await draftResponse(initial, initial.draft, initial.version).json() as LaunchDraftResponse;
  await act(async () => launchStore.reset({ ...initial, stored }));
  const previousUrl = dom.window.location.href;
  const previousHistory = dom.window.history.state;
  t.after(() => dom.window.history.replaceState(previousHistory, "", previousUrl));
  assert.ok(page.action());
  assert.equal(startLaunchAgain(), null, "an in-place reset still refuses a stale draft");
  await page.press();
  const reset = launchStore.get();
  assert.notEqual(reset.draftId, initial.draftId);
  assert.equal(reset.version, 0);
  assert.equal(reset.draft.name, "");
  assert.equal(reset.step, "coin");
  assert.equal(reset.stored, null);
  assert.equal(new URL(dom.window.location.href).searchParams.get("new_draft"), reset.draftId);
  const saved = await draftResponse(reset, { ...reset.draft, name: "New coin" }, 1).json() as LaunchDraftResponse;
  await act(async () => { assert.equal(adoptLaunchDraft(saved, "save"), true); });
  assert.equal(new URL(dom.window.location.href).searchParams.has("new_draft"), false);
});

test("A reset the server refuses because the coin is live puts that launch back on Review", async (t) => {
  const calls: string[] = [];
  const page = await mountPage(t, typed({ staleDraft: true }), { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      calls.push(init?.method ?? "GET");
      return Response.json({ error: { code: "draft_published" } }, { status: 409 });
    },
  }), abandons: true });
  const initial = launchStore.get();
  const previousUrl = dom.window.location.href;
  const previousHistory = dom.window.history.state;
  t.after(() => dom.window.history.replaceState(previousHistory, "", previousUrl));
  await page.press();
  await waitFor(() => launchStore.get().draftId === initial.draftId, "the live launch is back in the editor");
  assert.deepEqual(calls, ["PUT"], "one abandon, no retry");
  assert.equal(launchStore.get().step, "review", "on Review, where Launch resumes it");
  assert.equal(launchStore.get().draft.name, initial.draft.name);
  assert.equal(new URL(dom.window.location.href).searchParams.has("new_draft"), false, "a reload opens the live launch, not the blank one");
  const entry = sonner.getToasts().at(-1);
  const toast = entry && "jsx" in entry ? entry.jsx : null;
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<>{toast}</>));
  assert.match(host.textContent ?? "", /Your coin is live/);
  assert.doesNotMatch(host.textContent ?? "", /Retry/);
});

/** The text of the newest toast the page handed the shell. */
async function newestToastText(t: import("node:test").TestContext): Promise<string> {
  const entry = sonner.getToasts().at(-1);
  const toast = entry && "jsx" in entry ? entry.jsx : null;
  const host = dom.document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<>{toast}</>));
  return host.textContent ?? "";
}

test("A reset the server refuses because the draft was saved since reloads that draft on its first step", async (t) => {
  const initial = typed({ staleDraft: true });
  const stored = await draftResponse({ ...initial, stored: { creation_stamp: "1765000000.123456" } as LaunchDraftResponse }, initial.draft, initial.version).json() as LaunchDraftResponse;
  const newer = await draftResponse({ ...initial, stored }, { ...initial.draft, name: "Pip From Another Tab" }, 7).json() as LaunchDraftResponse;
  const calls: { method: string; body: unknown }[] = [];
  const page = await mountPage(t, { ...initial, stored }, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      const method = init?.method ?? "GET";
      calls.push({ method, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      // The server kept the newer draft and attached it, answered without this page's capabilities.
      if (method === "PUT") return Response.json({ error: { code: "draft_conflict", draft: { ...newer, creation_stamp: undefined } } }, { status: 409 });
      return Response.json(newer);
    },
  }), abandons: true });
  const previousUrl = dom.window.location.href;
  const previousHistory = dom.window.history.state;
  t.after(() => dom.window.history.replaceState(previousHistory, "", previousUrl));
  await page.press();
  await waitFor(() => launchStore.get().draftId === initial.draftId && launchStore.get().version === 7, "the newer draft is back in the editor");

  // The abandon named the version this page saw, so the server could keep the newer one.
  assert.deepEqual(calls[0], { method: "PUT", body: { abandon: true, creation_stamp: "1765000000.123456", version: initial.version } });
  assert.deepEqual(calls.map(({ method }) => method), ["PUT", "GET"], "one abandon, one full read, no retry");
  const reloaded = launchStore.get();
  assert.equal(reloaded.draft.name, "Pip From Another Tab");
  assert.equal(reloaded.stored?.creation_stamp, "1765000000.123456", "the full read, not the refusal's copy");
  assert.deepEqual([reloaded.staleDraft, reloaded.saveConflict, reloaded.dirty], [false, false, false]);
  assert.equal(new URL(dom.window.location.href).searchParams.has("new_draft"), false, "a reload opens the kept draft, not the blank one");
  assert.equal(reloaded.step, "coin", "an editable draft opens where a fresh load opens it, not on Review");
  const text = await newestToastText(t);
  assert.match(text, /\$PIP was saved again after this page loaded it\. Reloaded it; nothing was reset\./);
  assert.doesNotMatch(text, /Retry|couldn’t sync|version|abandon/);
});

test("A refused reset leaves the creator's typing in the blank editor and offers the kept draft instead", async (t) => {
  const initial = typed({ staleDraft: true });
  const newer = await draftResponse(initial, { ...initial.draft, name: "Pip From Another Tab" }, 7).json() as LaunchDraftResponse;
  let answerAbandon!: () => void;
  const abandonAnswered = new Promise<void>((resolve) => { answerAbandon = resolve; });
  const page = await mountPage(t, initial, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      if (init?.method !== "PUT") return Response.json(newer);
      await abandonAnswered;
      return Response.json({ error: { code: "draft_conflict", draft: newer } }, { status: 409 });
    },
  }), abandons: true });
  const previousUrl = dom.window.location.href;
  const previousHistory = dom.window.history.state;
  t.after(() => dom.window.history.replaceState(previousHistory, "", previousUrl));
  await page.press();
  const blankId = launchStore.get().draftId;
  await act(async () => typeLaunchField("name", (draft) => ({ ...draft, name: "Second coin" })));
  const before = sonner.getToasts().at(-1)?.id;
  answerAbandon();
  await waitFor(() => { const entry = sonner.getToasts().at(-1); return entry !== undefined && "jsx" in entry && entry.id !== before; }, "the refusal is reported");
  const text = await newestToastText(t);
  assert.match(text, /\$PIP was saved again after this page loaded it\. Nothing was reset\./);
  assert.match(text, /Reload it/);
  assert.equal(launchStore.get().draftId, blankId, "the blank editor and its typing stay until the creator chooses");
  assert.equal(launchStore.get().draft.name, "Second coin");
});

/** Mounts a page whose reset abandons through `answer`, and records each abandon body it sends. */
async function mountAbandoning(t: import("node:test").TestContext, state: LaunchState, answer: (body: Record<string, unknown>) => Response) {
  const bodies: Record<string, unknown>[] = [];
  const page = await mountPage(t, state, { api: () => ({
    getAccessToken: () => Promise.resolve("token"),
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      return answer(body);
    },
  }), abandons: true });
  const previousUrl = dom.window.location.href;
  const previousHistory = dom.window.history.state;
  t.after(() => dom.window.history.replaceState(previousHistory, "", previousUrl));
  return { page, bodies };
}

test("A reset over a held save conflict sends no version: the creator chose to reset over the newer save", async (t) => {
  const { page, bodies } = await mountAbandoning(t, typed({ saveConflict: true, dirty: true }), () => Response.json({ abandoned: true }));
  await page.press();
  await waitFor(() => bodies.length === 1, "the abandon went out");
  assert.deepEqual(bodies, [{ abandon: true }]);
});

test("A reset from a stale draft still names the version it saw", async (t) => {
  const { page, bodies } = await mountAbandoning(t, typed({ staleDraft: true }), () => Response.json({ abandoned: true }));
  await page.press();
  await waitFor(() => bodies.length === 1, "the abandon went out");
  assert.deepEqual(bodies, [{ abandon: true, version: typed().version }]);
});

test("A backend that refuses the version gets the reset once more without it, and the reset succeeds", async (t) => {
  const { page, bodies } = await mountAbandoning(t, typed({ staleDraft: true }), (body) => "version" in body
    ? Response.json({ error: { code: "invalid_request" } }, { status: 400 })
    : Response.json({ abandoned: true }));
  const before = sonner.getToasts().at(-1)?.id;
  await page.press();
  await waitFor(() => bodies.length === 2, "the abandon went out again");
  assert.deepEqual(bodies, [{ abandon: true, version: typed().version }, { abandon: true }]);
  // Let the retried answer settle: flush pending microtasks inside act.
  for (let turn = 0; turn < 5; turn += 1) await act(async () => { await Promise.resolve(); });
  assert.notEqual(launchStore.get().draftId, typed().draftId, "the reset opened a fresh draft");
  const entry = sonner.getToasts().at(-1);
  assert.ok(!entry || entry.id === before || !/couldn’t sync|not reset/.test(await newestToastText(t)), "no failure is reported for a reset that worked");
  assert.equal(bodies.length, 2, "and no third request");
});

test("An image-only draft can reset and Undo", async (t) => {
  const logoUrl = "https://blob.example/pip.webp";
  const page = await mountPage(t, fresh({ draftId: "00000000-0000-4000-8000-000000000103", version: 2, logoUrl }));
  assert.ok(page.action());
  await page.press();
  assert.equal(launchStore.get().logoUrl, null);
  assert.equal(launchStore.get().dirty, true);
  await (await page.offer())!.press();
  assert.equal(launchStore.get().logoUrl, logoUrl);
});

test("Undo still restores after the reset's save answer lands in the server's key order", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  const offer = await page.offer();
  // The autosave answer: the blank draft as the server returns it, the recipient key moved.
  const { creator_fee_recipient, ...rest } = launchStore.get().draft;
  await act(async () => launchStore.set({ draft: { creator_fee_recipient, ...rest } }));
  assert.equal(page.action(), null, "the blank coin does not offer Reset draft again");
  await offer!.press();
  assert.equal(launchStore.get().draft.name, typed().draft.name, "the coin came back");
  assert.equal(refusal(), null);
});

test("The undo belongs to the account it was offered on", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  const offer = await page.offer();

  // The creator switched account while the offer stood: the old coin is not theirs to write here.
  await act(async () => launchStore.set({ accountId: "account-b" }));
  await offer!.press();
  assert.equal(launchStore.get().draft.name, "", "the other account's coin keeps its own empty form");
  assert.equal(refusal()?.duration, Infinity, "the failed Undo stays visible until dismissed");
  const error = await waitFor(() => [...dom.document.querySelectorAll("[data-sonner-toast]")].find((row) =>
    row.textContent?.includes("That coin isn’t open for Undo any more.")), "the failed Undo explains why", 2_000);
  assert.doesNotMatch(error.textContent!, /Code:|draft_undo_unavailable/);

  await act(async () => typeLaunchField("name", (draft) => ({ ...draft, name: "Bob" })));
  assert.ok(refusal(), "editing alone doesn't dismiss the failure");
  await page.press();
  assert.ok(refusal(), "another reset keeps the failed restore visible");
  assert.equal(liveToast("launch-start-again")?.duration, 7000, "the new Undo offer still expires");
});

test("The undo belongs to the draft it was offered on", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  const offer = await page.offer();

  await act(async () => launchStore.set({ draftId: "00000000-0000-4000-8000-000000000199" }));
  await offer!.press();
  assert.equal(launchStore.get().draft.name, "", "another draft of theirs is not the one the offer was made on");
  assert.equal(refusal()?.duration, Infinity, "the refusal stays visible on this path too");
});

test("Typing into the fresh coin ends the offer", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  const offer = await page.offer();
  assert.ok(offer, "the undo is showing");

  await act(async () => typeLaunchField("name", (draft) => ({ ...draft, name: "Bob" })));
  assert.equal(sonner.getToasts().length, 0, "and goes once the creator starts the new coin, whose work it would throw away");
  assert.ok(page.action(), "with the control back, because Bob is theirs to start again from");
  await offer.press();
  assert.equal(launchStore.get().draft.name, "Bob", "a click on the disappearing offer cannot undo the new work");
});

test("An autosave keeps Undo, but a same-draft conflict invalidates it", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  const offer = await page.offer();
  assert.ok(offer);

  const draft = launchStore.get().draft;
  const saved: LaunchDraftResponse = {
    draft, rules: RULES, draft_id: "00000000-0000-4000-8000-000000000101", version: 3,
    created_at_ms: 0, updated_at_ms: 0, issues: [], logo_url: null, cover: null, publishing: false, published_launch_id: null,
  };
  await act(async () => adoptLaunchDraft(saved, "save"));
  assert.ok(liveToast("launch-start-again"), "the acknowledgement of this reset keeps its Undo");
  const elsewhere = { ...draft, ...launchDefaultAmounts(CREATE_SUI_QUOTE_TYPE, 1.77) };
  await act(async () => adoptLaunchDraft({ ...saved, draft: elsewhere, version: 4 }, "conflict"));
  assert.equal(page.action(), null, "the incoming draft still looks untouched");
  assert.equal(liveToast("launch-start-again"), null, "the older Undo offer no longer applies");
  await offer.press();
  assert.deepEqual(launchStore.get().draft, elsewhere, "the stale click cannot overwrite the other tab's values");
});

test("Leaving the launch page takes the offer with it", async (t) => {
  const page = await mountPage(t, typed());
  await page.press();
  assert.equal(sonner.getToasts().length, 1, "the undo is showing");

  await page.unmount();
  assert.equal(sonner.getToasts().length, 0, "and goes with the page, whose draft is the only one it could put back");
});
