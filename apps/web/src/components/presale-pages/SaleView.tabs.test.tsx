import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { installTestDom, testEvent, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import { HOLDERS, LISTED_COIN, thesisCard, thesisFeed } from "../../../test/fixtures/social/bonding/coin-theses-fixtures.ts";
import { fixtureDetail, FIXTURE_NOW } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SaleView } = await import("./SaleView");

const fixture = fixtureDetail("kstl");
const detail = { ...fixture, presale: { ...fixture.presale, phase: "trading" as const, sale_token: LISTED_COIN } };
/** What Mira and Omar wrote on their commitments. */
const WHYS = fixtureDetail("mrdn").activity.flatMap((item, index) => item.why ? [{ ...item, why: { ...item.why, why_id: thesisCard(index, "mira").thesis_id } }] : []);

/** A presale's coin, now trading. `theses` is null while the backend does not serve them, `whys` when their read fails. */
async function coinPage(t: TestContext, { theses = null, whys = [], next = null, team_vesting = detail.team_vesting }: Readonly<{ theses?: readonly ThesisCard[] | null; whys?: readonly FeedItem[] | null; next?: string | null; team_vesting?: typeof detail.team_vesting }>) {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, search } = new URL(String(input), "http://localhost");
    requests.push(pathname + search);
    if (pathname === "/api/vesting") return Response.json({ schedules: [], next: null });
    if (pathname === "/api/social/home/theses" && theses) return Response.json(thesisFeed(theses));
    if (pathname === "/api/social/home/discussion" && whys) return Response.json({
      presale_id: detail.presale.presale_id, items: whys, total: whys.length, next_cursor: next, as_of: HOLDERS.as_of,
    });
    return Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 });
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <SaleView detail={{ ...detail, team_vesting }} viewerEntry={null} nowMs={FIXTURE_NOW} />)));
  /** Opens a tab and answers its panel's text. */
  const open = async (label: string) => {
    const tab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((entry) => entry.textContent?.replace(/\d+\+?$/, "") === label);
    assert.ok(tab, label);
    await act(async () => tab.dispatchEvent(testEvent("click")));
    const panel = () => document.getElementById(tab.getAttribute("aria-controls") ?? "")?.textContent ?? "";
    return { reads: (shown: RegExp) => waitFor(() => (shown.test(panel()) ? panel() : null), String(shown)) };
  };
  return { open, requests };
}

const thesesTab = async (...page: Parameters<typeof coinPage>) => (await coinPage(...page)).open("Theses");

test("a presale's coin takes theses once it trades, over the ones its backers wrote", async (t) => {
  const { reads } = await thesesTab(t, { theses: [thesisCard(1, "mika_trades", { text: "Fees keep climbing." })], whys: WHYS });
  const shown = await reads(new RegExp(`Sign in to post.*Fees keep climbing.*${WHYS[0]!.why.text.slice(0, 20)}`, "s"));
  assert.doesNotMatch(shown, /No theses yet/);
  assert.match(shown, /Trade: \$2KIn the presale/);
});

test("a thesis on a claim says the tokens, and a longer list has its next page", async (t) => {
  const claim = { ...WHYS[0]!, kind: "presale_claim", amounts: { ...WHYS[0]!.amounts!, usd: null, tokens: "250000000000" } };
  const { reads } = await thesesTab(t, { theses: null, whys: [claim], next: "more" });
  assert.match(await reads(/Claimed/), /Trade: 250 MRDNClaimed.*Show earlier theses/s);
  const hidden = await thesesTab(t, { theses: null, whys: [], next: "more" });
  assert.doesNotMatch(await hidden.reads(/Show earlier theses/), /No theses yet/, "an empty page can have more behind it");
});

test("older theses that fail to load are said under the others, with a retry", async (t) => {
  const { reads } = await thesesTab(t, { theses: [thesisCard(1, "mika_trades", { text: "Fees keep climbing." })], whys: null });
  await reads(/Fees keep climbing.*Couldn’t load earlier theses.*Retry/s);
});

test("with one side empty the other's rows stand alone, and with both the tab says so once", async (t) => {
  const only = await thesesTab(t, { theses: [thesisCard(1, "mika_trades", { text: "Fees keep climbing." })], whys: [] });
  assert.doesNotMatch(await only.reads(/Fees keep climbing/), /No theses yet/);
  const none = await thesesTab(t, { theses: [], whys: [] });
  assert.equal((await none.reads(/Sign in to post.*No theses yet/s)).match(/No theses yet/g)?.length, 1);
});

test("until the backend serves theses on it, the tab is what its backers wrote", async (t) => {
  const { reads } = await thesesTab(t, { theses: null, whys: WHYS });
  assert.doesNotMatch(await reads(new RegExp(WHYS[0]!.why.text.slice(0, 20))), /Sign in to post/);
});

test("the team's schedule is read once its tab opens, and said in words when there is none to draw", async (t) => {
  const team_vesting = { start_ms: FIXTURE_NOW, cliff_end_ms: FIXTURE_NOW + 60_000, end_ms: FIXTURE_NOW + 300_000 };
  const { open, requests } = await coinPage(t, { team_vesting });
  /** Not the coin's own schedules, which the Vestings tab reads by its type. */
  const teamReads = () => requests.filter((request) => /^\/api\/vesting\?q=0x[0-9a-f]{64}$/.test(request)).length;
  assert.equal(teamReads(), 0);
  await (await open("Team vesting")).reads(/Nothing unlocks for 1 min\. Then 20% unlocks at once/);
  assert.equal(teamReads(), 1);
});
