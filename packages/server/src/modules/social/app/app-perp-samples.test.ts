import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { fromBase64 } from "@mysten/sui/utils";

import { tradeEnd } from "@blast/core/modules/sponsor/app-contracts.ts";
import { evaluateAppPerp } from "@blast/core/modules/sponsor/app-perps.ts";

type Case = Readonly<{ name: string; check: string; to_approve: Readonly<{ bytes: string; address: string }> }>;
type Sample = Readonly<{ screen: { pay?: { most_atoms: string } | null }; good: readonly Case[]; refuse: readonly Case[] }>;

const FOLDER = new URL("../../../../test/fixtures/modules/social/app-samples/", import.meta.url);
const EXECUTOR = `0x${"e7".repeat(32)}`;
const files = ["", "parchment/"].flatMap((folder) => readdirSync(new URL(folder || ".", FOLDER)).filter((name) => /^sui-(?:aftermath|parchment)-.*\.json$/.test(name)).map((name) => `${folder}${name}`));

/** What only the phone can compare, because it holds the screen: amounts, and which market, position and orders the person meant. */
const PHONES = new Set([
  "account", "cancel_orders", "cancel_tickets", "chain", "client_number", "end_session", "exec_fee", "expiry", "fee_payer", "leverage", "margin", "order", "order_type", "position", "price",
  "receive_amount", "reduce_only", "sender", "share", "side", "size", "stop_hash", "ticket",
]);
const PHONES_TOO = new Set(["another market", "more leaves the wallet", "a stop that comes too late", "the request goes in twice"]);

let seen = 0;
for (const file of files) {
  const { screen, good, refuse } = JSON.parse(readFileSync(new URL(file, FOLDER), "utf8")) as Partial<Sample>;
  // A few files hold only values, such as the hash of a stop.
  if (!good?.[0]?.to_approve?.bytes) continue;
  seen += 1;
  test(`${file}: Blast pays for what the app builds, and for nothing that spends another way`, () => {
    const pays = BigInt(screen?.pay?.most_atoms ?? 0);
    const allowed = ({ to_approve }: Case) => {
      const { kind } = bcs.TransactionData.parse(fromBase64(to_approve.bytes)).V1!;
      const end = tradeEnd(kind, 2);
      return end !== null && evaluateAppPerp({
        kind: { $kind: "ProgrammableTransaction", ProgrammableTransaction: end.rest }, sender: good[0]!.to_approve.address, contractsVersion: 2, venue: file.startsWith("parchment") ? "parchment" : "aftermath", pays, executor: EXECUTOR,
      }).allowed;
    };
    for (const each of good) assert.equal(allowed(each), true, each.name);
    for (const each of refuse!) if (!PHONES.has(each.check) && !PHONES_TOO.has(each.name)) assert.equal(allowed(each), false, `${each.check}: ${each.name}`);
  });
}

test("every perps sample was read", () => assert.ok(seen >= 25, String(seen)));
