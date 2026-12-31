import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { figuresOf } from "#web/components/blast-ui/blocks/vesting/coin-vesting.ts";
import { VestingPanel } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";
import { VestingCarousel } from "#web/components/blast-ui/blocks/vesting/VestingCarousel.tsx";
import { VestingList } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { VestingCard } from "#web/components/blast-ui/blocks/vesting/VestingCard.tsx";
import { coinRows, row, now, single, unlock } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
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
    <VestingList rows={[schedule]} now={now} wallet={null} hidden={false} explore />,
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
    for (const view of [{ explore: true }, {}]) {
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

const NOVA = { symbol: "NOVA", priceUsd: "0.42", marketCapUsd: "4200000" };
const NAMED = new Map([[coinRows[0]!.beneficiary, { profile: { callsign: "novatrader", avatarUrl: null }, tags: ["deployer"] as const }]]);
const coinPanel = (over: Partial<ComponentProps<typeof VestingPanel>> = {}) => JSDOM.fragment(renderToStaticMarkup(
  <VestingPanel rows={coinRows} now={now} partial={false} people={NAMED} coin={NOVA} wallet={null} {...over} />,
));

test("a coin's vestings open with what they lock together, then each one, largest first", () => {
  const doc = coinPanel();
  const totals = [...doc.querySelectorAll("dl > div")].map(part => part.textContent);
  assert.equal(totals.length, 4);
  assert.match(totals[0]!, /^Locked now\$\d/);
  assert.match(totals[1]!, /^Of supply2\.\d%$/);
  assert.match(totals[2]!, /^Unlocks \d+ \w+.*\$700$/, "a release on a day comes before coins that stream out");
  assert.match(totals[3]!, /^Next 12 months\$/);
  const rows = [...doc.querySelectorAll("li")];
  assert.equal(rows.length, coinRows.length);
  assert.match(rows[0]!.textContent!, /novatrader.*Locked \$50\.4K.*Of supply 1\.2%.*Unlocked 0%To claim —/);
  assert.ok(rows[0]!.querySelector(`a[href="/vesting/${coinRows[0]!.schedule_id}"]`));
  assert.match(rows.at(-1)!.textContent!, /Paid out/);
  assert.equal(doc.querySelectorAll('[data-state="risk"]').length, 1, "only the one that can be taken back says so");
});

test("without a price the coins are counted, and no share of the supply is made up", () => {
  const doc = coinPanel({ coin: { symbol: "NOVA", priceUsd: null, marketCapUsd: null } });
  assert.doesNotMatch(doc.textContent!, /\$/);
  assert.match(doc.querySelector("dl")!.textContent!, /Locked now[\d.]+K NOVA/);
  assert.doesNotMatch(doc.querySelector("dl")!.textContent!, /supply/);
});

test("while more are still to load, or one can't be read, nothing is said of all of them", () => {
  for (const doc of [coinPanel({ partial: true }), coinPanel({ rows: [...coinRows, { ...row, coin_decimals: null }] })]) {
    assert.equal(doc.querySelector("dl"), null);
    assert.equal(doc.querySelector('[role="slider"]'), null);
    assert.ok(doc.querySelectorAll("li").length >= coinRows.length);
  }
});

test("nothing locked is one line and the way to lock some", () => {
  const doc = coinPanel({ rows: [], vestCoin: { coinType: "0x2::nova::NOVA", symbol: "NOVA" } });
  assert.match(doc.textContent!, /No \$NOVA is locked in a vesting/);
  assert.equal(doc.querySelector("a")?.getAttribute("href"), "/vesting/new?coin=0x2%3A%3Anova%3A%3ANOVA");
});

// Fails if coins that are free but not claimed read as paid out.
test("what is unlocked, already claimed and still to claim are told apart", () => {
  const at = Number(now), part = { ...row, total: "100", released: "10", coin_decimals: 0, terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(at - 1), cumulative_amount: "60" }, { timestamp_ms: String(at + 86_400_000 * 9), cumulative_amount: "100" }] } };
  const doc = coinPanel({ rows: [part], coin: { symbol: "NOVA", priceUsd: "1", marketCapUsd: "1000" } });
  assert.match(doc.querySelector("li")!.textContent!, /Locked \$40.*Unlocked 60%To claim \$50/);
  assert.match(doc.querySelector("li")!.textContent!, /60% unlocked · \$50 to claim/);
});

test("the reader's own vesting offers what is ready, and hides its amounts with theirs", () => {
  const mine = coinRows[2]!;
  const own = [...coinPanel({ wallet: mine.beneficiary }).querySelectorAll("li")].find(item => item.dataset.stat === mine.schedule_id)!;
  assert.match(own.textContent!, /You.*Claim/);
  const facts = figuresOf(mine, { nowMs: Number(now), words: { say: coins => "$" + coins, share: () => "1%" }, hides: () => true });
  assert.doesNotMatch([facts.locked, facts.next?.amount, facts.share, facts.unlocked, facts.claimable].join(), /\d/);
});
