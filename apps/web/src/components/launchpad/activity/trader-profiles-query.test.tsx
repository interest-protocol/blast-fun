import assert from "node:assert/strict";
import test from "node:test";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { TraderProfiles } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import type { Who } from "./who-shows.ts";
import type { ListState } from "./activity-model";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { useTraderProfiles, profilesPollMs, dropTakenBack } = await import("./trader-profiles.ts");
const { parseInfraProvenance } = await import("@blast/core/modules/launchpad-contract/provenance.ts");
const { classifiedActivityBody } = await import("../../../../../../packages/core/test/fixtures/modules/launchpad-coin/activity-fixtures.ts");
const { parseClassifiedActivityPage } = await import("@blast/core/modules/launchpad-contract/activity.ts");
const { COIN_FIXTURE } = await import("../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts");
const { afterRefresh, initialList, activityKey } = await import("./activity-model");
const { recentTrades } = await import("./recent-trades.ts");
const { useNamesNow, useRowTrader } = await import("./trader-names.ts");
const { parseTraderProfilesRequest, traderProfileKey } = await import("@blast/core/modules/social/contracts/trader-profiles.ts");

/** The app keeps an answer that nothing shows yet for a while, too. */
const KEPT = { queries: { gcTime: 60_000 } };

test("public profile links stay visible during refresh and clear on errors, stale feeds or privacy changes", async (t) => {
  const body = classifiedActivityBody("migrated", { limit: 100 }, 1_790_235_061_630);
  const page = parseClassifiedActivityPage(COIN_FIXTURE.launchId, body);
  const activity = afterRefresh(initialList<ActivityRow>(), { kind: "rows", rows: page.activity, next: null, provenance: parseInfraProvenance(body.provenance), lagging: false }, activityKey);
  const profiles = Object.fromEntries(recentTrades(page.activity).flatMap((row) => row.actor ? [[traderProfileKey({ address: row.actor, timestampMs: row.timestampMs }), { callsign: "alice", avatarUrl: null }]] : []));
  const requests: Array<(response: Response) => void> = [];
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((resolve) => requests.push(resolve)));
  const client = createTestQueryClient(KEPT);
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  let shown: TraderProfiles = {};
  function Probe({ launchId, state, rows, leaving }: Readonly<{
    launchId: string; state: ListState<ActivityRow>; rows?: readonly ActivityRow[]; leaving?: ActivityRow;
  }>) {
    shown = useTraderProfiles(launchId, state, true, rows, leaving).profiles;
    return null;
  }
  const show = async (launchId: string, state = activity, rows?: readonly ActivityRow[], leaving?: ActivityRow) => {
    await act(async () => root.render(withQueryClient(client, <Probe launchId={launchId} state={state} rows={rows} leaving={leaving} />)));
  };
  const answer = async (response: Response) => {
    const resolve = requests.shift(); assert.ok(resolve);
    await act(async () => { resolve(response); await settleQueries(client); });
  };
  try {
    await show("first");
    assert.deepEqual(shown, {});
    await answer(Response.json(profiles));
    assert.deepEqual(shown, profiles);
    await act(async () => { void client.refetchQueries({ queryKey: ["trader-profiles"] }); });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1)));
    assert.deepEqual(shown, profiles, "keep verified icons while refreshing");
    await answer(new Response(null, { status: 503 }));
    assert.deepEqual(shown, {});
    await show("second");
    await show("third");
    const old = requests.shift(); assert.ok(old);
    await act(async () => old(Response.json(profiles)));
    assert.deepEqual(shown, {});
    await answer(Response.json(profiles));
    assert.deepEqual(shown, profiles);
    await show("third", activity, recentTrades(page.activity).slice(1));
    assert.equal(Object.keys(shown).length, Object.keys(profiles).length - 1, "a profile outside the rendered rows is cleared");
    await show("third");
    await act(async () => { void client.refetchQueries({ queryKey: ["trader-profiles"] }); });
    await answer(Response.json(Object.fromEntries(Object.keys(profiles).map((key) => [key, null]))));
    assert.deepEqual(Object.values(shown), Object.keys(profiles).map(() => null));
    await show("third", { ...activity, latest: { kind: "failed", reason: "unreachable" } });
    assert.deepEqual(shown, {});
    await show("fourth");
    await answer(Response.json(profiles));
    const leaving = recentTrades(page.activity).at(-1);
    assert.ok(leaving?.actor);
    const leavingKey = traderProfileKey({ address: leaving.actor, timestampMs: leaving.timestampMs });
    await show("fourth", activity, [], leaving);
    assert.deepEqual(shown, { [leavingKey]: profiles[leavingKey] }, "the last confirmed avatar remains steady through its exit");
    await show("fourth", activity, []);
    assert.deepEqual(shown, {}, "no stale public links remain when all visible rows are provisional");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

// Fails if the newest trades keep the name, or what lets a holding stand beside it, after another part of the page heard that it ended.
for (const [ends, later, left] of [["their name", null, null], ["sharing their portfolio, asked about another wallet of theirs", { callsign: "alice", avatarUrl: null, sharesPortfolio: false }, false], ["saying who they are, for six minutes,", undefined, null]] as const) test(`the newest trades say so once somebody stops ${ends}`, async t => {
  const body = classifiedActivityBody("migrated", { limit: 100 }, 1_790_235_061_630), page = parseClassifiedActivityPage(COIN_FIXTURE.launchId, body);
  const activity = afterRefresh(initialList<ActivityRow>(), { kind: "rows", rows: page.activity, next: null, provenance: parseInfraProvenance(body.provenance), lagging: false }, activityKey);
  const [row] = recentTrades(page.activity), key = traderProfileKey({ address: row!.actor!, timestampMs: row!.timestampMs });
  t.mock.method(globalThis, "fetch", async () => Response.json({ [key]: { callsign: "alice", avatarUrl: null, sharesPortfolio: true } }));
  const client = createTestQueryClient(KEPT), root = createRoot(dom.document.createElement("div") as unknown as Element);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  let shown: TraderProfiles = {};
  function Probe() { shown = useTraderProfiles("sixth", activity, true, [row!]).profiles; return null; }
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  await act(async () => settleQueries(client));
  assert.equal(shown[key]?.sharesPortfolio, true);
  if (later === undefined) {
    const at = Date.now() + 361_000;
    t.mock.method(Date, "now", () => at);
  } else {
    // The answer that a shared cache keeps says who, and nothing of what they show: it ends nothing.
    if (later) await act(async () => { dropTakenBack(client, { [key]: { callsign: "alice", avatarUrl: null } }); await settleQueries(client); });
    assert.equal(shown[key]?.sharesPortfolio, true);
    await act(async () => dropTakenBack(client, { [`${later ? "0x" + "9".repeat(64) : row!.actor}:${Date.now()}`]: later }));
  }
  await waitFor(() => later === undefined ? !(key in shown) : left === null ? shown[key] === null : shown[key]?.callsign === "alice" && !shown[key].sharesPortfolio, "the end of it");
});

// Fails if trades made after one that lost its name count as nobody's, though nobody has said so of them.
test("once an earlier trade loses its name, whose the later ones are is not known until they are asked about again", async t => {
  const wallet = "0x" + "4".repeat(64), nova = { callsign: "nova", avatarUrl: null, sharesPortfolio: true };
  const at = [1_000, 2_000, 3_000].map(timestampMs => ({ actor: wallet, timestampMs, kind: "venue_buy", position: `${timestampMs}:0:1:0` }) as const);
  let down = false;
  t.mock.method(globalThis, "fetch", async (input: string) => down ? Response.json({}, { status: 503 })
    : Response.json(Object.fromEntries(parseTraderProfilesRequest(new URL(input, "https://blast.test"), Date.now())!.map(trader => [traderProfileKey(trader), nova]))));
  const client = createTestQueryClient(KEPT), root = createRoot(dom.document.createElement("div") as unknown as Element);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  let rows: Who[] = [], now: Who = null;
  function Probe() {
    rows = [useRowTrader(at[0]!, true), useRowTrader(at[1]!, true), useRowTrader(at[2]!, true)];
    now = useNamesNow([wallet]).whoOf(wallet);
    return null;
  }
  await act(async () => root.render(withQueryClient(client, <Probe />)));
  await waitFor(() => rows.every(row => row?.callsign === "nova") && now?.callsign === "nova", "their names");
  down = true;
  await act(async () => { dropTakenBack(client, { [`${wallet}:2000`]: null }); await settleQueries(client); });
  await waitFor(() => rows[2]?.callsign !== "nova", "the later name to go");
  assert.deepEqual([...rows, now], [null, null, undefined, undefined], "nobody's up to then, and not known since");
  down = false;
  await act(async () => { await client.refetchQueries({ queryKey: ["trader-profiles"] }); await settleQueries(client); });
  await waitFor(() => rows[2]?.callsign === "nova" && now?.callsign === "nova", "what the server says of them");
});

// This fails if the live screen keeps reading profiles every 15 s, or stops reading for a new trader.
test("profiles rest at 60 s while the live screen listens and every shown trader has an answer", () => {
  const alice = { address: "0x1", timestampMs: 1 };
  const bob = { address: "0x2", timestampMs: 2 };
  const answered = { [traderProfileKey(alice)]: null };
  assert.equal(profilesPollMs(true, [alice], answered), 60_000);
  assert.equal(profilesPollMs(true, [alice, bob], answered), 15_000, "a new trader is asked for on the fast pace");
  assert.equal(profilesPollMs(false, [alice], answered), 15_000);
  assert.equal(profilesPollMs(true, [alice], undefined), 15_000);
});

test("streamed sells share the tape read before history loads and update on every cursor", async (t) => {
  const { forgetTapeNames, setTapeNamesEnabled, tapeNamesWanted, wantsSellReturn, learnTapeName } = await import("#web/components/social/buy-alerts/tape-names.ts");
  const body = classifiedActivityBody("live", { limit: 100 }, 1_790_235_061_630);
  const page = parseClassifiedActivityPage(COIN_FIXTURE.launchId, body);
  const sell = page.activity.find((item) => item.kind === "curve_sell")!;
  const first = { ...sell, amounts: { ...sell.amounts, quote: 300n }, position: "15:0:1:0" };
  const second = { ...sell, amounts: { ...sell.amounts, quote: 70n }, position: "15:0:2:0" };
  const gain = { costAtoms: "100", proceedsAtoms: "300" };
  const loss = { costAtoms: "100", proceedsAtoms: "70" };
  const requests: Array<(response: Response) => void> = [];
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((resolve) => requests.push(resolve)));
  const client = createTestQueryClient();
  const root = createRoot(dom.document.createElement("div") as unknown as Element);
  let state = initialList<ActivityRow>();
  let shown: ReturnType<typeof useTraderProfiles>["sellReturns"] = {};
  function Probe({ row }: Readonly<{ row: ActivityRow }>) {
    shown = useTraderProfiles(COIN_FIXTURE.launchId, state, true, [row]).sellReturns;
    return null;
  }
  const show = async (row: ActivityRow) => act(async () => root.render(withQueryClient(client, <Probe row={row} />)));
  forgetTapeNames();
  setTapeNamesEnabled(true);
  try {
    await show({ ...first, kind: "venue_sell" });
    assert.deepEqual(tapeNamesWanted(), []);
    await show(first);
    assert.deepEqual(tapeNamesWanted(), [first.position]);
    assert.ok(wantsSellReturn(first.position));
    await act(async () => learnTapeName(first.position, { profile: null, sellReturn: gain }));
    assert.deepEqual(shown, { [first.position]: gain });
    await show({ ...first, amounts: second.amounts });
    assert.deepEqual(shown, {}, "a mismatched payment cannot carry the result");
    await show(second);
    assert.deepEqual(shown, {}, "a result never follows a wallet to a different sell");
    assert.deepEqual(tapeNamesWanted(), [second.position]);
    await act(async () => learnTapeName(second.position, { profile: null, sellReturn: loss }));
    assert.deepEqual(shown, { [second.position]: loss });
    await show(first);
    assert.deepEqual(shown, { [first.position]: gain });
    assert.deepEqual(tapeNamesWanted(), [], "reuse a cursor the tape has already read");
    assert.equal(requests.length, 0, "no batch reads for live-only fills");
    state = afterRefresh(state, { kind: "rows", rows: [first], next: null, provenance: parseInfraProvenance(body.provenance), lagging: false }, activityKey);
    await show(first);
    assert.deepEqual(shown, { [first.position]: gain }, "the live result stays until the confirmed read answers");
    const resolve = requests.shift();
    assert.ok(resolve);
    await act(async () => {
      resolve(Response.json({ profiles: { [`${first.actor}:${first.timestampMs}`]: null }, sellReturns: {} }));
      await settleQueries(client);
    });
    assert.deepEqual(shown, {}, "a confirmed answer withholding the result supersedes the tape");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    forgetTapeNames();
  }
});
