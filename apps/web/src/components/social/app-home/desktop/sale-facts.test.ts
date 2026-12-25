import assert from "node:assert/strict";
import test from "node:test";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { saleFacts } from "./sale-facts.ts";

const detail = fixtureDetail("mrdn");
const [first, second] = detail.backers.top;

// Fails if a bigger or a newer stranger comes before a person the viewer follows, or the followed one shows twice.
test("the people the viewer follows come first, then the newest backers", () => {
  const hour = 3_600_000;
  const stranger = { ...second!, wallet: `0x${"ab".repeat(32)}`, account: null };
  const top = [{ ...first!, last_commit_ms: FIXTURE_NOW - 9 * hour }, { ...stranger, last_commit_ms: null }, { ...stranger, wallet: `0x${"cd".repeat(32)}`, last_commit_ms: FIXTURE_NOW - hour }];
  const followed = { account: first!.account!, commitment_usd: "15000", commitment_atoms: "15000000000", last_commit_ms: FIXTURE_NOW - 9 * hour, why: null };
  const { backers } = saleFacts({ ...detail, backers: { ...detail.backers, top } }, { following: [followed], mine: null } as never, FIXTURE_NOW);
  assert.deepEqual(backers!.map(({ name, followed: follows, amount, when }) => [name, follows, amount, when]), [
    ["Luca Romano", true, "$15K", "9h"],
    ["0xcdcd…cdcd", false, "$12.4K", "1h"],
    ["0xabab…abab", false, "$12.4K", ""],
  ]);
});

// Fails if the line starts at the first commit instead of at nothing, or an allowlist still shows after its public window opened.
test("the raise line runs from nothing to the raise now, and an allowlist opens to everyone on time", () => {
  const facts = (from_ms: number) => saleFacts({ ...detail, terms: { ...detail.terms!, public_buy: { from_ms, min_atoms: "1", hard_cap_from_ms: null } } }, null, FIXTURE_NOW);
  const { line } = facts(FIXTURE_NOW);
  assert.equal(line![0], 0);
  assert.equal(line!.at(-1), Number(detail.raise.points.at(-1)![1]));
  assert.deepEqual([facts(FIXTURE_NOW).openToAll, facts(FIXTURE_NOW + 1).openToAll], [true, false]);
});

// Fails if a lock on the backers' own coins that nobody read looks like coins paid at once.
test("the backers' own lock is named, unknown, or not there", () => {
  const yours = (buyer_vesting?: { cliff_ms: string; duration_ms: string } | null) => saleFacts({ ...detail, terms: { ...detail.terms!, buyer_vesting } }, null, FIXTURE_NOW).yours;
  assert.deepEqual([yours({ cliff_ms: "0", duration_ms: "15552000000" }), yours(), yours(null)], ["You vest 6 mo", "Your lock unknown", null]);
});
