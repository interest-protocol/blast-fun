import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { useCoinLinks } from "./coin-linked-holders.ts";
import { HoldersMapSwitch } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";

installTestDom();
const units = { symbol: "FROGGY", decimals: 6 };

test("opening two presale maps shares one distribution read despite a missing links pool", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { confirmedNameQuery } = await import("#web/components/blast-ui/blocks/leaderboard/name-query.ts");
  const fixture = JSON.parse(readFileSync(new URL(import.meta.resolve("@blast/core/modules/launchpad-contract/distributions.fixture.json")), "utf8"));
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  for (const { address } of [...fixture.sources, ...fixture.positions]) client.setQueryData(confirmedNameQuery(address).queryKey, null);
  const urls: string[] = [];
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
  assert.match(host.textContent!, /Aggregator partner fee/);
});
