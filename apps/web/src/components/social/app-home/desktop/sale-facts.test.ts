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

// Fails if an allowlist still shows after its public window opened.
test("an allowlist opens to everyone on time", () => {
  const opens = (from_ms: number) => saleFacts({ ...detail, terms: { ...detail.terms!, public_buy: { from_ms, min_atoms: "1", hard_cap_from_ms: null } } }, null, FIXTURE_NOW).openToAll;
  assert.deepEqual([opens(FIXTURE_NOW), opens(FIXTURE_NOW + 1)], [true, false]);
});

// Fails if a lock on the backers' own coins that nobody read looks like coins paid at once.
test("the backers' own lock is named, unknown, or none", () => {
  const yours = (buyer_vesting?: { cliff_ms: string; duration_ms: string } | null) => saleFacts({ ...detail, terms: { ...detail.terms!, buyer_vesting } }, null, FIXTURE_NOW).yours;
  assert.deepEqual([yours({ cliff_ms: "0", duration_ms: "15552000000" }), yours({ cliff_ms: "7776000000", duration_ms: "15552000000" }), yours(), yours(null)], ["Vest 6 mo", "Vest 6 mo, cliff 3 mo", "Lock unknown", "At launch"]);
});

// Fails if the website reads an API without the lock field as "unlocked".
test("a team lock the server does not send is unknown", () => {
  const recipients = detail.terms!.supply.recipients.map((recipient) => { const old = { ...recipient }; Reflect.deleteProperty(old, "lock"); return old; });
  const { team } = saleFacts({ ...detail, terms: { ...detail.terms!, supply: { ...detail.terms!.supply, recipients } } }, null, FIXTURE_NOW);
  assert.match(team!, /lock unknown$/);
});
