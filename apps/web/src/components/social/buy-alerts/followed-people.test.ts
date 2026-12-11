import assert from "node:assert/strict";
import test from "node:test";

import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";

import { followedPeopleNow, forgetFollowedPeople, forgetFollowedPerson, setFollowedPeople, subscribeFollowedPeople } from "./followed-people.ts";

const MAYA = `0x${"a".repeat(64)}`;
const SAM = `0x${"b".repeat(64)}`;

type People = SocialFollowingWallets["people"];

const person = (wallet: string, actor: Record<string, unknown> = {}): People[number] => ({
  wallet,
  actor: {
    type: "account", callsign: "maya", display_name: "Maya", avatar_url: "https://img/maya.png",
    x_handle: null, verified: false, path: "/@maya", ...actor,
  },
} as People[number]);

const SAM_ACTOR = { callsign: "sam", display_name: "Sam", avatar_url: null, path: "/@sam" };

test("the read names each followed wallet", (t) => {
  t.after(forgetFollowedPeople);
  setFollowedPeople([person(MAYA)]);
  const maya = followedPeopleNow().get(MAYA);
  assert.equal(maya?.name, "Maya");
  assert.equal(maya?.avatar, "https://img/maya.png");
  assert.equal(followedPeopleNow().get(SAM), undefined, "a wallet the viewer does not follow is a stranger");
});

test("a person with no picture still gets a colour, so the phone draws their initial", (t) => {
  t.after(forgetFollowedPeople);
  setFollowedPeople([person(SAM, SAM_ACTOR)]);
  const sam = followedPeopleNow().get(SAM);
  assert.equal(sam?.avatar, null);
  assert.ok(sam?.tone, "a person always has a tone");
  setFollowedPeople([person(SAM, SAM_ACTOR)]);
  assert.equal(followedPeopleNow().get(SAM)?.tone, sam?.tone, "and keeps the same one");
});

test("unfollowing takes the name off the tape", (t) => {
  t.after(forgetFollowedPeople);
  setFollowedPeople([person(MAYA), person(SAM, SAM_ACTOR)]);
  setFollowedPeople([person(SAM, SAM_ACTOR)]);
  assert.deepEqual([...followedPeopleNow().keys()], [SAM], "the read is the whole list, so Maya is gone");
});

test("only a real change redraws what shows a name", (t) => {
  t.after(forgetFollowedPeople);
  let told = 0;
  t.after(subscribeFollowedPeople(() => { told += 1; }));

  setFollowedPeople([person(MAYA)]);
  assert.equal(told, 1, "the first read names somebody");
  const first = followedPeopleNow();
  setFollowedPeople([person(MAYA)]);
  assert.equal(told, 1, "the same answer again changes nothing");
  assert.equal(followedPeopleNow(), first, "and the map keeps its identity, so React redraws nothing");

  setFollowedPeople([person(MAYA, { display_name: "Maya Two" })]);
  assert.equal(told, 2, "a rename is a change");
  assert.equal(followedPeopleNow().get(MAYA)?.name, "Maya Two");

  forgetFollowedPeople();
  assert.equal(told, 3, "and so is signing out");
  assert.equal(followedPeopleNow().size, 0);
  forgetFollowedPeople();
  assert.equal(told, 3, "forgetting nobody tells nobody");
});

test("unfollowing takes the name off with the tap, before the next read answers", (t) => {
  t.after(forgetFollowedPeople);
  let told = 0;
  t.after(subscribeFollowedPeople(() => { told += 1; }));
  setFollowedPeople([person(MAYA), person(SAM, SAM_ACTOR)]);
  forgetFollowedPerson("maya");
  assert.deepEqual([...followedPeopleNow().keys()], [SAM]);
  assert.equal(told, 2, "the tape redraws at once");
  forgetFollowedPerson("nobody-here");
  assert.equal(told, 2, "an unfollow of somebody the tape never named changes nothing");
});

test("the switch off, or no account, leaves nobody named", (t) => {
  t.after(forgetFollowedPeople);
  setFollowedPeople([person(MAYA)]);
  forgetFollowedPeople();
  assert.equal(followedPeopleNow().size, 0);
  setFollowedPeople([]);
  assert.equal(followedPeopleNow().size, 0, "a viewer who follows nobody named is the same as nobody");
});
