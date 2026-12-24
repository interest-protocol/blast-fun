import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import { onlineManager } from "@tanstack/react-query";
import { toast as sonner } from "sonner";

import { LISTED_COIN, thesisCard, thesisEligibility } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { ThesisWindow } = await import("./ThesisWindow.tsx");
const { ThesisWriter } = await import("./ThesisWriter.tsx");
const { closeThesisWindow, openThesisWindow } = await import("./thesis-window.ts");

const HOUR = 3_600_000;
const notSeen = () => Response.json({ error: { code: "not_eligible", message: "no", reason: "not_found_trade" } }, { status: 409 });
const busy = () => Response.json({ error: { code: "coin_busy", message: "no" } }, { status: 429 });
const limit = () => Response.json({ error: { code: "thesis_limit", message: "no" } }, { status: 429 });
const field = () => document.querySelector("textarea");
const dialogField = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
const toasts = () => sonner.getToasts().flatMap((entry) => "jsx" in entry ? [(entry.jsx as { props: { title: string } }).props.title] : []);

/** The page of somebody who just bought a coin the server knows no trade of yet, their window open. `posts` are its answers, in order. `box` is the coin page's own. */
async function bought(t: TestContext, person: string, posts: readonly Response[], box: ReactNode = null) {
  const bodies: unknown[] = [];
  /** When the server says they may post next. */
  const turn = { next: null as number | null };
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ ...thesisEligibility(box ? "holds" : "not_found_trade"), next_at_ms: turn.next });
    bodies.push(JSON.parse(String(init.body)));
    return posts[bodies.length - 1] ?? Response.json(null, { status: 503 });
  });
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => { closeThesisWindow(); root.unmount(); });
    client.clear();
    container.remove();
    sonner.dismiss();
  });
  const render = (viewer: string) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign={viewer} sessionIdentity={`did:${viewer}`} getAccessToken={async () => viewer}>
      <ToastProvider>{box}<ThesisWindow /></ToastProvider>
    </SocialViewerProvider>)));
  const open = () => act(async () => openThesisWindow(`did:${person}`, { coinType: LISTED_COIN, symbol: "MANIFEST" }));
  const type = async (words: string) => {
    await act(async () => { setInputValue(field()!, words); field()!.dispatchEvent(testEvent("input")); });
  };
  const press = (key: string) => act(async () => { field()!.dispatchEvent(testEvent("keydown", { key })); });
  await render(person);
  await open();
  await waitFor(() => client.isFetching() === 0, "the first reads");
  return { bodies, turn, render, open, type, press, idle: () => client.isMutating() === 0 };
}

test("the words can be written before the server knows the buy, outlive the window, and go out from it", async (t) => {
  const thesis = thesisCard(99, "jose", { hoursAgo: 0, text: "Adding here." });
  const { bodies, open, type, press } = await bought(t, "jose", [notSeen(), Response.json({ thesis, next_at_ms: Date.now() + 6 * HOUR }, { status: 201 })]);
  assert.match(document.querySelector('[role="dialog"]')!.textContent, /Your thesis on.*MANIFEST/);
  assert.doesNotMatch(document.body.textContent, /find a trade/);
  await type("Adding here.");
  await press("Escape");
  await waitFor(() => field() === null, "the window to close");
  await open();
  assert.equal(field()!.value, "Adding here.");
  await press("Enter");
  await open();
  await waitFor(() => field() === null, "the window to close, also when a second buy asked for it meanwhile", 5_000);
  const body = { coin_type: LISTED_COIN, text: "Adding here.", card: true };
  assert.deepEqual(bodies, [body, body]);
  assert.deepEqual(toasts(), ["Your thesis is posted"]);
  await open();
  assert.equal(field()!.value, "");
});

test("while a post is on its way from the window, the coin page's box waits with it", async (t) => {
  const thesis = thesisCard(98, "sol", { hoursAgo: 0, text: "Adding here." });
  const { bodies, idle } = await bought(t, "sol", [notSeen(), Response.json({ thesis, next_at_ms: Date.now() + 6 * HOUR }, { status: 201 })],
    <ThesisWriter coinType={LISTED_COIN} symbol="MANIFEST" />);
  const box = () => document.querySelector<HTMLTextAreaElement>('form textarea:not([role="dialog"] *)');
  await waitFor(() => box() !== null, "the page's box");
  await act(async () => { setInputValue(box()!, "Adding here."); box()!.dispatchEvent(testEvent("input")); });
  await act(async () => { dialogField()!.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  await act(async () => closeThesisWindow());
  await waitFor(() => bodies.length === 1, "the first try");
  assert.ok(box()!.disabled, "the words are on their way");
  await act(async () => { box()!.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  await waitFor(idle, "the end of the post", 5_000);
  assert.equal(bodies.length, 2, "one post, asked twice");
  assert.deepEqual(toasts(), ["Your thesis is posted"]);
  await waitFor(() => /Your next thesis opens at/.test(document.body.textContent), "the page's box to say when the next one opens");
});

test("a post refused after its window was closed says so, and the words are kept", async (t) => {
  const { type, press, open } = await bought(t, "ana", [notSeen(), busy()]);
  await type("Adding here.");
  await press("Enter");
  await act(async () => closeThesisWindow());
  await waitFor(() => toasts().length === 1, "the refusal", 5_000);
  assert.deepEqual(toasts(), ["Thesis not posted. Busy now. Try again soon."]);
  await open();
  assert.equal(field()!.value, "Adding here.");
});

test("a buy the server still does not know at the last try says so, not that they never bought", async (t) => {
  const wait = globalThis.setTimeout;
  const hurry = (run: () => void, ms?: number) => wait(run, ms === 1_500 || ms === 3_000 || ms === 6_000 ? 0 : ms);
  t.mock.method(globalThis, "setTimeout", hurry as typeof wait);
  const { bodies, type, press, idle } = await bought(t, "kim", [notSeen(), notSeen(), notSeen(), notSeen()]);
  await type("Adding here.");
  await press("Enter");
  await waitFor(idle, "the last try");
  assert.equal(bodies.length, 4);
  assert.match(document.querySelector('[role="dialog"]')!.textContent, /We don’t see your buy yet\. Try again in a moment\./);
  assert.equal(field()!.value, "Adding here.");
});

test("a press beside the window does not take words away, and closes it when there are none", async (t) => {
  const { type } = await bought(t, "ivy", []);
  const pressBeside = () => act(async () => {
    const scrim = [...document.querySelectorAll(".k-scrim.fixed")].at(-1)!;
    for (const each of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) scrim.dispatchEvent(testEvent(each, { button: 0, pointerType: "mouse" }));
  });
  await type("Adding here.");
  await pressBeside();
  await type(field()!.value + " More.");
  assert.ok(dialogField()!.closest("[data-open]") !== null, "still open");
  await type("");
  await pressBeside();
  await waitFor(() => field() === null, "the window to close");
});

test("a thesis posted from the coin's page closes the window: there is nothing left to post", async (t) => {
  const posted = Response.json({ thesis: thesisCard(97, "lou", { hoursAgo: 0, text: "From the page." }), next_at_ms: Date.now() + 6 * HOUR }, { status: 201 });
  await bought(t, "lou", [posted], <ThesisWriter coinType={LISTED_COIN} symbol="MANIFEST" />);
  const box = () => document.querySelector<HTMLTextAreaElement>('form textarea:not([role="dialog"] *)');
  await waitFor(() => box() !== null, "the page's box");
  await act(async () => { setInputValue(box()!, "From the page."); box()!.dispatchEvent(testEvent("input")); });
  await act(async () => { box()!.dispatchEvent(testEvent("keydown", { key: "Enter" })); });
  await waitFor(() => dialogField() === null, "the window to close");
});

test("a turn used in another tab closes the window at Post, and a message says why", async (t) => {
  const { turn, type, press } = await bought(t, "max", [limit()]);
  await type("Adding here.");
  turn.next = Date.now() + HOUR;
  await press("Enter");
  await waitFor(() => dialogField() === null, "the window to close");
  assert.deepEqual(toasts(), ["Thesis not posted. One thesis every 6 hours."]);
});

test("a thesis goes out only as the person who pressed Post, and nobody else sees their window", async (t) => {
  const { bodies, render, type, press, idle } = await bought(t, "leo", [notSeen()]);
  await type("Mine alone.");
  // A press that waited for the connection would go out as whoever is signed in once it is back.
  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  await press("Enter");
  await waitFor(() => bodies.length === 1, "the first try");
  await render("mika");
  assert.ok(document.querySelector('[role="dialog"]') === null);
  await render("leo");
  assert.ok(document.querySelector('[role="dialog"]') === null, "nor does it come back by itself");
  await render("mika");
  await waitFor(idle, "the end of the tries", 5_000);
  assert.equal(bodies.length, 1, "the next try is never sent as them");
  assert.deepEqual(toasts(), []);
});
