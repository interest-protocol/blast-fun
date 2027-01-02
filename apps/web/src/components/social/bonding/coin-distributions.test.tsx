import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { useCoinLinks } from "./coin-linked-holders.ts";
import { HoldersMapSwitch } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { linkedMaps } from "#web/components/blast-ui/blocks/coin/linked-maps-code.ts";

await linkedMaps.load();

installTestDom();
const units = { symbol: "FROGGY", decimals: 6 };

test("opening two presale maps shares one distribution read despite a missing links pool", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { confirmedNameQuery } = await import("#web/components/blast-ui/blocks/leaderboard/name-query.ts");
  const fixture = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/distributions.fixture.json", import.meta.url), "utf8"));
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  for (const { address } of [...fixture.sources, ...fixture.positions]) client.setQueryData(confirmedNameQuery(address).queryKey, null);
  const urls: string[] = [];
  const waits = t.mock.method(AbortSignal, "timeout");
  t.mock.method(globalThis, "fetch", async (input: string) => {
    urls.push(String(input));
    if (String(input).endsWith("/links")) return Response.json({ error: { code: "not_found", message: "No pool." } }, { status: 404 });
    if (String(input).endsWith("/distributions")) return Response.json(fixture);
    return Response.json({}, { status: 503 });
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  function Screen({ shown }: { shown: boolean }) {
    const read = useCoinLinks(fixture.coin, null, shown, null, shown);
    return <HoldersMapSwitch view={shown ? "map" : "list"} onView={() => {}} units={units} read={read}>List</HoldersMapSwitch>;
  }
  await act(async () => root.render(withQueryClient(client, <Screen shown={false} />)));
  assert.equal(urls.length, 0);
  await act(async () => root.render(withQueryClient(client, <><Screen shown /><Screen shown /></>)));
  await waitFor(() => host.querySelectorAll('select[aria-label="Recipient"]').length === 2, "independent samples", 3000);
  assert.equal(urls.filter(u => u.endsWith("/distributions")).length, 1);
  assert.equal(urls.filter(u => u.endsWith("/links")).length, 1);
  assert.deepEqual(waits.mock.calls.map(call => call.arguments[0]).sort((a, b) => b - a), [9_000, 9_000, 3_000], "the two reads outwait the relay, the status beside a refusal does not");
  assert.match(host.textContent!, /Aggregator partner fee/);
});

test("a group stays open after a look at another tab while the distribution sample is still on its way", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const fixture = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/links.fixture.json", import.meta.url), "utf8"));
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  t.mock.method(globalThis, "fetch", (input: string) => {
    if (String(input).endsWith("/links")) return Promise.resolve(Response.json(fixture));
    if (String(input).endsWith("/distributions")) return new Promise(() => {});
    return Promise.resolve(Response.json({}, { status: 503 }));
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  function Screen({ shown }: { shown: boolean }) {
    const read = useCoinLinks(fixture.coin, null, shown, null, shown);
    return <HoldersMapSwitch view="map" onView={() => {}} units={units} read={read}>List</HoldersMapSwitch>;
  }
  const show = (shown: boolean) => act(async () => root.render(withQueryClient(client, <Screen shown={shown} />)));
  const diagram = () => host.querySelector('[aria-label="Wallet connections by layer"]');
  await show(true);
  await waitFor(() => Boolean(host.querySelector('[aria-label^="Group 1,"]')), "the map", 3000);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Group 1,"]')!.click());
  const open = diagram();
  assert.ok(open);
  // Hidden for React too, so an open wallet stops reading payments and balances.
  const hidden = () => Boolean(diagram()?.closest('[style*="display: none"]'));
  assert.equal(hidden(), false);
  await show(false);
  assert.equal(hidden(), true);
  await show(true);
  assert.equal(hidden(), false);
  assert.equal(diagram(), open);
});
