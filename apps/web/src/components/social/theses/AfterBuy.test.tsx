import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { onlineManager } from "@tanstack/react-query";
import { toast as sonner } from "sonner";

import { LISTED_COIN, thesisCard } from "../../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { tradeToastId } from "../app-home/own-trades.ts";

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
      {digests.map((digest, index) => <AfterBuy confirmed={index < confirmed} key={digest} toastId={tradeToastId(digest)} />)}
    </SocialViewerProvider>)));
  await render(0);
  assert.equal(container.childElementCount, 0, "a buy still on its way asks nothing");
  await waitFor(() => client.isFetching() === 0, "the turn");
  for (const index of digests.keys()) await render(index + 1);
  return { container, bodies, idle: () => client.isMutating() === 0, switchTo: (person: string) => render(digests.length, person) };
}

const lifeOf = (digest: string) => sonner.getToasts().flatMap((entry) => (entry.id === tradeToastId(digest) && "duration" in entry ? [entry.duration] : []))[0];

test("a confirmed buy asks why without taking the focus, and its message stays while it is answered", async (t) => {
  const thesis = thesisCard(99, "jose", { hoursAgo: 0, text: "Adding here." });
  const { container, bodies } = await messages(t, ["one", "two"], { posts: [
    // The server has not seen the buy yet.
    Response.json({ error: { code: "not_eligible", message: "no", reason: "not_found_trade" } }, { status: 409 }),
    Response.json({ thesis, next_at_ms: Date.now() + 6 * HOUR }, { status: 201 }),
  ] });
  const fields = container.querySelectorAll("input");
  assert.equal(fields.length, 1, "one message asks at a time");
  const [field] = fields;
  assert.notEqual(document.activeElement, field);
  await act(async () => field!.focus());
  assert.equal(lifeOf("one"), Infinity);
  await act(async () => field!.blur());
  assert.equal(lifeOf("one"), 10_000, "left empty, it closes by itself");
  await act(async () => { field!.focus(); setInputValue(field!, "Adding here."); field!.dispatchEvent(testEvent("input")); });
  await act(async () => field!.blur());
  assert.equal(lifeOf("one"), 60_000, "words nobody sends do not hold the message for ever");
  const held = testEvent("keydown", { key: "Enter", repeat: true });
  await act(async () => field!.dispatchEvent(held));
  assert.equal(held.defaultPrevented, true, "a held Enter is no press");
  await act(async () => container.querySelector("form")!.dispatchEvent(testEvent("submit")));
  await waitFor(() => /Your thesis is posted/.test(container.textContent), "the thesis", 5_000);
  const body = { coin_type: LISTED_COIN, text: "Adding here.", card: true };
  assert.deepEqual(bodies, [body, body]);
  assert.equal(lifeOf("one"), 10_000);
});

test("within 6 hours of the last thesis a buy asks nothing", async (t) => {
  const { container } = await messages(t, ["three"], { nextAtMs: Date.now() + HOUR });
  assert.equal(container.childElementCount, 0);
});

test("in Blast mode a buy asks nothing, also not once the mode is off again", async (t) => {
  turnOnBlastMode();
  t.after(turnOffBlastMode);
  const { container, switchTo } = await messages(t, ["six"]);
  assert.equal(container.childElementCount, 0);
  turnOffBlastMode();
  await switchTo("jose");
  assert.equal(container.childElementCount, 0);
});

test("a thesis goes out only as the person who pressed Post", async (t) => {
  const { container, bodies, idle, switchTo } = await messages(t, ["four"], { posts: [
    Response.json({ error: { code: "not_eligible", message: "no", reason: "not_found_trade" } }, { status: 409 }),
  ] });
  const field = container.querySelector("input")!;
  await act(async () => { setInputValue(field, "Mine alone."); field.dispatchEvent(testEvent("input")); });
  // A press that waited for the connection would go out as whoever is signed in once it is back.
  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  await act(async () => container.querySelector("form")!.dispatchEvent(testEvent("submit")));
  await waitFor(() => bodies.length === 1, "the first try");
  await switchTo("mika");
  assert.equal(container.childElementCount, 0, "somebody else is not asked about this buy");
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
    return sent ? <AfterBuy confirmed toastId={tradeToastId("five")} /> : <button onClick={warm}>Buy</button>;
  };
  const render = (sent: boolean) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="jose" sessionIdentity="did:jose" getAccessToken={async () => "jose"}><Buy sent={sent} /></SocialViewerProvider>)));
  await render(false);
  await act(async () => container.querySelector("button")!.click());
  await render(true);
  assert.ok(container.querySelector("input"), "it asks");
});
