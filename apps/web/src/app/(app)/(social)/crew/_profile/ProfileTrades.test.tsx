import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { ProfileTrades } from "./ProfileTrades.tsx";
import { PENDING_WALLETS } from "./use-profile-wallets.ts";

test("hiding amounts takes away the trades the browser already holds", () => {
  const client = createTestQueryClient();
  const address = "0x" + "a".repeat(64);
  const fill = { id: "1", kind: "trade_buy", digest: "B".repeat(44), timestamp_ms: "1000", coin_type: address + "::kite::KITE", symbol: "KITE", coin_atoms: "10",
    decimals: 0, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "1000000000", usd_value: "456.78", venue: null, settlement: "wallet" };
  client.setQueryData([...queryKeys.wallets.read(address, "trades"), "merged"], { pages: [[{ address, rows: [{ fill, wallet: address }], next: null }]], pageParams: [null] });
  const wallets = { ...PENDING_WALLETS, pending: false, addresses: [address], scope: [address] };
  const render = (hidden: boolean) => renderToStaticMarkup(withQueryClient(client, <ProfileTrades hidden={hidden} nowMs={2000} wallets={wallets} />));
  assert.match(render(false), /KITE.*456\.78/s);
  assert.match(render(true), /Amounts hidden/);
  assert.doesNotMatch(render(true), /KITE|456\.78/);
  client.clear();
});
