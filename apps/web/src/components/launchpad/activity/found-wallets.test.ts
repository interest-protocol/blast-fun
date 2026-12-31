import assert from "node:assert/strict";
import test from "node:test";
import { findWallets, partOfAddress } from "./found-wallets.ts";

const wallet = (n: number) => "0x" + String(n).repeat(64);
const shown: Readonly<Record<string, readonly string[]>> = { nova: [wallet(1)], nova_k: [wallet(2)], supernova: [wallet(3), wallet(4)] };
const search = { search: async (term: string) => ({ people: Object.keys(shown).filter(name => name.includes(term)).map(callsign => ({ callsign })) }) } as unknown as Parameters<typeof findWallets>[1];
const find = (term: string) => findWallets(term, search, new AbortController().signal);

test("an address, a whole name and part of one each find their wallets", async t => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const callsign = new URL(url, "https://blast.test").searchParams.get("callsign")!;
    return Response.json({ asOfMs: 1, checkpoint: "1", wallets: [], trades: [], next: null, accountWallets: shown[callsign] });
  });
  assert.deepEqual(await find(wallet(7).toUpperCase().replace("0X", "0x")), [wallet(7)]);
  assert.deepEqual(await find("@Nova"), [wallet(1)], "the whole name is one person");
  assert.deepEqual(await find("nov"), [wallet(1), wallet(2), wallet(3), wallet(4)]);
  assert.deepEqual(await find("zz"), []);
  assert.deepEqual(await find("0x61"), []);
});

test("letters an address could have are looked for in the rows as well", () => {
  assert.ok(partOfAddress("0x615d") && partOfAddress("fffb") && partOfAddress("0x615d…fffb"));
  assert.ok(!partOfAddress("nova") && !partOfAddress("0xnova"));
});
