import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import type { TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";

import {
  ANSWER_CEILING_MS, ANSWER_TTL_MS, WANT_TTL_MS, holdTapeName, expireTapeNames, failTapeName, forgetFollowedName, forgetFollowedNames, forgetTapeNames,
  learnTapeName, missTapeName, refuseTapeName, setFollowedNames, setTapeNamesEnabled, subscribeTapeNames,
  subscribeTapeNameWants, tapeNamesNow, tapeNamesWanted, wantTapeName, wantsSellReturn,
} from "./tape-names.ts";

const MAYA = `0x${"a".repeat(64)}`;
const SAM = `0x${"b".repeat(64)}`;
const STRANGER = `0x${"c".repeat(64)}`;
const NOW = 1_770_000_000_000;

type People = NonNullable<SocialFollowingWallets["people"]>;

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
/** One fill's cursor, as the hint carries it: `checkpoint:tx_slot:event_slot:part`. */
const fill = (n: number) => `150:${n}:0:0`;
const FILL = fill(1);

/** Every test starts as a fresh tab with the switch on, and leaves nothing behind. */
function naming(t: TestContext) {
  forgetTapeNames();
  setTapeNamesEnabled(true);
  t.after(() => forgetTapeNames());
}

test("the followed read names each wallet by its callsign", (t) => {
  naming(t);
  setFollowedNames([person(MAYA)]);
  const maya = tapeNamesNow().people.get(MAYA);
  assert.equal(maya?.callsign, "maya", "one person is one label, whoever is looking");
  assert.equal(maya?.avatar, "https://img/maya.png");
  assert.equal(tapeNamesNow().people.get(SAM), undefined, "a wallet no read has named is a stranger");
});

test("a read names the fill of somebody the viewer does not follow", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale", "https://img/whale.png"), NOW);
  const whale = tapeNamesNow().trades.get(FILL);
  assert.equal(whale?.callsign, "whale");
  assert.equal(whale?.avatar, "https://img/whale.png");
});

test("a person with no picture still gets a colour, so the phone draws their initial", (t) => {
  naming(t);
  setFollowedNames([person(SAM, SAM_ACTOR)]);
  const sam = tapeNamesNow().people.get(SAM);
  assert.equal(sam?.avatar, null);
  assert.ok(sam?.tone, "a person always has a tone");
  learnTapeName(FILL, profile("sam"), NOW);
  assert.equal(tapeNamesNow().trades.get(FILL)?.tone, sam?.tone, "and the same callsign always gets the same one");
});

test("the followed read is the whole list, so unfollowing drops that fill", (t) => {
  naming(t);
  setFollowedNames([person(MAYA), person(SAM, SAM_ACTOR)]);
  setFollowedNames([person(SAM, SAM_ACTOR)]);
  assert.deepEqual([...tapeNamesNow().people.keys()], [SAM], "Maya is no longer followed");
});

test("unfollowing a public account leaves their fills named, as they are for everyone else", (t) => {
  naming(t);
  learnTapeName(FILL, profile("maya"), NOW);
  setFollowedNames([person(MAYA)]);
  forgetFollowedName("maya");
  assert.equal(tapeNamesNow().people.get(MAYA), undefined, "the follow is gone");
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "maya", "but a read names them whether the viewer follows them or not");
});

test("signing out drops the viewer's own read and keeps nobody else's name", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  setFollowedNames([person(MAYA)]);
  forgetFollowedNames();
  assert.equal(tapeNamesNow().people.get(MAYA), undefined, "the viewer's own read is gone");
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "whale", "a public name is not the viewer's to lose, so it is not re-read");
});

test("a fresh tab tells whoever is watching that it knows nobody", (t) => {
  naming(t);
  let told = 0;
  t.after(subscribeTapeNames(() => { told += 1; }));
  learnTapeName(FILL, profile("whale"), NOW);
  assert.equal(told, 1);
  forgetTapeNames();
  assert.equal(told, 2, "so a mounted tape drops the names with the switch, not at its next redraw");
  assert.equal(tapeNamesNow().trades.size, 0);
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
  assert.equal(tapeNamesNow(), first, "and the published value keeps its identity, so React redraws nothing");

  setFollowedNames([person(MAYA, { callsign: "maya_two", path: "/@maya_two" })]);
  assert.equal(told, 2, "a new callsign is a change");
  assert.equal(tapeNamesNow().people.get(MAYA)?.callsign, "maya_two");

  forgetFollowedNames();
  assert.equal(told, 3, "and signing out is a change");
  forgetFollowedNames();
  assert.equal(told, 3, "forgetting nobody tells nobody");
});

test("one fill is asked about once, however many times it is seen", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  wantTapeName(FILL, STRANGER, NOW + 500);
  assert.deepEqual(tapeNamesWanted(NOW + 500), [FILL], "the tape showing it again is not another ask");

  learnTapeName(FILL, profile("whale"), NOW + 600);
  wantTapeName(FILL, STRANGER, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), [], "and once answered there is nothing to ask");
});

test("a second fill by the same stranger is its own ask: the rule is applied at each trade's time", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  wantTapeName(fill(2), STRANGER, NOW + 500);
  assert.deepEqual(tapeNamesWanted(NOW + 500), [fill(2)],
    "one wallet can be nobody for a fill made before its account began sharing and itself for the next");
});

test("a lapsed name is read again and holds the screen until the answer lands", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(FILL, STRANGER, lapsed);
  assert.deepEqual(tapeNamesWanted(lapsed), [FILL], "the fill is asked again, so going private reaches an open tab");
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "whale",
    "and an active trader does not blink back to an address once a minute while that answer is on its way");

  learnTapeName(FILL, null, lapsed + 300);
  assert.equal(tapeNamesNow().trades.get(FILL), undefined, "the answer saying nobody takes the name off");
});

test("a name holding the screen goes when its re-read fails, and only then", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  failTapeName(FILL);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "whale", "a fresh answer is not touched by somebody else's failure");

  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(FILL, STRANGER, lapsed);
  failTapeName(FILL);
  assert.equal(tapeNamesNow().trades.get(FILL), undefined,
    "an answer that never comes is no reason to keep showing somebody who may have gone private");
  assert.deepEqual(tapeNamesWanted(lapsed), [FILL], "and the ask stands");
});

test("a fill that stops being shown loses its name even though nothing asks again", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  const later = NOW + ANSWER_CEILING_MS + 1;
  wantTapeName(fill(7), wallet("7"), later);
  assert.equal(tapeNamesNow().trades.get(FILL), undefined, "no name sits in an open tab for ever");
});

test("a fill nothing names is remembered too, so the tape does not ask twice", (t) => {
  naming(t);
  learnTapeName(FILL, null, NOW);
  assert.equal(tapeNamesNow().trades.get(FILL), undefined, "it keeps its short address");
  wantTapeName(FILL, STRANGER, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), []);

  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(FILL, STRANGER, lapsed);
  assert.deepEqual(tapeNamesWanted(lapsed), [FILL], "a wallet linked to an account since then is picked up");
});

test("a refused read counts as unnamed, so a bad ask is not repeated", (t) => {
  naming(t);
  refuseTapeName(FILL, NOW);
  wantTapeName(FILL, STRANGER, NOW + 1000);
  assert.deepEqual(tapeNamesWanted(NOW + 1000), []);
});

test("a followed trader's fill is never read: that read already named them", (t) => {
  naming(t);
  setFollowedNames([person(MAYA)]);
  wantTapeName(FILL, MAYA, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [], "and so a viewer's own follows cost no reads at all");
});

test("the newest ask goes first, and one whose fill is long gone is dropped", (t) => {
  naming(t);
  const fills = [1, 2, 3].map(fill);
  for (const [at, id] of fills.entries()) wantTapeName(id, STRANGER, NOW - at * 1000);
  assert.deepEqual(tapeNamesWanted(NOW), fills,
    "the most recent fill is the one the tape is showing, so it is worth reading first");
  assert.deepEqual(tapeNamesWanted(NOW + 90_000), [], "a fill long gone is not worth a name any more");
});

test("the fill's own id is the whole ask, so every tab asks the same URL", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [FILL],
    "no clock and no wallet go into it, so one shared URL is cached once and no address is logged");
});

test("the wait ages by this tab's clock, whatever the fill's own time says", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [FILL]);
  assert.deepEqual(tapeNamesWanted(NOW + 90_000), [], "a tab whose clock is far ahead still gives up on an old ask");
});

test("the fills waiting to be asked about are bounded", (t) => {
  naming(t);
  for (let at = 0; at < 64; at += 1) wantTapeName(fill(at), STRANGER, NOW);
  assert.equal(tapeNamesWanted(NOW).length, 32, "a busy minute cannot grow this without end");
});

test("remembered answers are bounded, oldest first", (t) => {
  naming(t);
  for (let at = 0; at < 210; at += 1) learnTapeName(fill(at), profile(`t${at}`), NOW);
  assert.equal(tapeNamesNow().trades.size, 200, "a tab that runs all day does not grow a map of every fill");
  assert.equal(tapeNamesNow().trades.get(fill(0)), undefined, "the first answers went");
  assert.ok(tapeNamesNow().trades.get(fill(209)), "the latest stayed");
});

test("with the switch off nothing is named and nothing is asked", (t) => {
  naming(t);
  setTapeNamesEnabled(false);
  wantTapeName(FILL, STRANGER, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [], "a tape that shows no names collects no fills either");
  setTapeNamesEnabled(true, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [FILL]);
});

test("a fill on screen with no name tells the read at once", (t) => {
  naming(t);
  let told = 0;
  t.after(subscribeTapeNameWants(() => { told += 1; }));
  wantTapeName(FILL, STRANGER, NOW);
  assert.equal(told, 1, "so the name lands while that fill is still up");
  wantTapeName(FILL, STRANGER, NOW + 100);
  assert.equal(told, 1, "seeing it again is already asked for");
  learnTapeName(FILL, profile("whale"), NOW + 200);
  wantTapeName(FILL, STRANGER, NOW + 300);
  assert.equal(told, 1, "and once named there is nothing to ask");
});

test("a name comes off a quiet tape on its own, with nobody trading to notice", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  expireTapeNames(NOW + ANSWER_TTL_MS - 1);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "whale", "inside its window it stands");

  expireTapeNames(NOW + ANSWER_TTL_MS + 1);
  assert.equal(tapeNamesNow().trades.get(FILL), undefined,
    "the phone keeps the last trade on screen long after its eight seconds, so going private has to reach it");
});

test("a name being read again survives the clock: that is the blink the grace is for", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(FILL, STRANGER, lapsed);
  expireTapeNames(lapsed);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "whale", "its answer is on the way");
  learnTapeName(FILL, profile("whale"), lapsed + 200);
  expireTapeNames(lapsed + 300);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "whale", "and the fresh answer starts a new window");
});

test("turning the switch off takes every name off the tape, learnt ones included", (t) => {
  naming(t);
  let told = 0;
  learnTapeName(FILL, profile("whale"), NOW);
  setFollowedNames([person(MAYA)]);
  t.after(subscribeTapeNames(() => { told += 1; }));

  setTapeNamesEnabled(false);
  assert.equal(told, 1, "the tape redraws without them");
  assert.equal(tapeNamesNow().trades.size, 0, "a viewer who turns names off sees no names, however this tab learnt them");
  assert.equal(tapeNamesNow().people.size, 0);

  setTapeNamesEnabled(true, NOW);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "whale", "and turning it back on costs no reads");
  assert.equal(tapeNamesNow().people.get(MAYA)?.callsign, "maya");
});

test("turning the switch back on does not bring a lapsed name with it", (t) => {
  naming(t);
  learnTapeName(FILL, profile("whale"), NOW);
  setTapeNamesEnabled(false);
  // Expiry is stopped while the switch is off, so this trader may have gone private in between.
  setTapeNamesEnabled(true, NOW + ANSWER_TTL_MS + 1);
  assert.equal(tapeNamesNow().trades.get(FILL), undefined, "the old callsign is not restored, not even for one tick");
});

test("turning the switch on names the trader already on screen, with no new fill to prompt it", (t) => {
  naming(t);
  setTapeNamesEnabled(false);
  // A fill arrives while names are off. Nothing is asked, and nothing is kept but this one slot.
  wantTapeName(FILL, STRANGER, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [], "nothing is asked while the switch is off");

  setTapeNamesEnabled(true, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [FILL],
    "the trader in front of the viewer is asked about, not left an address until the next fill");
});

test("only the latest fill is held while the switch is off", (t) => {
  naming(t);
  setTapeNamesEnabled(false);
  wantTapeName(fill(8), wallet("8"), NOW);
  wantTapeName(FILL, STRANGER, NOW + 1);
  setTapeNamesEnabled(true, NOW + 1);
  assert.deepEqual(tapeNamesWanted(NOW + 1), [FILL],
    "the fill on screen, not every fill the viewer scrolled past with names off");
});

test("a followed trader held while the switch was off still costs no read when it comes on", (t) => {
  naming(t);
  setFollowedNames([person(MAYA)]);
  setTapeNamesEnabled(false);
  wantTapeName(FILL, MAYA, NOW);
  setTapeNamesEnabled(true, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [], "the follow names them, so the held slot asks nothing");
});

test("a fill the reader does not have yet is asked once more, and settled on the second miss", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  assert.equal(missTapeName(FILL), true, "not indexed yet is not an answer, so the ask stands");
  assert.deepEqual(tapeNamesWanted(NOW), [FILL], "and it is still the fill to ask about");

  assert.equal(missTapeName(FILL), false, "but only one more turn");
  // The caller settles it then, which is what takes it off the list.
  refuseTapeName(FILL, NOW);
  assert.deepEqual(tapeNamesWanted(NOW), [], "so a cursor no reader will ever hold cannot be asked for ever");
  assert.equal(tapeNamesNow().trades.get(FILL), undefined, "and the fill keeps its short address");
});

test("an answer clears the second turn, so a later lapse gets its own", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  assert.equal(missTapeName(FILL), true);
  learnTapeName(FILL, profile("whale"), NOW);
  const lapsed = NOW + ANSWER_TTL_MS + 1;
  wantTapeName(FILL, STRANGER, lapsed);
  assert.equal(missTapeName(FILL), true, "the fill that answered once is not held to an older miss");
});

test("a miss for a fill nothing is asking about is not a reason to come back", (t) => {
  naming(t);
  assert.equal(missTapeName(FILL), false, "the switch going off, or the want lapsing, ends the ask");
});

test("the retry bookkeeping never outlives the ask it belongs to", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  assert.equal(missTapeName(FILL), true, "one miss, so its ask stands");
  // The ask lapses rather than answering: the tab went away, or the queue cap pushed it out.
  tapeNamesWanted(NOW + WANT_TTL_MS + 1);
  assert.deepEqual(tapeNamesWanted(NOW + WANT_TTL_MS + 1), [], "the ask is gone");

  // The same fill coming round again is a fresh ask, with its retry back, rather than one the
  // abandoned bookkeeping has already spent.
  wantTapeName(FILL, STRANGER, NOW + WANT_TTL_MS + 2);
  assert.equal(missTapeName(FILL), true, "so the fill gets its one retry again");
});

test("turning the switch off clears the retry bookkeeping with the asks", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  assert.equal(missTapeName(FILL), true);
  setTapeNamesEnabled(false, NOW);
  setTapeNamesEnabled(true, NOW);
  wantTapeName(FILL, STRANGER, NOW);
  assert.equal(missTapeName(FILL), true, "nothing is held against the fill from before the switch");
});

test("the published names say whether naming is on, not merely that nobody is named", (t) => {
  naming(t);
  assert.equal(tapeNamesNow().naming, true, "on, with nobody named yet");
  setTapeNamesEnabled(false, NOW);
  assert.equal(tapeNamesNow().naming, false, "off, which a pinned name has to act on");
  assert.equal(tapeNamesNow().trades.size, 0);
});

test("a fill still on screen keeps its name across the answer's expiry, tick by tick", (t) => {
  naming(t);
  // The real cadence, which no earlier test walked: the fill arrives, its read lands a moment later,
  // and the sweep ticks every ten seconds while the trader goes on looking at it.
  wantTapeName(FILL, STRANGER, NOW);
  holdTapeName(FILL, STRANGER);
  const landed = NOW + 1_200;
  learnTapeName(FILL, profile("maya"), landed);

  const blank: number[] = [];
  for (let at = NOW + 5_000; at <= NOW + 180_000; at += 5_000) {
    expireTapeNames(at);
    // Whatever the sweep does, a renewal is a read: answer it as the reader would.
    if (tapeNamesWanted(at).includes(FILL)) learnTapeName(FILL, profile("maya"), at + 400);
    if (tapeNamesNow().trades.get(FILL)?.callsign !== "maya") blank.push(at - NOW);
  }
  assert.deepEqual(blank, [], "the callsign is on the fill at every tick, not only inside the first window");

  // And it is a renewal, not a name kept for ever: once the trader has gone private the next read
  // says so, and the name goes at that tick.
  expireTapeNames(NOW + 240_000);
  const asked = tapeNamesWanted(NOW + 240_000).includes(FILL);
  assert.equal(asked, true, "the lapse asks again while the fill is held");
  learnTapeName(FILL, null, NOW + 240_400);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, undefined, "and a trader who went private loses it");
});

test("a fill that has left the screen is let go, not renewed for ever", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  learnTapeName(FILL, profile("maya"), NOW);
  holdTapeName(FILL, STRANGER);
  holdTapeName(null);
  expireTapeNames(NOW + ANSWER_TTL_MS + 1);
  assert.equal(tapeNamesNow().trades.has(FILL), false, "nothing holds it, so it expires as before");
  assert.deepEqual(tapeNamesWanted(NOW + ANSWER_TTL_MS + 1), [], "and it is not asked about again");
});

test("the fill on screen is read first, then the newest", (t) => {
  naming(t);
  for (const n of [1, 2, 3, 4]) wantTapeName(fill(n), wallet(String(n)), NOW + n);
  holdTapeName(fill(2), wallet("2"));
  assert.deepEqual(tapeNamesWanted(NOW + 10), [fill(2), fill(4), fill(3), fill(1)],
    "the held fill leads, and the rest go newest first: a name nobody can see is worth least");
});

test("a failed renewal does not strand the fill on screen", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  learnTapeName(FILL, profile("maya"), NOW);
  holdTapeName(FILL, STRANGER);

  // Its answer lapses, the sweep asks again, and that read fails: the name goes, the ask stays.
  expireTapeNames(NOW + ANSWER_TTL_MS + 1);
  assert.deepEqual(tapeNamesWanted(NOW + ANSWER_TTL_MS + 1), [FILL], "the lapse asked again");
  failTapeName(FILL);
  assert.equal(tapeNamesNow().trades.has(FILL), false, "a failed re-read leaves no name up");

  // Long enough for the ask's own ceiling to pass. It is still the fill on screen, so it is still
  // asked about: without this the fill was in neither map and nothing would ever ask again.
  const later = NOW + ANSWER_TTL_MS + WANT_TTL_MS + 2;
  assert.deepEqual(tapeNamesWanted(later), [FILL], "the held fill keeps its ask past the queue's ceiling");
  learnTapeName(FILL, profile("maya"), later);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "maya", "so the name comes back when the reader does");
});

test("flicking the switch off and on keeps the fill on screen named", (t) => {
  naming(t);
  wantTapeName(FILL, STRANGER, NOW);
  holdTapeName(FILL, STRANGER);
  learnTapeName(FILL, profile("maya"), NOW);

  // Off, then on, with the answer already past its window: the enable ages what this tab remembers,
  // so the stale callsign must not come back on its own -- but the fill is still on screen, so it
  // has to be asked about again rather than left as an address until the next trade.
  const later = NOW + ANSWER_TTL_MS + 1;
  setTapeNamesEnabled(false, later);
  setTapeNamesEnabled(true, later);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, undefined, "the lapsed name does not come back with the switch");
  assert.deepEqual(tapeNamesWanted(later), [FILL], "it is asked about instead");
  learnTapeName(FILL, profile("maya"), later);
  assert.equal(tapeNamesNow().trades.get(FILL)?.callsign, "maya", "and the read puts the name back");
});

test("a fill that leaves the screen takes its renewal and its lapsed name with it", (t) => {
  naming(t);
  holdTapeName(FILL, STRANGER);
  learnTapeName(FILL, profile("maya"), NOW);
  expireTapeNames(NOW + ANSWER_TTL_MS + 1);
  assert.deepEqual(tapeNamesWanted(NOW + ANSWER_TTL_MS + 1), [FILL]);
  holdTapeName(null);
  assert.deepEqual(tapeNamesWanted(NOW + ANSWER_TTL_MS + 1), []);
  assert.equal(tapeNamesNow().trades.has(FILL), false);
});

test("a followed wallet's sale has a fill-specific return, even if its owner cannot be named", (t) => {
  naming(t);
  setFollowedNames([person(MAYA)]);
  const sellReturn = { costAtoms: "10", proceedsAtoms: "30" };
  wantTapeName(FILL, MAYA, NOW, true);
  holdTapeName(FILL, MAYA, true);
  assert.equal(wantsSellReturn(FILL), true);
  assert.deepEqual(tapeNamesWanted(NOW), [FILL]);
  learnTapeName(FILL, { profile: null, sellReturn }, NOW);
  assert.equal(tapeNamesNow().returns?.get(FILL), sellReturn);
  assert.equal(tapeNamesNow().returns?.get(fill(2)), undefined);
  assert.equal(tapeNamesNow().trades.size, 0);
  assert.equal(wantsSellReturn(FILL), false);
  expireTapeNames(NOW + ANSWER_TTL_MS);
  assert.equal(wantsSellReturn(FILL), true);
  learnTapeName(FILL, { profile: null }, NOW + ANSWER_TTL_MS);
  assert.equal(tapeNamesNow().returns?.get(FILL), undefined, "a withdrawn result disappears even though the name did not change");
});
