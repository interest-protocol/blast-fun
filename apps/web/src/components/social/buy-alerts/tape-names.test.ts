import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import type { TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";

import {
  ANSWER_CEILING_MS, ANSWER_TTL_MS, expireTapeNames, failTapeName, forgetFollowedName, forgetFollowedNames, forgetTapeNames,
  learnTapeName, refuseTapeName, setFollowedNames, setTapeNamesEnabled, subscribeTapeNames,
  subscribeTapeNameWants, tapeNamesNow, tapeNamesWanted, wantTapeName,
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
const wallet = (digit: string) => `0x${digit.repeat(64)}`;

/** Every test starts as a fresh tab with the switch on, and leaves nothing behind. */
function naming(t: TestContext) {
  forgetTapeNames();
  setTapeNamesEnabled(true);
  t.after(() => forgetTapeNames());
}

test("the followed read names each wallet by its callsign", (t) => {
  naming(t);
  setFollowedNames([person(MAYA)]);
  const maya = tapeNamesNow().get(MAYA);
  assert.equal(maya?.callsign, "maya", "one person is one label, whoever is looking");
  assert.equal(maya?.avatar, "https://img/maya.png");
  assert.equal(tapeNamesNow().get(SAM), undefined, "a wallet no read has named is a stranger");
});

test("a read names a wallet the viewer does not follow", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale", "https://img/whale.png"), NOW);
  const whale = tapeNamesNow().get(STRANGER);
  assert.equal(whale?.callsign, "whale");
  assert.equal(whale?.avatar, "https://img/whale.png");
});

test("a person with no picture still gets a colour, so the phone draws their initial", (t) => {
  naming(t);
  setFollowedNames([person(SAM, SAM_ACTOR)]);
  const sam = tapeNamesNow().get(SAM);
  assert.equal(sam?.avatar, null);
  assert.ok(sam?.tone, "a person always has a tone");
  learnTapeName(STRANGER, profile("sam"), NOW);
  assert.equal(tapeNamesNow().get(STRANGER)?.tone, sam?.tone, "and the same callsign always gets the same one");
});

test("the followed read is the whole list, so unfollowing drops that fill", (t) => {
  naming(t);
  setFollowedNames([person(MAYA), person(SAM, SAM_ACTOR)]);
  setFollowedNames([person(SAM, SAM_ACTOR)]);
  assert.deepEqual([...tapeNamesNow().keys()], [SAM], "Maya is no longer followed");
});

test("unfollowing a public account leaves them named, as they are for everyone else", (t) => {
  naming(t);
  learnTapeName(MAYA, profile("maya"), NOW);
  setFollowedNames([person(MAYA)]);
  forgetFollowedName("maya");
  assert.equal(tapeNamesNow().get(MAYA)?.callsign, "maya", "a read names them whether the viewer follows them or not");
});

test("signing out drops the viewer's own read and keeps nobody else's name", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale"), NOW);
  setFollowedNames([person(MAYA)]);
  forgetFollowedNames();
  assert.equal(tapeNamesNow().get(MAYA), undefined, "the viewer's own read is gone");
  assert.equal(tapeNamesNow().get(STRANGER)?.callsign, "whale", "a public name is not the viewer's to lose, so it is not re-read");
});

test("a fresh tab tells whoever is watching that it knows nobody", (t) => {
  naming(t);
  let told = 0;
  t.after(subscribeTapeNames(() => { told += 1; }));
  learnTapeName(STRANGER, profile("whale"), NOW);
  assert.equal(told, 1);
  forgetTapeNames();
  assert.equal(told, 2, "so a mounted tape drops the names with the switch, not at its next redraw");
  assert.equal(tapeNamesNow().size, 0);
});

test("only a real change redraws what shows a name", (t) => {
  naming(t);
  let told = 0;
  t.after(subscribeTapeNames(() => { told += 1; }));

  setFollowedNames([person(MAYA)]);
  assert.equal(told, 1, "the first read names somebody");
  const first = tapeNamesNow();
  setFollowedNames([person(MAYA)]);
  assert.equal(told, 1, "the same answer again changes nothing");
  assert.equal(tapeNamesNow(), first, "and the map keeps its identity, so React redraws nothing");

  setFollowedNames([person(MAYA, { callsign: "maya_two", path: "/@maya_two" })]);
  assert.equal(told, 2, "a new callsign is a change");
  assert.equal(tapeNamesNow().get(MAYA)?.callsign, "maya_two");

  learnTapeName(MAYA, profile("maya_two"), NOW);
  assert.equal(told, 2, "a read under a wallet the followed read already names shows nothing new");

  forgetFollowedNames();
  assert.equal(told, 3, "and signing out is a change");
  forgetFollowedNames();
  assert.equal(told, 3, "forgetting nobody tells nobody");
});

test("the tape asks about a wallet once, not once per fill", (t) => {
  naming(t);
  wantTapeName(STRANGER, NOW, NOW);
  wantTapeName(STRANGER, NOW + 500, NOW + 500);
  assert.deepEqual(tapeNamesWanted(NOW + 500).map(({ address }) => address), [STRANGER]);

  learnTapeName(STRANGER, profile("whale"), NOW + 600);
  wantTapeName(STRANGER, NOW + 1000, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), [], "a named wallet is not asked about again");
});

test("a lapsed name is read again and holds the screen until the answer lands", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale"), NOW);
  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(STRANGER, lapsed, lapsed);
  assert.deepEqual(tapeNamesWanted(lapsed).map(({ address }) => address), [STRANGER],
    "the wallet is asked again, so going private reaches an open tab");
  assert.equal(tapeNamesNow().get(STRANGER)?.callsign, "whale",
    "and an active trader does not blink back to an address once a minute while that answer is on its way");

  learnTapeName(STRANGER, null, lapsed + 300);
  assert.equal(tapeNamesNow().get(STRANGER), undefined, "the answer saying nobody takes the name off");
});

test("a name holding the screen goes when its re-read fails, and only then", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale"), NOW);
  failTapeName(STRANGER);
  assert.equal(tapeNamesNow().get(STRANGER)?.callsign, "whale", "a fresh answer is not touched by somebody else's failure");

  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(STRANGER, lapsed, lapsed);
  failTapeName(STRANGER);
  assert.equal(tapeNamesNow().get(STRANGER), undefined,
    "an answer that never comes is no reason to keep showing somebody who may have gone private");
  assert.deepEqual(tapeNamesWanted(lapsed).map(({ address }) => address), [STRANGER], "and the ask stands");
});

test("a wallet that stops trading loses its name even though nothing asks again", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale"), NOW);
  const other = wallet("7");
  wantTapeName(other, NOW + ANSWER_CEILING_MS + 1, NOW + ANSWER_CEILING_MS + 1);
  assert.equal(tapeNamesNow().get(STRANGER), undefined, "no name sits in an open tab for ever");
});

test("a wallet nothing names is remembered too, so the tape does not ask on every fill", (t) => {
  naming(t);
  learnTapeName(STRANGER, null, NOW);
  assert.equal(tapeNamesNow().get(STRANGER), undefined, "it keeps its short address");
  wantTapeName(STRANGER, NOW + 1000, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), []);

  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(STRANGER, lapsed, lapsed);
  assert.deepEqual(tapeNamesWanted(lapsed).map(({ address }) => address), [STRANGER],
    "a wallet linked to an account since then is picked up");
});

test("a refused read counts as unnamed, so a bad ask is not repeated", (t) => {
  naming(t);
  refuseTapeName(STRANGER, NOW);
  wantTapeName(STRANGER, NOW + 1000, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), []);
});

test("a followed wallet is never read: that read already named them", (t) => {
  naming(t);
  setFollowedNames([person(MAYA)]);
  wantTapeName(MAYA, NOW, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), []);
});

test("the oldest ask goes first, and one whose fill is long gone is dropped", (t) => {
  naming(t);
  const wallets = ["1", "2", "3"].map(wallet);
  for (const [at, address] of wallets.entries()) wantTapeName(address, NOW, NOW - at * 1000);
  assert.deepEqual(tapeNamesWanted(NOW).map(({ address }) => address), [...wallets].reverse());
  assert.deepEqual(tapeNamesWanted(NOW + 90_000), [], "a fill long gone is not worth a name any more");
});

test("the asked time is the chain's, so every tab asks the same URL", (t) => {
  naming(t);
  wantTapeName(STRANGER, NOW + 5_000, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [{ address: STRANGER, timestampMs: NOW + 5_000 }],
    "the read takes a time ahead of its own clock as now, and one shared URL is cached once");
});

test("a clock far ahead of the fill still asks: the want ages by this clock, not the chain's", (t) => {
  naming(t);
  wantTapeName(STRANGER, NOW - 10 * 60_000, NOW);
  assert.deepEqual(tapeNamesWanted(NOW).map(({ address }) => address), [STRANGER]);
});

test("the wallets waiting to be asked about are bounded", (t) => {
  naming(t);
  for (let at = 0; at < 64; at += 1) wantTapeName(`0x${at.toString(16).padStart(2, "0").repeat(32)}`, NOW, NOW);
  assert.equal(tapeNamesWanted(NOW).length, 32, "a busy minute cannot grow this without end");
});

test("remembered answers are bounded, oldest first", (t) => {
  naming(t);
  for (let at = 0; at < 210; at += 1) learnTapeName(`0x${at.toString(16).padStart(4, "0").repeat(16)}`, profile(`t${at}`), NOW);
  assert.equal(tapeNamesNow().size, 200, "a tab that runs all day does not grow a map of every trader");
  assert.equal(tapeNamesNow().get(`0x${(0).toString(16).padStart(4, "0").repeat(16)}`), undefined, "the first answers went");
  assert.ok(tapeNamesNow().get(`0x${(209).toString(16).padStart(4, "0").repeat(16)}`), "the latest stayed");
});

test("with the switch off nothing is named and nothing is asked", (t) => {
  naming(t);
  setTapeNamesEnabled(false);
  wantTapeName(STRANGER, NOW, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [], "a tape that shows no names collects no wallets either");
  setTapeNamesEnabled(true);
  wantTapeName(STRANGER, NOW, NOW);
  assert.deepEqual(tapeNamesWanted(NOW).map(({ address }) => address), [STRANGER]);
});

test("a wallet on screen with no name tells the read at once", (t) => {
  naming(t);
  let told = 0;
  t.after(subscribeTapeNameWants(() => { told += 1; }));
  wantTapeName(STRANGER, NOW, NOW);
  assert.equal(told, 1, "so the name lands while that fill is still up");
  wantTapeName(STRANGER, NOW + 100, NOW + 100);
  assert.equal(told, 1, "a second fill of theirs is already asked for");
  learnTapeName(STRANGER, profile("whale"), NOW + 200);
  wantTapeName(STRANGER, NOW + 300, NOW + 300);
  assert.equal(told, 1, "and once named there is nothing to ask");
});

test("a name comes off a quiet tape on its own, with nobody trading to notice", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale"), NOW);
  expireTapeNames(NOW + ANSWER_TTL_MS - 1);
  assert.equal(tapeNamesNow().get(STRANGER)?.callsign, "whale", "inside its window it stands");

  expireTapeNames(NOW + ANSWER_TTL_MS + 1);
  assert.equal(tapeNamesNow().get(STRANGER), undefined,
    "the phone keeps the last trade on screen long after its eight seconds, so going private has to reach it");
});

test("a name being read again survives the clock: that is the blink the grace is for", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale"), NOW);
  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(STRANGER, lapsed, lapsed);
  expireTapeNames(lapsed);
  assert.equal(tapeNamesNow().get(STRANGER)?.callsign, "whale", "its answer is on the way");
  learnTapeName(STRANGER, profile("whale"), lapsed + 200);
  expireTapeNames(lapsed + 300);
  assert.equal(tapeNamesNow().get(STRANGER)?.callsign, "whale", "and the fresh answer starts a new window");
});

test("turning the switch off takes every name off the tape, learnt ones included", (t) => {
  naming(t);
  let told = 0;
  learnTapeName(STRANGER, profile("whale"), NOW);
  setFollowedNames([person(MAYA)]);
  t.after(subscribeTapeNames(() => { told += 1; }));

  setTapeNamesEnabled(false);
  assert.equal(told, 1, "the tape redraws without them");
  assert.equal(tapeNamesNow().size, 0, "a viewer who turns names off sees no names, however this tab learnt them");

  setTapeNamesEnabled(true, NOW);
  assert.equal(tapeNamesNow().get(STRANGER)?.callsign, "whale", "and turning it back on costs no reads");
  assert.equal(tapeNamesNow().get(MAYA)?.callsign, "maya");
});

test("turning the switch back on does not bring a lapsed name with it", (t) => {
  naming(t);
  learnTapeName(STRANGER, profile("whale"), NOW);
  setTapeNamesEnabled(false);
  // Expiry is stopped while the switch is off, so this trader may have gone private in between.
  setTapeNamesEnabled(true, NOW + ANSWER_TTL_MS + 1);
  assert.equal(tapeNamesNow().get(STRANGER), undefined, "the old callsign is not restored, not even for one tick");
});

test("turning the switch on names the trader already on screen, with no new fill to prompt it", (t) => {
  naming(t);
  setTapeNamesEnabled(false);
  // A fill arrives while names are off. Nothing is asked, and nothing is kept but this one slot.
  wantTapeName(STRANGER, NOW, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [], "nothing is asked while the switch is off");

  setTapeNamesEnabled(true, NOW);
  assert.deepEqual(tapeNamesWanted(NOW).map(({ address }) => address), [STRANGER],
    "the trader in front of the viewer is asked about, not left an address until the next fill");
});

test("only the latest fill is held while the switch is off", (t) => {
  naming(t);
  setTapeNamesEnabled(false);
  const older = wallet("8");
  wantTapeName(older, NOW, NOW);
  wantTapeName(STRANGER, NOW + 1, NOW + 1);
  setTapeNamesEnabled(true, NOW + 1);
  assert.deepEqual(tapeNamesWanted(NOW + 1).map(({ address }) => address), [STRANGER],
    "the fill on screen, not every fill the viewer scrolled past with names off");
});
