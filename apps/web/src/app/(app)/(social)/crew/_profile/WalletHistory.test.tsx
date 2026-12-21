import { routedWindow, uniqueReceipts } from "#web/components/social/profile/wallet-trades.ts";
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
  assert.doesNotMatch(page, /Older trades|No indexed|data-empty-state/);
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

test("route coverage follows the cursor across empty pages, overlaps and the exclusive lower bound", () => {
  const address = "0x" + "1".repeat(64);
  const coin = { coin_type: address + "::a::A", atoms: "1" };
  const time = Date.UTC(2026, 1, 10);
  const row = { payer: address, recipient: "0x" + "0".repeat(64), input: coin, output: coin, digest: "A".repeat(44),
    checkpoint: 17, timestamp: new Date(time).toISOString(), net_gas_mist: "1" };
  const first = { address, scope: "single_router_receipts" as const, trades: [row], skipped: 0, next: "a" };
  const empty = { ...first, trades: [], skipped: 25, next: "b" };
  const older = { ...row, timestamp: new Date(time - 1).toISOString(), digest: "B".repeat(44) };
  const pages = [first, empty, { ...first, trades: [row, older], next: "c" }];
  assert.equal(routedWindow([first, empty], time - 1).more, true);
  assert.deepEqual(routedWindow(pages, time - 1, time, "17"), {
    trades: [row], skipped: 26, unknown: 0, extra: 0, external: 1, checked: 28, outside: 1, stalled: false, reachedStart: true, more: false,
  });
  assert.equal(routedWindow(pages, null, time, "16").trades.length, 0);
  assert.equal(routedWindow(pages, null, time - 1).trades.length, 1);
  assert.equal(routedWindow([...pages, first]).stalled, true);
  assert.equal(routedWindow([...pages, first]).more, false);
  assert.equal(routedWindow([{ ...first, trades: [{ ...row, recipient: address }] }]).external, 0);
});

test("an empty page with a cursor is not a finished history", () => {
  const client = createTestQueryClient();
  const address = "0x" + "1".repeat(64);
  const queryKey = queryKeys.wallets.read(address, "trades");
  const render = (next: string | null) => {
    client.setQueryData(queryKey, { pages: [{ trades: [], next }], pageParams: [null] });
    return renderToStaticMarkup(withQueryClient(client, <WalletHistory address={address} />));
  };
  assert.match(render("older"), /No matches yet/);
  const settled = render(null);
  assert.match(settled, /data-empty-state=.*?<svg.*?No Blast trades this period/s);
  assert.doesNotMatch(settled, /Older trades/);
  client.clear();
});
