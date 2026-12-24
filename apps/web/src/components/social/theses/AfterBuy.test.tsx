import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { onlineManager } from "@tanstack/react-query";
import { toast as sonner } from "sonner";

import { LISTED_COIN, thesisCard } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { takeOwnTrade, tradeToastId } from "../app-home/own-trades.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { showTradeReceipt } = await import("../app-home/trade-receipt-toast.tsx");
const { AfterBuy } = await import("./AfterBuy.tsx");
const { turnOffBlastMode, turnOnBlastMode } = await import("#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts");
const { useWarmThesisTurn } = await import("./use-theses.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");

const HOUR = 3_600_000;
const coin = { coinType: LISTED_COIN, symbol: "MANIFEST" };
const link = <a href="#transaction">View transaction</a>;
/** The link that opens the line, in the first message that has one. */
const add = (container: HTMLElement) => [...container.querySelectorAll("button")].find((button) => button.textContent === "Add thesis");

/** The messages of these buys, all sent, for a viewer whose next turn is `nextAtMs`. `posts` are the server's answers, in order. */
async function messages(t: TestContext, digests: readonly string[], { nextAtMs = null, posts = [] }: Readonly<{ nextAtMs?: number | null; posts?: readonly Response[] }> = {}) {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ next_at_ms: nextAtMs });
    bodies.push(JSON.parse(String(init.body)));
    return posts[bodies.length - 1] ?? Response.json(null, { status: 503 });
  });
  for (const digest of digests) showTradeReceipt({ id: digest, coin, side: "buy", status: "pending", digest });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    sonner.dismiss();
  });
  const render = (confirmed: number, person = "jose") => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign={person} sessionIdentity={`did:${person}`} getAccessToken={async () => person}>
      {digests.map((digest, index) => <AfterBuy confirmed={index < confirmed} key={digest} link={link} toastId={tradeToastId(digest)} />)}
    </SocialViewerProvider>)));
  await render(0);
  assert.equal(add(container), undefined, "a buy still on its way offers nothing");
  await waitFor(() => client.isFetching() === 0, "the turn");
  for (const index of digests.keys()) await render(index + 1);
  return { container, bodies, idle: () => client.isMutating() === 0, switchTo: (person: string) => render(digests.length, person) };
}

const lifeOf = (digest: string) => sonner.getToasts().flatMap((entry) => (entry.id === tradeToastId(digest) && "duration" in entry ? [entry.duration] : []))[0];

test("nobody has to write: a confirmed buy has one more link, and only a press on it opens the line", async (t) => {
  const thesis = thesisCard(99, "jose", { hoursAgo: 0, text: "Adding here." });
  const { container, bodies } = await messages(t, ["one", "two"], { posts: [
    // The server has not seen the buy yet.
    Response.json({ error: { code: "not_eligible", message: "no", reason: "not_found_trade" } }, { status: 409 }),
    Response.json({ thesis, next_at_ms: Date.now() + 6 * HOUR }, { status: 201 }),
  ] });
  assert.equal(container.textContent, "View transactionAdd thesis".repeat(2));
  assert.equal(container.querySelector("input"), null);
  assert.equal(lifeOf("one"), 10_000, "left alone, it closes when any trade's message does");

  const open = async () => {
    await act(async () => add(container)!.click());
    return container.querySelector("input")!;
  };
  const press = async (field: HTMLElement, key: string, repeat = false) => {
    const event = testEvent("keydown", { key, repeat });
    await act(async () => { field.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  let field = await open();
  assert.equal(document.activeElement, field);
  assert.equal(lifeOf("one"), Infinity);
  assert.equal(await press(field, "Escape"), true, "what is under the message does not hear it");
  assert.equal(container.querySelector("input"), null);
  assert.equal(document.activeElement, add(container));
  assert.equal(lifeOf("one"), 10_000);

  field = await open();
  const type = (words: string) => act(async () => { setInputValue(field, words); field.dispatchEvent(testEvent("input")); });
  await type("Adding");
  takeOwnTrade("0x2::other::OTHER", "buy", "1:0", Date.now() + 61_000);
  await type("Adding here.");
  assert.equal(container.querySelector("input")?.value, "Adding here.", "a slow writer keeps the line when the next trade comes in");
  await act(async () => field.blur());
  assert.equal(lifeOf("one"), 60_000, "words nobody sends do not hold the message for ever");
  await press(field, "Escape");
  assert.equal(lifeOf("one"), 60_000);
  field = await open();
  assert.equal(field.value, "Adding here.", "the words are still there");
  assert.equal(await press(field, "Enter", true), true, "a held Enter is no press");
  await act(async () => container.querySelector("form")!.dispatchEvent(testEvent("submit")));
  await waitFor(() => /Your thesis is posted/.test(container.textContent), "the thesis", 5_000);
  const body = { coin_type: LISTED_COIN, text: "Adding here.", card: true };
  assert.deepEqual(bodies, [body, body]);
  assert.equal(lifeOf("one"), 10_000);
  assert.equal(add(container), undefined, "no other message offers it now");
});

test("within 6 hours of the last thesis a buy offers nothing", async (t) => {
  const { container } = await messages(t, ["three"], { nextAtMs: Date.now() + HOUR });
  assert.equal(container.textContent, "View transaction");
});

test("in Blast mode a buy offers nothing, also not once the mode is off again", async (t) => {
  turnOnBlastMode();
  t.after(turnOffBlastMode);
  const { container, switchTo } = await messages(t, ["six"]);
  assert.equal(container.textContent, "View transaction");
  turnOffBlastMode();
  await switchTo("jose");
  assert.equal(container.textContent, "View transaction");
});

test("a thesis goes out only as the person who pressed Post", async (t) => {
  const { container, bodies, idle, switchTo } = await messages(t, ["four"], { posts: [
    Response.json({ error: { code: "not_eligible", message: "no", reason: "not_found_trade" } }, { status: 409 }),
  ] });
  await act(async () => add(container)!.click());
  const field = container.querySelector("input")!;
  await act(async () => { setInputValue(field, "Mine alone."); field.dispatchEvent(testEvent("input")); });
  // A press that waited for the connection would go out as whoever is signed in once it is back.
  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  await act(async () => container.querySelector("form")!.dispatchEvent(testEvent("submit")));
  await waitFor(() => bodies.length === 1, "the first try");
  await switchTo("mika");
  assert.equal(container.textContent, "View transaction", "somebody else is not offered this buy");
  await waitFor(idle, "the end of the tries", 5_000);
  assert.equal(bodies.length, 1, "the next try is never sent as them");
});

test("a turn that came since it was read hours ago is open to a buy that confirms at once", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(queryKeys.me.thesisTurn("did:jose"), { next_at_ms: Date.now() - HOUR }, { updatedAt: Date.now() - 7 * HOUR });
  showTradeReceipt({ id: "five", coin, side: "buy", status: "confirmed", digest: "five" });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); sonner.dismiss(); });
  const Buy = ({ sent }: Readonly<{ sent: boolean }>) => {
    const warm = useWarmThesisTurn();
    return sent ? <AfterBuy confirmed link={link} toastId={tradeToastId("five")} /> : <button onClick={warm}>Buy</button>;
  };
  const render = (sent: boolean) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="jose" sessionIdentity="did:jose" getAccessToken={async () => "jose"}><Buy sent={sent} /></SocialViewerProvider>)));
  await render(false);
  await act(async () => container.querySelector("button")!.click());
  await render(true);
  assert.ok(add(container), "it offers");
});
