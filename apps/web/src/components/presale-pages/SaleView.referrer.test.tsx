import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { fixtureDetail, FIXTURE_NOW } = await import("../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts");
const { HeaderExtrasProvider, useHeaderExtras } = await import("#web/components/blast-ui/header-extras.tsx");
const { SaleView } = await import("./SaleView");

function HeaderBack() {
  return <header>{useHeaderExtras().lead}</header>;
}

for (const [path, label, href] of [
  ["/@broken%", null, null],
  ["/@broken%E0%A4%A", null, null],
  ["/@kai%20name", "@kai name", "/@kai%20name"],
  ["/@kai/", "@kai/", "/@kai"],
  ["/", "Home", "/"],
  ["/feed", "Home", "/feed"],
  ["/presale/current", null, null],
  ["/presale/other", "Presale", "/presale/other"],
  ["/settings", "Settings", "/settings"],
  ["/notifications", "Signals", "/notifications"],
  ["/notifications/x", null, null],
  ["/crew/kai", null, null],
  ["/invites", "Invites", "/invites"],
] as const) {
  test(`the sale back link safely labels the referrer ${path}`, async () => {
    window.history.pushState({}, "", "/presale/current");
    Object.defineProperty(document, "referrer", { value: `${window.location.origin}${path}`, configurable: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const client = createTestQueryClient();
    const beforeFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(null, { status: 503 });
    try {
      await act(async () => root.render(withQueryClient(client,
        <HeaderExtrasProvider><HeaderBack /><SaleView detail={fixtureDetail("mrdn")} nowMs={FIXTURE_NOW} viewerEntry={null} /></HeaderExtrasProvider>,
      )));
      const back = container.querySelector("header a[data-page-return]");
      assert.equal(back?.textContent ?? null, label);
      assert.equal(back?.getAttribute("href") ?? null, href);
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
      globalThis.fetch = beforeFetch;
    }
  });
}
