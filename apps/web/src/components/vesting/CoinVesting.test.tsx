import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CoinVestingSummary } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";
import { VestingCarousel } from "#web/components/blast-ui/blocks/vesting/VestingCarousel.tsx";
import { VestingList } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { VestingCard } from "#web/components/blast-ui/blocks/vesting/VestingCard.tsx";
import { row, now, single, unlock } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
import { JSDOM } from "jsdom";

test("pending vestings reserve schedule rows without exposing a false balance or an action", () => {
  for (const explore of [true, false]) {
    const doc = JSDOM.fragment(renderToStaticMarkup(
      <VestingList rows={undefined} explore={explore} now={now} wallet={null} />,
    ));
    const pending = doc.querySelector('[role="status"][aria-busy="true"][data-list-pending]');
    assert.equal(pending?.getAttribute("aria-label"), "Loading vestings");
    assert.equal(pending?.querySelectorAll(":scope > [aria-hidden=true] dl").length, 3);
    assert.equal(doc.querySelector("a, button, article"), null);
    assert.equal(doc.querySelector("div")?.hasAttribute("data-explore"), explore);
  }
});

test("the holder shortcut discloses partial tags and never treats unclaimed funds as locked", () => {
  const panel = renderToStaticMarkup(<CoinVestingSummary rows={[row, row]} now={now} partial
    aggregate={{ made: true, receives: false, remaining: "200000000000" }} open={() => undefined} />);
  const text = JSDOM.fragment(panel).textContent!;
  assert.match(text, /Tags cover 2 loaded schedules/);
  assert.match(text, /200K unclaimed/);
  assert.doesNotMatch(text, /locked|ready/);
});

test("the public snapshot shows the schedule ID and changes refund and unlock cues on cancellation", () => {
  const draw = (schedule: typeof row) => JSDOM.fragment(renderToStaticMarkup(
    <VestingCard schedule={schedule} now={now} symbol="NOVA" />,
  ));
  const active = draw(row);
  assert.equal(active.querySelector("svg")?.getAttribute("viewBox"), "0 0 1200 675");
  assert.ok(active.querySelector("polyline"));
  assert.match(active.textContent!, /Irrevocable/);
  assert.match(active.textContent!, /Next.*in 1 day/);
  assert.ok(active.querySelector("svg")?.getAttribute("aria-label")?.includes(row.schedule_id));
  assert.ok(!active.textContent!.includes(row.schedule_id));
  assert.ok(active.querySelector('svg[aria-label="Public vesting link"] path'));
  const canceled = draw({ ...row, status: "canceled", refunded: "95000000000" });
  assert.equal(canceled.querySelector("polyline"), null);
  assert.match(canceled.textContent!, /Refund95K/);
  assert.doesNotMatch(canceled.textContent!, /Next|Ready/);
});

test("coin rows keep the Home artwork and missing artwork uses the same initial as the share card", () => {
  const absent = { ...row, coin_icon_url: null };
  const list = (schedule: typeof row) => JSDOM.fragment(renderToStaticMarkup(
    <VestingList rows={[schedule]} now={now} wallet={null} hidden={false} onCoin />,
  ));
  assert.equal(list(row).querySelector("[data-coin-mark] img")?.getAttribute("src"), row.coin_icon_url);
  assert.equal(list(absent).querySelector("[data-generated] text")?.textContent, "N");
  const card = JSDOM.fragment(renderToStaticMarkup(<VestingCard schedule={absent} now={now} symbol="NOVA" />));
  assert.equal(card.querySelector("g[clip-path] text")?.textContent, "N");
  assert.ok(Array.from(card.querySelectorAll("image")).every(image => image.getAttribute("href")?.startsWith("data:image/")));
});

test("Explore identifies a developer self-lock once and preserves the named wallet behind Copy", () => {
  const self = { ...row, beneficiary: row.creator! };
  const doc = JSDOM.fragment(renderToStaticMarkup(
    <VestingList rows={[self]} now={now} wallet={null} explore name={() => "@nova"} />,
  ));
  const controls = doc.querySelectorAll('button[aria-label*="address"]');
  assert.equal(controls.length, 1);
  assert.match(controls[0]!.textContent!, /@nova/);
  assert.ok(controls[0]!.getAttribute("aria-label")!.includes(self.beneficiary));
  assert.equal(doc.textContent!.match(/DEV/g)?.length, 1);
  assert.equal(doc.querySelector("article a")?.getAttribute("href"), "/vesting/" + self.schedule_id);
});

test("with amounts hidden, the reader's own schedules show none and everyone else's stay", () => {
  const theirs = { ...row, schedule_id: "0x" + "7".repeat(64), beneficiary: "0x" + "8".repeat(64) };
  for (const wallet of [row.beneficiary, row.creator]) {
    const other = { ...theirs, creator: "0x" + "9".repeat(64) };
    for (const view of [{ explore: true }, { onCoin: true }]) {
      const [own, stranger] = JSDOM.fragment(renderToStaticMarkup(<VestingList rows={[row, other]} now={now} wallet={wallet} hidden {...view} />)).querySelectorAll("article");
      assert.doesNotMatch(own!.outerHTML, /100K|100,000|5K/);
      assert.match(stranger!.outerHTML, /100K/);
    }
    const tiles = JSDOM.fragment(renderToStaticMarkup(<VestingCarousel rows={[row, other]} now={now} wallet={wallet} hidden />)).querySelectorAll("a");
    assert.equal(tiles.length, 2);
    const digits = [...tiles].map(tile => /\d/.test(tile.querySelector("strong")!.textContent!));
    assert.deepEqual(digits.toSorted(), [false, true]);
    assert.ok([...tiles].some(tile => tile.getAttribute("aria-label")!.startsWith("Hidden amount of NOVA locked")));
  }
});

test("one-time cards show the exact unlock, a single self address, and the public QR", () => {
  const draw = (schedule: typeof row, at: bigint) => JSDOM.fragment(renderToStaticMarkup(
    <VestingCard schedule={schedule} now={at} symbol="NOVA" />,
  ));
  const locked = draw(single, now);
  assert.match(locked.textContent!, /One-time release/);
  assert.match(locked.textContent!, /100% unlocks on 1 Dec 2027/);
  assert.match(locked.textContent!, /12:00 UTC/);
  assert.match(locked.textContent!, /Creator & recipient/);
  assert.doesNotMatch(locked.textContent!, /→|Next|Ready/);
  assert.equal(locked.querySelector("polyline"), null);
  assert.ok(locked.querySelector('svg[aria-label="Public vesting link"] path'));
  const ready = draw({ ...single, beneficiary: row.beneficiary }, unlock);
  assert.match(ready.textContent!, /100% unlocked on/);
  assert.match(ready.textContent!, /Creator → Recipient/);
  const canceled = draw({ ...single, status: "canceled", refunded: single.total }, now);
  assert.doesNotMatch(canceled.textContent!, /100% unlock/);
  assert.match(canceled.textContent!, /Refund/);
});
