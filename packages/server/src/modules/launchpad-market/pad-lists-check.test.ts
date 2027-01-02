import assert from "node:assert/strict";
import test from "node:test";

import type { PadCard, SavedPads } from "@blast/core/modules/launchpad-contract/pad-cards.ts";

import { launchId, savedPads } from "../../../test/fixtures/modules/launchpad-market/saved-pads.ts";
import { checkPadListPage, checkPadLists, PAD_LISTS_TO_CHECK } from "./pad-lists-check.ts";
import { createPadLists, padListQuery } from "./pad-lists.ts";

type Answer = { coins: Record<string, unknown>[]; next_offset: number | null; next_cursor: string | null };
const change = (saved: SavedPads, edit: (card: PadCard) => PadCard | null): SavedPads => ({ ...saved, pads: { ...saved.pads, cards: saved.pads.cards.flatMap((card) => edit(card) ?? []) } });
const at = (saved: SavedPads, checkpoint: number): SavedPads => ({ ...saved, pads_checkpoint: checkpoint, provenance: { ...saved.provenance, checkpoint } });
const START = at(savedPads(11, 300), 100);

/** One page of today's: what blast-infra knows is `truth`, and `edit` is what goes wrong on the way. */
async function check(values: Readonly<Record<string, string>>, { before = START, truth = START, after = START, edit = () => undefined }: Readonly<{
  before?: SavedPads; truth?: SavedPads; after?: SavedPads; edit?: (answer: Answer) => void;
}> = {}) {
  const query = new Map(Object.entries({ line: "1", ...values }));
  const kept = [before, after];
  return checkPadListPage({
    saved: async () => kept.shift()!,
    today: async () => {
      const answer = JSON.parse(JSON.stringify(createPadLists(truth).page(padListQuery(query)))) as Answer;
      edit(answer);
      return JSON.stringify(answer);
    },
  }, query);
}
const volume = { sort: "volume", limit: "40" };

test("every list is the same as itself, on every page", async () => {
  const asked: string[] = [];
  let compared = 0;
  const lists = createPadLists(START);
  await checkPadLists({
    saved: async () => START,
    today: async (path) => { asked.push(path); return JSON.stringify(lists.page(padListQuery(new Map(new URL(path, "https://infra.test").searchParams)))); },
  }, new AbortController().signal);
  assert.ok(asked.length > PAD_LISTS_TO_CHECK.length);
  for (const values of PAD_LISTS_TO_CHECK) {
    for (let next: ReadonlyMap<string, string> | null = values; next;) {
      const page = await check(Object.fromEntries(next));
      assert.deepEqual([page.check.outcome, page.check.differences], ["same", []]);
      compared += page.check.compared;
      next = page.next;
    }
  }
  assert.ok(compared > 2_000);
});

test("a coin that trades meanwhile and a price that moves are no difference", async () => {
  const moved = new Set(START.pads.cards.slice(0, 30).map((card) => card.launch_id));
  const traded = (card: PadCard): PadCard => moved.has(card.launch_id) ? { ...card, windows: { ...card.windows, "24h": { volume: "9".repeat(17), buys: 99, sells: 1, traders: 9 } } } : card;
  const rates = new Map([...START.pads.rates].map(([type, rate]) => [type, { ...rate, usd: rate.usd && `${rate.usd}${rate.usd.includes(".") ? "" : "."}7` }]));
  const truth = at(change({ ...START, pads: { ...START.pads, rates }, blast: { ...START.blast, rates } }, traded), 101);
  for (const offset of ["0", "40", "80"]) {
    const { check: found } = await check({ ...volume, offset }, { truth, after: truth });
    assert.deepEqual(found.differences, [], offset);
    if (offset === "0") assert.ok(found.moving > 10);
  }
  // It launched after the first look, or left the list by the second.
  const [gone] = START.pads.cards;
  const without = change(START, (card) => (card.launch_id === gone!.launch_id ? null : card));
  assert.equal((await check(volume, { before: without })).check.outcome, "same");
  assert.equal((await check(volume, { truth: without, after: without })).check.outcome, "same");
});

test("Blast's curves are counted and not compared", async () => {
  const curve = { launch_id: launchId(9_999), pad: "blast", special: {}, quote: { coin_type: "quote::sui", usd_price: START.pads.rates.get("quote::sui")!.usd } };
  const { check: found } = await check(volume, { edit: ({ coins }) => { coins.splice(3, 0, curve); coins.pop(); } });
  assert.deepEqual([found.outcome, found.curves, found.compared], ["same", 1, 39]);
});

test("every kind of mistake is found", async () => {
  const mistakes: Readonly<Record<string, readonly [Parameters<typeof check>[0], Parameters<typeof check>[1]]>> = {
    place: [volume, { edit: ({ coins }) => coins.splice(4, 2, coins[5]!, coins[4]!) }],
    "windows.1h.volume_usd": [volume, { edit: ({ coins }) => { (coins[7]!["windows"] as Record<string, Record<string, unknown>>)["1h"]!["volume_usd"] = "0.01"; } }],
    price_usd_line: [volume, { edit: ({ coins }) => { (coins[7]!["price_usd_line"] as unknown[])[3] = "1.25"; } }],
    unknown: [{ ...volume, sort: "new" }, { truth: change(START, (card) => card), before: change(START, () => null), after: change(START, () => null) }],
    next: [{ sort: "graduation", limit: "40" }, { edit: (answer) => { answer.next_cursor = `0--7-${launchId(1)}`; } }],
  };
  for (const [at, [values, parts]] of Object.entries(mistakes)) {
    const { check: found } = await check(values, parts);
    assert.equal(found.outcome, "different", at);
    assert.ok(found.differences.some((difference) => difference.at === at), `${at}: ${JSON.stringify(found.differences[0])}`);
  }
  // A coin that is saved and that today's list leaves out, in the middle and at the end.
  for (const edit of [({ coins }: Answer) => coins.splice(5, 1), (answer: Answer) => { answer.next_offset = null; }]) {
    assert.ok((await check(volume, { edit })).check.differences.some((difference) => difference.at === "place"));
  }
});

test("saved coins that are behind or ahead of the answer say nothing", async () => {
  for (const [before, after] of [[90, 99], [101, 110]] as const) {
    assert.equal((await check(volume, { before: at(START, before), after: at(START, after) })).check.outcome, "missed");
  }
});

test("a list that fails doesn't stop the next one", async () => {
  let asked = 0;
  await checkPadLists({ saved: async () => START, today: async () => { asked += 1; throw new Error("down"); } }, new AbortController().signal);
  assert.equal(asked, PAD_LISTS_TO_CHECK.length);
  const stopped = new AbortController();
  stopped.abort();
  await checkPadLists({ saved: async () => START, today: async () => { asked += 1; return ""; } }, stopped.signal);
  assert.equal(asked, PAD_LISTS_TO_CHECK.length);
});
