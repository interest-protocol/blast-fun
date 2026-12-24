import assert from "node:assert/strict";
import test from "node:test";

import type { SocialPresaleViewerResponse } from "@blast/core/web/contracts/presales.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";

import { committedAtoms, recordLandedBuy, withLandedBuys } from "./landed-buys.ts";

const SALE = `0x${"5a".repeat(32)}`;
const OTHER = `0x${"5b".repeat(32)}`;
const nobody = { following: [], following_total_usd: null, following_total_atoms: "0" };
/** What the server says: 30 over all the trader's wallets, 20 of it from the one they pay with. */
const read = (total = "30", wallet = "20"): SocialPresaleViewerResponse => ({ rows: null, presales: {
  [SALE]: { ...nobody, mine: { commitment_usd: "30.00", commitment_atoms: total, commits: [], claimed: false, refund_usd: null, refund_atoms: "0", claim_wallet_commitment_atoms: wallet, claim_wallet_participated: true } },
  [OTHER]: { ...nobody, mine: null },
} });
const has = (response: SocialPresaleViewerResponse, id = SALE) => {
  const mine = response.presales[id]!.mine;
  return mine && [mine.commitment_atoms, mine.claim_wallet_commitment_atoms, mine.commitment_usd];
};

test("a buy that went in counts for the page and every window at once, and once only when the server has it too", (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const client = createTestQueryClient();
  const page = queryKeys.me.presaleViewer([OTHER, SALE]);
  const form = queryKeys.me.presaleViewer([SALE]);
  client.setQueryData(page, read());
  client.setQueryData(form, read());
  assert.equal(committedAtoms(client, SALE), "30");

  recordLandedBuy(client, SALE, 30n + 5n);
  for (const key of [page, form]) assert.deepEqual(has(client.getQueryData(key)!), ["35", "25", null], "the wallet that paid has it, and its old dollars are not repeated");
  assert.equal(has(client.getQueryData(page)!, OTHER), null, "no other presale moves");

  assert.deepEqual(has(withLandedBuys(client, read())), ["35", "25", null], "a read from before the buy is raised as well");
  assert.deepEqual(has(withLandedBuys(client, read("35", "25"))), ["35", "25", "30.00"], "the server caught up: its own figures");
  now += 120_000;
  assert.deepEqual(has(withLandedBuys(client, read())), ["30", "20", "30.00"], "after two minutes the server is right");
  client.clear();
});

test("the first buy in a sale has a figure before the server knows the trader is in it", () => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.me.presaleViewer([OTHER]), read());
  recordLandedBuy(client, OTHER, 7n);
  assert.deepEqual(has(client.getQueryData(queryKeys.me.presaleViewer([OTHER]))!, OTHER), ["7", "7", null]);
  client.clear();
});
