import assert from "node:assert/strict";
import test from "node:test";

import { PROMOTIONS_PATH, type PromotionRecord } from "@blast/core/modules/social/contracts/promotions.ts";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("./SignInGate.tsx");
const { CoinPromotion, PromotionDetails } = await import("./CoinPromotion.tsx");

const key = "0x" + "4".repeat(64);
const offer = { price_mist: "2000000001", price_version: "test", hours: 2, spots: 3, taken: 1, free_at_ms: null };
const order: PromotionRecord = {
  promotion_id: "00000000-0000-0000-0000-000000000001", coin_key: key, state: "paid",
  price_mist: "1000000000", hours: 1, price_version: "previous", digest: null, started_at_ms: 100,
  ends_at_ms: 200, pulled_reason: null,
};

test("Promote only reads after a tap, stays closed even with an offer and drops the private result on sign out", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method} ${input}`);
    return Response.json({ promotions: [order], offer });
  });
  const client = createTestQueryClient();
  const host = document.createElement("div");
  host.setAttribute("data-blast-ui", "");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); client.clear(); host.remove(); });
  const render = (signedIn: boolean) => act(async () => {
    root.render(withQueryClient(client, <SocialViewerProvider signedIn={signedIn} callsign="viewer" getAccessToken={async () => null}>
      <CoinPromotion coinKey={key} />
    </SocialViewerProvider>));
  });
  await render(true);
  assert.deepEqual(calls, []);
  const trigger = host.querySelector("button")!;
  assert.equal(trigger.textContent, "Promote");
  await act(() => trigger.click());
  const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), "promotion details");
  await act(async () => { await settleQueries(client); });
  assert.match(dialog.textContent!, /Promotion sales are closed/);
  assert.match(dialog.textContent!, /2\.000000001 SUI for 2 hours/);
  assert.match(dialog.textContent!, /2 of 3 spots free/);
  assert.match(dialog.textContent!, /Ended/);
  assert.doesNotMatch(dialog.textContent!, /Buy|Sign|Pay now/);
  await render(false);
  assert.doesNotMatch(dialog.textContent!, /Your latest|SUI|Ended/);
  assert.deepEqual(calls, [`GET ${PROMOTIONS_PATH}`]);
});

test("offer and latest order stay separate, including removal, held, expired and busy spots", () => {
  const body = (state: PromotionRecord["state"], nowMs = 100) => renderToStaticMarkup(<PromotionDetails coinKey={key} nowMs={nowMs}
    data={{ promotions: [{ ...order, coin_key: "other", state: "pulled", pulled_reason: "other coin" },
      { ...order, state, pulled_reason: "Operator note" }], offer: null }} />);
  assert.match(body("paid"), /Paid until/);
  assert.match(body("paid", 200), /Ended/);
  assert.match(body("held"), /Awaiting payment confirmation/);
  assert.match(body("expired"), /Hold expired/);
  assert.match(body("pulled"), /Removed · Operator note/);
  assert.doesNotMatch(body("ended"), /other coin|SUI|Operator note/);
  const full = renderToStaticMarkup(<PromotionDetails coinKey={key} nowMs={100}
    data={{ promotions: [], offer: { ...offer, taken: 3, free_at_ms: 500 } }} />);
  assert.match(full, /All spots taken · Next opening/);
  assert.equal(renderToStaticMarkup(<CoinPromotion coinKey={key} quoteSymbol="TSUI" />), "");
});
