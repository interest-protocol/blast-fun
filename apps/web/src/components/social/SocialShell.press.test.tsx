import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { RouteLink } = await import("#web/components/blast-ui/NavigationLink.tsx");
const { coinsByIdsQuery } = await import("./coin-home/home-client.ts");
const { SocialRouteFeedback } = await import("./SocialShell");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
// Node resolves Link's Pages entry; the navigation handler is shared.
const linkRouter = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};

const TYPE = `0x${"0".repeat(62)}c9::moon::MOON`;
const SALE = `0x${"a".repeat(64)}`;
const HELD = `0x${"b".repeat(64)}`;
const moon = { symbol: "MOON", name: "Moonshot", address: TYPE, logo: null };

test("a press starts the one read its page asks for: a curve coin by type, a graduated or held presale by its sale, a raise none", async (t) => {
  const client = createTestQueryClient();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const fetch = t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}><RouterContext value={linkRouter}><PathnameContext value="/">
    <SocialRouteFeedback>
      <RouteLink href={`/coin/${encodeURIComponent(TYPE)}`} destinationCoin={moon} prefetch={false}>Curve</RouteLink>
      <RouteLink href={`/presale/${SALE}`} destinationCoin={{ ...moon, kind: "graduated" }} prefetch={false}>Graduated</RouteLink>
      <RouteLink href={`/presale/${SALE}`} destinationCoin={moon} prefetch={false}>Raising</RouteLink>
      <RouteLink href={`/coin/${encodeURIComponent(TYPE)}`} destinationCoin={{ ...moon, presaleId: HELD }} prefetch={false}>Held</RouteLink>
    </SocialRouteFeedback>
  </PathnameContext></RouterContext></AppRouterContext></QueryProvider>));
  const press = (name: string) => act(async () => [...host.querySelectorAll("a")].find((link) => link.textContent === name)!.click());
  const reads = () => fetch.mock.calls.filter(({ arguments: [input] }) => String(input).startsWith("/api/social/home/coins?")).length;

  await press("Raising");
  assert.equal(reads(), 0);
  await press("Curve");
  assert.equal(client.isFetching(coinsByIdsQuery([TYPE], "24h", undefined, "row")), 1);
  assert.equal(reads(), 1);
  await press("Graduated");
  assert.equal(client.isFetching(coinsByIdsQuery([SALE], "24h", 100, "row")), 1);
  assert.equal(reads(), 2);
  await press("Held");
  assert.equal(client.isFetching(coinsByIdsQuery([HELD], "24h", 100, "row")), 1);
  assert.equal(reads(), 3);
});
