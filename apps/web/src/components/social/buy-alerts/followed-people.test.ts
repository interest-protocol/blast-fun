import assert from "node:assert/strict";
import test from "node:test";

import type { SocialBuyAlert } from "@blast/core/modules/social/contracts/buy-alerts.ts";

import { followedPeopleNow, forgetFollowedPeople, rememberFollowedPerson } from "./followed-people.ts";

const MAYA = `0x${"a".repeat(64)}`;
const SAM = `0x${"b".repeat(64)}`;

const card = (wallet: string, actor: Record<string, unknown>) => ({
  activity_id: "43:1:0:0",
  wallet,
  actor: { callsign: "maya", display_name: "Maya", avatar_url: "https://img/maya.png", path: "/maya", ...actor },
} as unknown as SocialBuyAlert);

test("a card puts a name and a face to the buying wallet", (t) => {
  forgetFollowedPeople();
  t.after(forgetFollowedPeople);
  rememberFollowedPerson(card(MAYA, {}));
  assert.deepEqual(followedPeopleNow().get(MAYA), { name: "Maya", avatar: "https://img/maya.png" });
  assert.equal(followedPeopleNow().get(SAM), undefined, "a wallet no card has named is still a stranger");
});

test("the map is a new one for every change, so what shows a name redraws", (t) => {
  forgetFollowedPeople();
  t.after(forgetFollowedPeople);
  rememberFollowedPerson(card(MAYA, {}));
  const first = followedPeopleNow();
  rememberFollowedPerson(card(MAYA, {}));
  assert.equal(followedPeopleNow(), first, "the same card again changes nothing");
  rememberFollowedPerson(card(SAM, { callsign: "sam", display_name: "Sam", avatar_url: null }));
  assert.notEqual(followedPeopleNow(), first, "a second person is a change");
  assert.deepEqual(followedPeopleNow().get(SAM), { name: "Sam", avatar: null });
});

test("a renamed person takes their new name", (t) => {
  forgetFollowedPeople();
  t.after(forgetFollowedPeople);
  rememberFollowedPerson(card(MAYA, {}));
  rememberFollowedPerson(card(MAYA, { display_name: "Maya Two", avatar_url: null }));
  assert.deepEqual(followedPeopleNow().get(MAYA), { name: "Maya Two", avatar: null });
});

test("signing out leaves nobody behind for the next viewer", () => {
  forgetFollowedPeople();
  rememberFollowedPerson(card(MAYA, {}));
  forgetFollowedPeople();
  assert.equal(followedPeopleNow().size, 0);
});
