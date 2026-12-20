import { uniqueReceipts } from "#web/components/social/profile/wallet-trades.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryRefusal } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { WalletHistory } from "./WalletHistory.tsx";

test("a hidden market takes precedence over an earlier successful wallet response", async () => {
  const client = createTestQueryClient();
  const address = "0x" + "1".repeat(64);
  const queryKey = queryKeys.wallets.read(address, "trades");
  const cached = { pages: [{ trades: [], next: "older" }], pageParams: [null] };
  client.setQueryData(queryKey, cached);
  await assert.rejects(client.fetchQuery({
    queryKey, staleTime: 0,
    queryFn: async () => { throw new QueryRefusal("not_found", { httpStatus: 404 }); },
  }));
  assert.deepEqual(client.getQueryData(queryKey), cached);
  const page = renderToStaticMarkup(withQueryClient(client, <WalletHistory address={address} />));
  assert.match(page, /Trade history unavailable/);
  assert.doesNotMatch(page, /Older trades|No indexed/);
  client.clear();
});

test("older swap pages cannot repeat a receipt already shown", () => {
  const address = "0x" + "1".repeat(64);
  const input = { coin_type: address + "::a::A", atoms: "100" };
  const trade = { payer: address, recipient: address, input, output: input, digest: "A".repeat(44),
    checkpoint: 17, timestamp: "2026-01-01T00:00:00.000Z", net_gas_mist: "1" };
  const first = { address, scope: "single_router_receipts" as const, trades: [trade], skipped: 0, next: null };
  const older = { ...trade, digest: "B".repeat(44) };
  assert.deepEqual(uniqueReceipts([first, { ...first, trades: [] }, { ...first, trades: [trade, older] }]), [trade, older]);
});
