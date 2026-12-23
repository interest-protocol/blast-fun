import assert from "node:assert/strict";
import test from "node:test";
import { loadTradeDetails, loadTraderProfiles } from "./trader-profiles.ts";
import { traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";
const trader = { address: `0x${"a".repeat(64)}`, timestampMs: 10 };
const key = traderProfileKey(trader);
test("profile reads accept exact keys, omit credentials and never cache", async () => {
  const request: typeof fetch = async (_url, init) => {
    assert.equal(init?.credentials, "omit"); assert.equal(init?.cache, "no-store");
    return Response.json({ [key]: { callsign: "alice", avatarUrl: null } });
  };
  assert.deepEqual(await loadTraderProfiles([trader], new AbortController().signal, request), { [key]: { callsign: "alice", avatarUrl: null } });
});
test("profile errors and invalid or mismatched responses reject for neutral fallback", async () => {
  for (const response of [new Response(null, { status: 503 }), Response.json({}), Response.json({ [key]: { callsign: "!", avatarUrl: null } }), Response.json({ wrong: null })]) {
    await assert.rejects(loadTraderProfiles([trader], new AbortController().signal, async () => response));
  }
});

test("two fills at the same instant share identity but use their own event cursor, even when unnamed", async () => {
  const first = { ...trader, position: "12:1:0:0" };
  const second = { ...trader, position: "12:1:1:0" };
  const gain = { costAtoms: "100", proceedsAtoms: "300" };
  const loss = { costAtoms: "100", proceedsAtoms: "70" };
  const details = { profiles: { [key]: null }, sellReturns: { [first.position]: gain, [second.position]: loss } };
  const signal = new AbortController().signal;
  assert.deepEqual(await loadTradeDetails([first, second], signal, async () => Response.json(details)), details);
  await assert.rejects(loadTradeDetails([first], signal, async () => Response.json(details)), /Unexpected sell return/);
});

test("a server that rejects the cursor still supplies the identity, without a return", async () => {
  const requests: unknown[] = [];
  const sell = { ...trader, position: "10:2:0:0" };
  const profiles = { [key]: { callsign: "alice", avatarUrl: null } };
  const request: typeof fetch = async (input) => {
    requests.push(JSON.parse(new URL(String(input), "https://blast.fun").searchParams.get("traders")!));
    return requests.length === 1 ? new Response(null, { status: 400 }) : Response.json(profiles);
  };
  assert.deepEqual(await loadTradeDetails([sell], new AbortController().signal, request), { profiles, sellReturns: {} });
  assert.deepEqual(requests, [[sell], [trader]]);
});
