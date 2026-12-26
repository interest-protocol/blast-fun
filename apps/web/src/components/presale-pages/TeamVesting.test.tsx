import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SocialPresaleDetail } from "@blast/core/modules/social/contracts/presales.ts";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { row as example } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
import { QueryProvider } from "#web/lib/query/provider.tsx";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { TeamVesting } from "./TeamVesting.tsx";

const DAY = 86_400_000;
const start = FIXTURE_NOW - 29 * DAY;
const sale = fixtureDetail("kstl");
const team = `0x${"7".repeat(64)}`;
const span = { start_ms: start, cliff_end_ms: start + 30 * DAY, end_ms: start + 180 * DAY };
const recipient = (address: string) => ({ address, bps: 500, amount: "180000000", vesting: span });
const detailOf = (...wallets: string[]): SocialPresaleDetail => ({
  ...sale,
  team_vesting: span,
  terms: { ...sale.terms!, supply: { ...sale.terms!.supply, recipients: [...wallets.map(recipient), { ...recipient(`0x${"9".repeat(64)}`), vesting: null }] } },
});
const linear = { kind: "linear", start_ms: String(start), period_ms: String(DAY), cliff_ms: String(30 * DAY), periods: "180" } as const;
const schedule = (id: string, change: Partial<DirectoryRow> = {}): DirectoryRow => ({
  ...example, schedule_id: `0x${id.repeat(64)}`, coin_type: sale.presale.sale_token, beneficiary: team, total: "180000000", released: "0", terms: linear, ...change,
});

function render(schedules: readonly DirectoryRow[] | null, wallets: readonly string[] = [team], next: string | null = null) {
  const client = createTestQueryClient();
  for (const wallet of schedules ? wallets : []) client.setQueryData(["blast", "vesting", "search", wallet, "first"], { schedules, next }, { updatedAt: FIXTURE_NOW });
  const html = renderToStaticMarkup(<QueryProvider client={client}><TeamVesting detail={detailOf(...wallets)} fallback={<p>In words</p>} /></QueryProvider>);
  return { links: [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]), text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}
const page = (id: string) => `/vesting/0x${id.repeat(64)}`;

test("the team's schedule is a graph with what is locked and the next unlock, and it opens that schedule's page", () => {
  const others = [
    schedule("2", { beneficiary: example.beneficiary }),
    schedule("3", { total: "7000000" }), // the same wallet bought in the sale, on the same start
    schedule("4", { terms: { ...linear, cliff_ms: "0" } }),
    schedule("5", { terms: { ...linear, start_ms: String(start + DAY) } }),
    schedule("6", { coin_type: example.coin_type }),
  ];
  const { links, text } = render([...others, schedule("1")]);
  assert.deepEqual(links, [page("1")], "only the sale's own schedule for its recipient is the team's");
  assert.match(text, /180 locked Irrevocable \+30 unlocks in 1 day/);
  assert.doesNotMatch(text, /In words|0x7777/);
});

test("a team of two is two graphs, each saying whose it is; one missing leaves the words for both", () => {
  const second = `0x${"8".repeat(64)}`;
  const both = render([schedule("1"), schedule("2", { beneficiary: second })], [team, second]);
  assert.deepEqual(both.links, [page("1"), page("2")]);
  assert.match(both.text, /0x7777.*0x8888/);
  const half = render([schedule("1")], [team, second]);
  assert.deepEqual(half.links, []);
  assert.match(half.text, /In words/);
  assert.match(render([], ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(id => `0x${id.repeat(64)}`)).text, /In words/, "a large team reads nothing");
});

test("without a schedule to draw the unlocks stay in words, and a read on its way claims neither", () => {
  assert.match(render([]).text, /In words/);
  const twin = schedule("2", { terms: { ...linear, period_ms: String(30 * DAY), periods: "6" } });
  assert.match(render([twin, schedule("1")]).text, /In words/, "two that could be the sale's: neither is claimed to be");
  assert.match(render([schedule("1")], [team], "more").text, /In words/, "another that could be the sale's may be on the next page");
  assert.match(render([schedule("1", { released: "100000000" })]).text, /In words/, "a claim this device's clock has not reached");
  assert.doesNotMatch(render(null).text, /In words|locked/);
});
