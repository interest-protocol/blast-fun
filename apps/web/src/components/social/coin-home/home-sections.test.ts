import assert from "node:assert/strict";
import test from "node:test";

import {
  HOME_SECTIONS_DEFAULT,
  homeSectionsCookieLine,
  homeSectionsCookieValue,
  isDefaultHomeSections,
  moveHomeSection,
  parseHomeSections,
  placeHomeSection,
  serializeHomeSections,
  setHomeSectionShown,
  shownHomeSections,
} from "./home-sections.ts";

test("the cookie round-trips: order with hidden marked; unknown keys dropped; missing sections appended; malformed is the default", () => {
  assert.equal(parseHomeSections(null), HOME_SECTIONS_DEFAULT);
  assert.equal(parseHomeSections(""), HOME_SECTIONS_DEFAULT);
  assert.deepEqual(parseHomeSections("traders.coins").order, ["traders", "coins", "posts"], "saved order is preserved");
  const prefs = parseHomeSections("traders.-posts.coins");
  assert.deepEqual(prefs, { order: ["traders", "posts", "coins"], hidden: ["posts"] });
  assert.equal(serializeHomeSections(prefs), "traders.-posts.coins");
  assert.deepEqual(parseHomeSections("coins.coins.-coins.top.;drop"), HOME_SECTIONS_DEFAULT);
  assert.deepEqual(parseHomeSections("-coins.-traders.-posts").hidden, ["coins", "posts", "traders"]);
  assert.equal(serializeHomeSections(HOME_SECTIONS_DEFAULT), "");
  assert.ok(isDefaultHomeSections(parseHomeSections("posts.coins")) === false);
});

test("a cookie saved with the retired Presales or Bonding Curves section loads cleanly: both drop out, the rest keep their order", () => {
  assert.equal(parseHomeSections("coins.presales.posts"), HOME_SECTIONS_DEFAULT, "the old default order is today's default");
  assert.equal(parseHomeSections("coins.bonding.posts.traders"), HOME_SECTIONS_DEFAULT);
  assert.equal(parseHomeSections("-bonding"), HOME_SECTIONS_DEFAULT, "a hidden Bonding Curves leaves nothing hidden");
  assert.deepEqual(parseHomeSections("traders.-bonding.-presales.coins.-posts"), { order: ["traders", "coins", "posts"], hidden: ["posts"] });
  assert.equal(serializeHomeSections(parseHomeSections("bonding.traders.coins.posts")), "traders.coins.posts", "the next write forgets Bonding Curves");
});

test("moves walk among the sections showing, hidden ones keep their place, the ends move nothing", () => {
  const prefs = parseHomeSections("coins.-traders.posts");
  assert.equal(moveHomeSection(prefs, "coins", -1), prefs);
  assert.equal(moveHomeSection(prefs, "posts", 1), prefs);
  const down = moveHomeSection(prefs, "coins", 1);
  assert.deepEqual(down, { order: ["posts", "traders", "coins"], hidden: ["traders"] });
  assert.deepEqual(shownHomeSections(down), ["posts", "coins"]);
  assert.equal(moveHomeSection(prefs, "traders", 1), prefs);
  assert.deepEqual(placeHomeSection(HOME_SECTIONS_DEFAULT, "posts", 0).order, ["posts", "coins", "traders"]);
  assert.deepEqual(placeHomeSection(HOME_SECTIONS_DEFAULT, "coins", 99).order, ["posts", "traders", "coins"]);
  assert.equal(placeHomeSection(HOME_SECTIONS_DEFAULT, "coins", 0), HOME_SECTIONS_DEFAULT);
});

test("hiding and showing: the same object when nothing changes; every section may be hidden", () => {
  const hidden = setHomeSectionShown(HOME_SECTIONS_DEFAULT, "posts", false);
  assert.deepEqual(hidden.hidden, ["posts"]);
  assert.equal(setHomeSectionShown(hidden, "posts", false), hidden);
  assert.equal(setHomeSectionShown(hidden, "posts", true), HOME_SECTIONS_DEFAULT);
  const none = parseHomeSections("-coins.-posts.-traders");
  assert.deepEqual(shownHomeSections(none), []);
  assert.equal(serializeHomeSections(none), "-coins.-posts.-traders");
});

test("the cookie line and its reading", () => {
  const prefs = parseHomeSections("traders.-posts.coins");
  assert.equal(homeSectionsCookieLine(prefs, true), "blast.home=traders.-posts.coins; Max-Age=31536000; Path=/; SameSite=Lax; Secure");
  assert.equal(homeSectionsCookieLine(HOME_SECTIONS_DEFAULT, false), "blast.home=; Max-Age=0; Path=/; SameSite=Lax");
  assert.equal(homeSectionsCookieValue("a=1; blast.home=traders.-posts.coins; b=2"), "traders.-posts.coins");
  assert.equal(homeSectionsCookieValue("a=1; blast.homer=x"), null);
  assert.equal(homeSectionsCookieValue(""), null);
});
