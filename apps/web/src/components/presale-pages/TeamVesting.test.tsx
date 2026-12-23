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
const detail: SocialPresaleDetail = {
  ...sale,
  team_vesting: { start_ms: start, cliff_end_ms: start + 30 * DAY, end_ms: start + 180 * DAY },
  terms: { ...sale.terms!, supply: { ...sale.terms!.supply, recipients: [{ address: team, bps: 500, amount: "180000000", vesting: null }] } },
};
const schedule = (id: string, change: Partial<DirectoryRow> = {}): DirectoryRow => ({
  ...example, schedule_id: `0x${id.repeat(64)}`, coin_type: sale.presale.sale_token, beneficiary: team, total: "180000000", released: "0",
  terms: { kind: "linear", start_ms: String(start), period_ms: String(DAY), cliff_ms: String(30 * DAY), periods: "180" }, ...change,
});

function render(schedules: readonly DirectoryRow[] | null) {
  const client = createTestQueryClient();
  if (schedules) client.setQueryData(["blast", "vesting", "search", sale.presale.sale_token],
    { pages: [{ schedules, next: null }], pageParams: [""] }, { updatedAt: FIXTURE_NOW });
  const html = renderToStaticMarkup(<QueryProvider client={client}><TeamVesting detail={detail} fallback={<p>In words</p>} /></QueryProvider>);
  return { links: [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]), text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

test("the team's schedule is a graph with what is locked and the next unlock, and it opens that schedule's page", () => {
  const later = { ...schedule("3"), terms: { ...example.terms, kind: "linear", start_ms: String(start + DAY), period_ms: "1", cliff_ms: "0", periods: "9" } } as DirectoryRow;
  const { links, text } = render([schedule("2", { beneficiary: example.beneficiary }), later, schedule("1")]);
  assert.deepEqual(links, [`/vesting/0x${"1".repeat(64)}`], "a buyer's schedule and one made after the sale are not the team's");
  assert.match(text, /180 locked Irrevocable \+30 unlocks in 1 day/);
  assert.doesNotMatch(text, /In words/);
});

test("without a schedule to draw the unlocks stay in words, and a read on its way claims neither", () => {
  assert.match(render([]).text, /In words/);
  assert.doesNotMatch(render(null).text, /In words|locked/);
});
