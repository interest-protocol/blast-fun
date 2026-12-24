import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { environmentManager } = await import("@tanstack/react-query");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SaleArriving } = await import("./SaleArriving");
const { isNewPresale, newPresaleHref } = await import("./new-presale.ts");
const { fixtureDetail } = await import("../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");

// The page asks again on a timer, which the query library only starts in a browser.
environmentManager.setIsServer(() => false);

test("a presale our server has not listed yet waits on its own page, then becomes it at its plain address", async (t) => {
  const detail = fixtureDetail("tide");
  const id = detail.presale.presale_id;
  assert.equal(isNewPresale(Object.fromEntries(new URL(newPresaleHref(id), "https://blast.test").searchParams)), true);
  const originalFetch = globalThis.fetch;
  let listed = false;
  let reads = 0;
  globalThis.fetch = async () => {
    reads += 1;
    return listed ? Response.json(detail) : Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 });
  };
  const replaced: string[] = [];
  const router = { push() {}, replace: (href: string) => { replaced.push(href); }, refresh() {}, back() {}, forward() {}, prefetch: async () => {}, hmrRefresh() {}, bfcacheId: "test" };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); globalThis.fetch = originalFetch; });

  await act(async () => root.render(withQueryClient(createTestQueryClient(), <AppRouterContext value={router}><SaleArriving presaleId={id} /></AppRouterContext>)));
  await waitFor(() => reads > 0, "the first read");
  assert.match(container.textContent!, /Live on Sui\. Opening its page…/);
  assert.doesNotMatch(container.textContent!, /couldn’t|error/i, "a presale on its way is not a failure");
  assert.deepEqual(replaced, []);
  listed = true;
  await waitFor(() => replaced.length > 0, "the listed presale");
  assert.deepEqual(replaced, [`/presale/${id}`]);
});
