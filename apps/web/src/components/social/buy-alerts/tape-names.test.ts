import assert from "node:assert/strict";
import test from "node:test";

import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import type { TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";

import {
  forgetFollowedName, forgetFollowedNames, forgetTapeNames, learnTapeNames, NAME_TTL_MS, setFollowedNames,
  subscribeTapeNameWants, subscribeTapeNames, tapeNamesNow, tapeNamesWanted, UNNAMED_TTL_MS, wantTapeName,
} from "./tape-names.ts";

const MAYA = `0x${"a".repeat(64)}`;
const SAM = `0x${"b".repeat(64)}`;
const STRANGER = `0x${"c".repeat(64)}`;
const NOW = 1_770_000_000_000;

type People = SocialFollowingWallets["people"];

const person = (wallet: string, actor: Record<string, unknown> = {}): People[number] => ({
  wallet,
  actor: {
    type: "account", callsign: "maya", display_name: "Maya", avatar_url: "https://img/maya.png",
    x_handle: null, verified: false, path: "/@maya", ...actor,
  },
} as People[number]);

const SAM_ACTOR = { callsign: "sam", display_name: "Sam", avatar_url: null, path: "/@sam" };
const profile = (callsign: string, avatarUrl: string | null = null): TraderProfile => ({ callsign, avatarUrl });

test("the followed read names each wallet by its callsign", (t) => {
  t.after(() => forgetTapeNames());
  setFollowedNames([person(MAYA)], NOW);
  const maya = tapeNamesNow().get(MAYA);
  assert.equal(maya?.name, "maya", "one person is one label, whoever is looking");
  assert.equal(maya?.avatar, "https://img/maya.png");
  assert.equal(tapeNamesNow().get(SAM), undefined, "a wallet no read has named is a stranger");
});

test("a lookup names a wallet the viewer does not follow", (t) => {
  t.after(() => forgetTapeNames());
  learnTapeNames(new Map([[STRANGER, profile("whale", "https://img/whale.png")]]), NOW);
  const whale = tapeNamesNow().get(STRANGER);
  assert.equal(whale?.name, "whale");
  assert.equal(whale?.avatar, "https://img/whale.png");
});

test("a person with no picture still gets a colour, so the phone draws their initial", (t) => {
  t.after(() => forgetTapeNames());
  setFollowedNames([person(SAM, SAM_ACTOR)], NOW);
  const sam = tapeNamesNow().get(SAM);
  assert.equal(sam?.avatar, null);
  assert.ok(sam?.tone, "a person always has a tone");
  learnTapeNames(new Map([[STRANGER, profile("sam")]]), NOW);
  assert.equal(tapeNamesNow().get(STRANGER)?.tone, sam?.tone, "and the same callsign always gets the same one");
});

test("the followed read is the whole list, so unfollowing drops that fill", (t) => {
  t.after(() => forgetTapeNames());
  setFollowedNames([person(MAYA), person(SAM, SAM_ACTOR)], NOW);
  setFollowedNames([person(SAM, SAM_ACTOR)], NOW);
  assert.deepEqual([...tapeNamesNow().keys()], [SAM], "Maya is no longer followed");
});

test("unfollowing a public account leaves them named, as they are for everyone else", (t) => {
  t.after(() => forgetTapeNames());
  learnTapeNames(new Map([[MAYA, profile("maya")]]), NOW);
  setFollowedNames([person(MAYA)], NOW);
  forgetFollowedName("maya", NOW);
  assert.equal(tapeNamesNow().get(MAYA)?.name, "maya", "the lookup names them whether the viewer follows them or not");
});

test("signing out keeps nobody, followed or looked up", (t) => {
  t.after(() => forgetTapeNames());
  learnTapeNames(new Map([[STRANGER, profile("whale")]]), NOW);
  setFollowedNames([person(MAYA)], NOW);
  forgetFollowedNames(NOW);
  assert.equal(tapeNamesNow().get(MAYA), undefined, "the viewer's own read is gone");
  assert.equal(tapeNamesNow().get(STRANGER)?.name, "whale", "a public name is not the viewer's to lose");
  forgetTapeNames(NOW);
  assert.equal(tapeNamesNow().size, 0, "switching account drops the lot");
});

test("only a real change redraws what shows a name", (t) => {
  t.after(() => forgetTapeNames());
  let told = 0;
  t.after(subscribeTapeNames(() => { told += 1; }));

  setFollowedNames([person(MAYA)], NOW);
  assert.equal(told, 1, "the first read names somebody");
  const first = tapeNamesNow();
  setFollowedNames([person(MAYA)], NOW);
  assert.equal(told, 1, "the same answer again changes nothing");
  assert.equal(tapeNamesNow(), first, "and the map keeps its identity, so React redraws nothing");

  setFollowedNames([person(MAYA, { callsign: "maya_two", path: "/@maya_two" })], NOW);
  assert.equal(told, 2, "a new callsign is a change");
  assert.equal(tapeNamesNow().get(MAYA)?.name, "maya_two");

  learnTapeNames(new Map([[MAYA, profile("maya_two")]]), NOW);
  assert.equal(told, 2, "a lookup under a wallet the followed read already names shows nothing new");

  forgetFollowedNames(NOW);
  assert.equal(told, 3, "and signing out is a change");
  forgetFollowedNames(NOW);
  assert.equal(told, 3, "forgetting nobody tells nobody");
});

test("the tape asks about a wallet once, not once per fill", (t) => {
  t.after(() => forgetTapeNames());
  wantTapeName(STRANGER, NOW, NOW);
  wantTapeName(STRANGER, NOW + 500, NOW + 500);
  assert.deepEqual(tapeNamesWanted(NOW + 500).map(({ address }) => address), [STRANGER]);

  learnTapeNames(new Map([[STRANGER, profile("whale")]]), NOW + 600);
  wantTapeName(STRANGER, NOW + 1000, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), [], "a named wallet is not asked about again");

  const stale = NOW + 600 + NAME_TTL_MS + 1;
  wantTapeName(STRANGER, stale, stale);
  assert.deepEqual(tapeNamesWanted(stale).map(({ address }) => address), [STRANGER],
    "until the answer is old enough that going private would have reached us");
});

test("a wallet nothing names is remembered too, and re-asked sooner", (t) => {
  t.after(() => forgetTapeNames());
  learnTapeNames(new Map([[STRANGER, null]]), NOW);
  assert.equal(tapeNamesNow().get(STRANGER), undefined, "it keeps its short address");
  wantTapeName(STRANGER, NOW + 1000, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), [], "and the tape does not ask on every fill of theirs");

  wantTapeName(STRANGER, NOW + UNNAMED_TTL_MS + 1, NOW + UNNAMED_TTL_MS + 1);
  assert.deepEqual(tapeNamesWanted(NOW + UNNAMED_TTL_MS + 1).map(({ address }) => address), [STRANGER],
    "a wallet linked to an account since then is picked up");
});

test("a followed wallet is never looked up: that read already named them", (t) => {
  t.after(() => forgetTapeNames());
  setFollowedNames([person(MAYA)], NOW);
  wantTapeName(MAYA, NOW, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), []);
});

test("the lookup takes the oldest fills first, four at a time", (t) => {
  t.after(() => forgetTapeNames());
  const wallets = ["1", "2", "3", "4", "5"].map((digit) => `0x${digit.repeat(64)}`);
  // Each fill a second older than the one before, so the first wallet named here is the newest.
  for (const [at, wallet] of wallets.entries()) wantTapeName(wallet, NOW - at * 1000, NOW);
  const asked = tapeNamesWanted(NOW).map(({ address }) => address);
  assert.deepEqual(asked, [...wallets].reverse().slice(0, 4), "the endpoint takes four wallets a call, oldest fill first");

  assert.deepEqual(tapeNamesWanted(NOW + 90_000), [], "a fill long gone is not worth a name any more");
});

test("a fill timed ahead of this clock is asked about at now, which the lookup accepts", (t) => {
  t.after(() => forgetTapeNames());
  wantTapeName(STRANGER, NOW + 5_000, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [{ address: STRANGER, timestampMs: NOW }]);
});

test("a wallet on screen with no name tells the lookup at once", (t) => {
  t.after(() => forgetTapeNames());
  let told = 0;
  t.after(subscribeTapeNameWants(() => { told += 1; }));
  wantTapeName(STRANGER, NOW, NOW);
  assert.equal(told, 1, "so the name lands while that fill is still up");
  wantTapeName(STRANGER, NOW + 100, NOW + 100);
  assert.equal(told, 1, "a second fill of theirs is already asked for");
  learnTapeNames(new Map([[STRANGER, profile("whale")]]), NOW + 200);
  wantTapeName(STRANGER, NOW + 300, NOW + 300);
  assert.equal(told, 1, "and once named there is nothing to ask");
});
