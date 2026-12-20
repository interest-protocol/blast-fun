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
