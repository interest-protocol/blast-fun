import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import {
  CHART_COIN_DRAWINGS_BYTES,
  CHART_DRAWING_BYTES,
  CHART_DRAWINGS_BYTES,
  CHART_DRAWINGS_PER_COIN,
  CHART_LAYOUTS_MAX,
  CHART_SETTINGS_BYTES,
  CHART_SETTINGS_MAX,
  CHART_SETUP_PATH,
  chartSetupSchema,
} from "@blast/core/modules/social/contracts/chart-setup.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { createChartSetupRoutes } from "./route.ts";

/** The chart's setup over the web migrations, as the web runtime role `blast_web`. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const COIN = `0x${"ab".repeat(32)}::lofi::LOFI`;
const coinNumber = (n: number) => `0x${n.toString(16).padStart(64, "0")}::coin::COIN`;
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 8, statementTimeoutMs: 10_000 };
const PEOPLE = { kai: uuid(0xa01), nova: uuid(0xa02) };
type Person = keyof typeof PEOPLE;
type Numbers = Readonly<{ generation: number; revision: number }>;
type Answer = Readonly<{ status: number; code: string | undefined; body: unknown }>;

/** The subjects the writes were counted on. */
const counted = new Set<string | undefined>();

async function withChart(run: (chart: ReturnType<typeof chartOf>, admin: ReturnType<typeof createPool>) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 2 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL_SETTINGS, "chart-setup-test");
  try {
    for (const [callsign, id] of Object.entries(PEOPLE)) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at, privacy, sharing_since)
         VALUES ($1, $2, $3, now(), now(), 'public', now())`, [id, `did:privy:${callsign}`, callsign]);
    }
    const limiter = new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "chart-setup-fixture-pepper-0123456789" });
    const routes = createChartSetupRoutes({
      kit: createSocialRouteKit({
        tradingVisible: () => true,
        expectedOrigin: ORIGIN,
        // The bearer token is the callsign: the real verifier has its own tests.
        verifyAccessToken: async (token) => ({ appId: "test", expiration: 0, issuedAt: 0, issuer: "privy.io", sessionId: "s-1", userId: `did:privy:${token}` }),
        // A test writes more in a second than a reader in a minute.
        limiter: { consume: async (bucket, subject) => {
          if (bucket !== "social_chart_setup") return limiter.consume(bucket, subject);
          counted.add(subject.accountId);
          return { bucket, policyVersion: 1, allowed: true, limit: 120, remaining: 120, retryAfterSeconds: 0 };
        } },
        accounts: new PostgresSocialAccounts(() => web),
        primary: () => web,
      }),
      database: () => autocommitReader(web, "social", { label: "test" }),
    });
    await run(chartOf(routes, admin), admin);
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}

function chartOf(routes: ReturnType<typeof createChartSetupRoutes>, admin: ReturnType<typeof createPool>) {
  /** The account's own numbers, as a page that has just read them, unless the body names others. */
  const numbers = async (as: Person): Promise<Numbers> =>
    (await admin.query<Numbers>("SELECT generation, revision::int FROM social_chart_setups WHERE account_id = $1", [PEOPLE[as]])).rows[0] ?? { generation: 0, revision: 0 };
  const call = async (handler: typeof routes.read, as: Person, method: string, path: string, body?: object): Promise<Answer> => {
    const response = await handler(new Request(`${ORIGIN}${CHART_SETUP_PATH}${path}`, {
      method,
      headers: { authorization: `Bearer ${as}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: jsonOf({ owner: PEOPLE[as], ...await numbers(as), ...body }) } : {}),
    }), testClient());
    const text = await response.text();
    const parsed = text ? JSON.parse(text) as { error?: { code: string } } : null;
    return { status: response.status, code: parsed?.error?.code, body: parsed };
  };
  return {
    read: async (as: Person, coin?: string) => {
      const answer = await call(routes.read, as, "GET", coin === undefined ? "" : `?coin=${encodeURIComponent(coin)}`);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      return chartSetupSchema.parse(answer.body);
    },
    save: (as: Person, body: object) => call(routes.save, as, "PUT", "", body),
    saveLayout: (as: Person, id: string, body: object) => call(routes.saveLayout, as, "PUT", `/layouts/${id}`, body),
    removeLayout: (as: Person, id: string, body: object = {}) => call(routes.removeLayout, as, "DELETE", `/layouts/${id}`, body),
    draw: (as: Person, body: object) => call(routes.saveDrawings, as, "PUT", "/drawings", { coin: COIN, ...body }),
  };
}

const line = (id: string, more: object = {}) =>
  ({ id, tool: "line", points: [{ at: 1_761_000_000_000, price: 0.004725, unit: "usd", quote: "0x2::sui::SUI" }], ...more });
/** JavaScript cannot write a number that it reads as infinite. */
const jsonOf = (body: object) => JSON.stringify(body).replaceAll('"1e400"', "[1e400]");
const ids = (setup: Readonly<{ drawings?: readonly { id: string }[] }>) => setup.drawings?.map(({ id }) => id);

test("settings follow the account, one change at a time, and nobody else's", { skip }, () => withChart(async ({ read, save }) => {
  assert.deepEqual(await read("kai"), { owner: PEOPLE.kai, generation: 0, revision: 0, layout_id: null, settings: {}, layouts: [] });
  assert.equal((await save("kai", { layout_id: null, settings: { style: "heikin-ashi", indicators: "MA,RSI" } })).status, 204);
  assert.equal((await save("kai", { layout_id: null, settings: { "min-trade": "100", indicators: null } })).status, 204);
  assert.deepEqual(await read("kai"), { owner: PEOPLE.kai, generation: 0, revision: 2, layout_id: null, settings: { style: "heikin-ashi", "min-trade": "100" }, layouts: [] });
  assert.deepEqual([(await read("nova")).revision, (await read("nova")).settings], [0, {}]);
}));

test("a named layout keeps its own settings, and the one that is on follows the account", { skip }, () => withChart(async ({ read, save, saveLayout, removeLayout }) => {
  const [scalping, swing] = [randomUUID(), randomUUID()];
  await save("kai", { layout_id: null, settings: { style: "candles" } });
  assert.equal((await saveLayout("kai", scalping, { name: " Scalping ", settings: { indicators: "MA" } })).status, 204);
  assert.equal((await saveLayout("kai", swing, { name: "Swing", settings: { indicators: "RSI" } })).status, 204);
  assert.equal((await read("kai")).layout_id, swing, "a new layout is on");

  assert.equal((await save("kai", { layout_id: scalping, settings: { style: "bars" } })).status, 204);
  assert.equal((await saveLayout("kai", swing, { name: "Swing 4h" })).status, 204, "renamed");
  const kai = await read("kai");
  assert.deepEqual(kai, {
    owner: PEOPLE.kai, generation: 0, revision: 5, layout_id: scalping, settings: { style: "candles" },
    layouts: [
      { layout_id: scalping, name: "Scalping", settings: { indicators: "MA", style: "bars" } },
      { layout_id: swing, name: "Swing 4h", settings: { indicators: "RSI" } },
    ],
  });

  // Another account's layout is not there to turn on, rename or remove.
  assert.equal((await save("nova", { layout_id: scalping })).code, "not_found");
  assert.equal((await saveLayout("nova", scalping, { name: "Mine" })).code, "not_found");
  assert.equal((await removeLayout("nova", scalping)).status, 204);
  assert.deepEqual(await read("kai"), kai);

  assert.equal((await removeLayout("kai", scalping)).status, 204);
  assert.equal((await removeLayout("kai", scalping)).status, 204, "once more changes nothing");
  const after = await read("kai");
  assert.deepEqual([after.layout_id, after.settings, after.layouts.map(({ name }) => name)], [null, { style: "candles" }, ["Swing 4h"]]);
  // A device that still shows it is told, and does not bring it back.
  assert.equal((await save("kai", { layout_id: scalping, settings: { style: "line" } })).code, "not_found");
  assert.equal((await read("kai")).layouts.length, 1);
}));

test("drawings are kept by coin, and changed one at a time", { skip }, () => withChart(async ({ read, draw }) => {
  assert.deepEqual((await read("kai", COIN)).drawings, []);
  assert.equal((await read("kai")).drawings, undefined);
  // The page's own fields come back as they were sent, for a tool the server has never heard of too.
  const channel = line("b", { tool: "channel", color: "#ff4d9d", text: "Top 🚀", locked: true });
  await draw("kai", { put: [line("a"), channel] });
  assert.deepEqual((await read("kai", COIN)).drawings, [line("a"), channel]);

  await draw("kai", { put: [line("desk")], remove: ["b"] });
  await draw("kai", { put: [line("phone")] });
  assert.deepEqual(ids(await read("kai", COIN)), ["a", "desk", "phone"]);
  // A moved line keeps its place in the order.
  const moved = line("a", { points: [{ at: 1, price: 2, unit: "quote", quote: "q" }] });
  await draw("kai", { put: [moved] });
  assert.deepEqual((await read("kai", COIN)).drawings?.[0], moved);

  await draw("kai", { coin: "0x2::sui::SUI", put: [line("a")] });
  assert.deepEqual(ids(await read("kai", `0x${"2".padStart(64, "0")}::sui::SUI`)), ["a"], "any spelling of a coin is that coin");
  await draw("kai", { coin: "0x2::_token::_TOKEN", put: [line("a")] });
  assert.deepEqual(ids(await read("kai", "0x2::_token::_TOKEN")), ["a"], "every name Move allows");
  assert.equal((await read("kai", COIN)).drawings?.length, 3);
  assert.deepEqual((await read("nova", COIN)).drawings, []);
}));

test("full is refused whole, and removing makes room", { skip }, () => withChart(async ({ read, save, saveLayout, draw }) => {
  const full = Array.from({ length: CHART_DRAWINGS_PER_COIN }, (_, n) => line(`d${n}`));
  assert.equal((await draw("kai", { put: full })).status, 204);
  assert.deepEqual(ids(await read("kai", COIN)), full.map(({ id }) => id), "in the order they were sent");
  assert.equal((await draw("kai", { put: [line("more")] })).code, "chart_drawing_limit");
  assert.equal((await draw("kai", { put: [line("d0"), line("more")], remove: ["d1"] })).status, 204);

  const wide = (id: string) => line(id, { text: "x".repeat(15_000) });
  const wides = (from: number) => [0, 1, 2, 3].map((n) => wide(`w${from + n}`));
  const statuses: number[] = [];
  for (let from = 0; from * 15_000 < CHART_COIN_DRAWINGS_BYTES; from += 4) statuses.push((await draw("nova", { put: wides(from) })).status);
  assert.deepEqual([statuses[0], statuses.at(-1)], [204, 409], "one coin");
  statuses.length = 0;
  for (let coin = 0; coin * 60_000 < CHART_DRAWINGS_BYTES; coin++) statuses.push((await draw("nova", { coin: coinNumber(coin), put: wides(0) })).status);
  assert.deepEqual([statuses[0], statuses.at(-1)], [204, 409], "all coins");
  assert.equal((await draw("nova", { coin: coinNumber(0), remove: ["w0", "w1", "w2", "w3"] })).status, 204);

  for (let n = 0; n < CHART_LAYOUTS_MAX; n++) assert.equal((await saveLayout("kai", randomUUID(), { name: `L${n}`, settings: {} })).status, 204);
  const before = await read("kai");
  assert.equal((await saveLayout("kai", randomUUID(), { name: "One more", settings: {} })).code, "chart_layout_limit");
  assert.deepEqual(await read("kai"), before);

  const many = (from: number) => Object.fromEntries(Array.from({ length: CHART_SETTINGS_MAX }, (_, n) => [`s${from + n}`, "1"]));
  assert.equal((await save("kai", { layout_id: null, settings: many(0) })).status, 204);
  assert.equal((await save("kai", { layout_id: null, settings: many(CHART_SETTINGS_MAX) })).code, "invalid_request", "changes cannot add up past the limit");
  // Bytes, not characters: what the settings take, a layout takes too.
  assert.equal((await save("nova", { layout_id: null, settings: { a: "字".repeat(CHART_SETTINGS_BYTES / 3) } })).code, "invalid_request");
  const settings = { a: "字".repeat(CHART_SETTINGS_BYTES / 3 - 10) };
  assert.equal((await save("nova", { layout_id: null, settings })).status, 204);
  assert.equal((await saveLayout("nova", randomUUID(), { name: "Wide", settings })).status, 204);
}));

test("a write takes effect once, and never after a change its page has not seen", { skip }, () => withChart(async ({ read, save, saveLayout, removeLayout, draw }) => {
  const [first, second] = [randomUUID(), randomUUID()];
  const writes = [
    () => saveLayout("kai", first, { generation: 0, revision: 0, name: "Scalping", settings: { style: "bars", grid: "on" } }),
    () => saveLayout("kai", second, { generation: 0, revision: 1, name: "Swing", settings: {} }),
    () => draw("kai", { generation: 0, revision: 2, put: [line("moved"), line("removed")] }),
    () => save("kai", { generation: 0, revision: 3, layout_id: null, settings: { style: "line" } }),
    () => save("kai", { generation: 0, revision: 4, layout_id: first, settings: { style: "area", grid: null } }),
    () => draw("kai", { generation: 0, revision: 5, put: [line("moved", { color: "#fff" })], remove: ["removed"] }),
    () => saveLayout("kai", first, { generation: 0, revision: 6, name: "Fast" }),
    () => removeLayout("kai", second, { generation: 0, revision: 7 }),
  ];
  for (const write of writes) assert.equal((await write()).status, 204);
  const saved = await read("kai", COIN);
  assert.deepEqual(saved, {
    owner: PEOPLE.kai, generation: 0, revision: writes.length, layout_id: first, settings: { style: "line" },
    layouts: [{ layout_id: first, name: "Fast", settings: { style: "area" } }], drawings: [line("moved", { color: "#fff" })],
  });
  // Every copy once more, in both orders.
  for (const write of [...writes, ...writes.toReversed()]) {
    const { status, code } = await write();
    assert.deepEqual([status, code], [409, "chart_setup_changed"]);
  }
  // A page ahead of the server is as wrong as one behind.
  for (const revision of [writes.length + 1, Number.MAX_SAFE_INTEGER]) {
    assert.equal((await save("kai", { revision, layout_id: null })).code, "chart_setup_changed");
  }
  assert.deepEqual(await read("kai", COIN), saved);
}));

test("of two devices that change the same revision one is accepted, and the other sees why", { skip }, () => withChart(async ({ read, save, draw }) => {
  await save("kai", { layout_id: null, settings: { style: "candles" } });
  for (let round = 0; round < 10; round++) {
    const { generation, revision } = await read("kai");
    const pair = await Promise.all(["phone", "desk"].map(async (device) =>
      ({ device, answer: await save("kai", { generation, revision, layout_id: null, settings: { style: `${device}-${round}` } }) })));
    const accepted = pair.filter(({ answer }) => answer.status === 204);
    assert.equal(accepted.length, 1);
    assert.equal(pair.find(({ answer }) => answer.status !== 204)?.answer.code, "chart_setup_changed");
    const now = await read("kai");
    assert.deepEqual([now.revision, now.settings], [revision + 1, { style: `${accepted[0]!.device}-${round}` }]);
  }
  // The refused one reads again and makes its change on that, at once: no clock holds it back.
  assert.equal((await save("kai", { layout_id: null, settings: { style: "mine" } })).status, 204);
  assert.deepEqual((await read("kai")).settings, { style: "mine" });

  // Drawn on the phone, the answer lost, deleted on the computer: the phone's copy does not bring it back.
  const { generation, revision } = await read("kai");
  const add = () => draw("kai", { generation, revision, put: [line("x")] });
  assert.equal((await add()).status, 204);
  assert.equal((await draw("kai", { remove: ["x"] })).status, 204);
  assert.equal((await add()).code, "chart_setup_changed");
  assert.deepEqual((await read("kai", COIN)).drawings, []);
}));

test("the first save of a new account is accepted from one of two tabs", { skip }, () => withChart(async ({ read, save, draw }) => {
  const first = { generation: 0, revision: 0 };
  const answers = await Promise.all([
    save("kai", { ...first, layout_id: null, settings: { style: "line" } }),
    draw("kai", { ...first, put: [line("a")] }),
  ]);
  assert.deepEqual(answers.map(({ status }) => status).toSorted(), [204, 409]);
  assert.equal(answers.find(({ status }) => status === 409)?.code, "chart_setup_changed");
  const kai = await read("kai", COIN);
  assert.deepEqual([kai.revision, kai.settings, ids(kai)], answers[0]!.status === 204 ? [1, { style: "line" }, []] : [1, {}, ["a"]]);
}));

test("a write that waited while the account was closed is refused", { skip }, () => withChart(async ({ draw }, admin) => {
  const closing = await admin.connect();
  try {
    await closing.query("BEGIN");
    await closing.query("UPDATE social_accounts SET deleted_at = now(), privacy = 'private', sharing_since = NULL, portfolio_public = false WHERE account_id = $1", [PEOPLE.kai]);
    const waiting = draw("kai", { put: [line("a")] });
    // Let in while the account was open, it now waits for the closing to end.
    const blocked = "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
    for (let tries = 0; !(await admin.query(blocked)).rowCount; tries++) {
      assert.ok(tries < 100, "the write never waited");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await closing.query("COMMIT");
    const { status, code } = await waiting;
    assert.deepEqual([status, code], [409, "account_required"]);
  } finally {
    closing.release();
  }
  assert.equal((await admin.query("SELECT 1 FROM social_chart_setups UNION ALL SELECT 1 FROM social_chart_drawings")).rowCount, 0);
}));

test("a late selection never turns on a layout after the one that was on is deleted", { skip }, () => withChart(async ({ read, save, saveLayout, removeLayout }) => {
  const [older, on] = [randomUUID(), randomUUID()];
  await saveLayout("kai", older, { name: "Older", settings: {} });
  await saveLayout("kai", on, { name: "On", settings: {} });
  const { generation, revision } = await read("kai");
  // Sent now, and it arrives after the other device's delete.
  const select = () => save("kai", { generation, revision, layout_id: older });
  assert.equal((await removeLayout("kai", on)).status, 204);
  assert.equal((await select()).code, "chart_setup_changed");
  assert.equal((await read("kai")).layout_id, null);
}));

test("a refused write never applies after its correction", { skip }, () => withChart(async ({ read, draw }) => {
  await draw("kai", { put: Array.from({ length: CHART_DRAWINGS_PER_COIN }, (_, n) => line(`d${n}`)) });
  const { generation, revision } = await read("kai");
  const tooMany = () => draw("kai", { generation, revision, remove: ["d0"], put: [line("y"), line("z")] });
  assert.equal((await tooMany()).code, "chart_drawing_limit");
  assert.equal((await read("kai")).revision, revision, "refused, so the number is still free");
  assert.equal((await tooMany()).code, "chart_drawing_limit", "a copy before the correction is refused the same way");
  const moved = line("d0", { color: "#fff" });
  assert.equal((await draw("kai", { generation, revision, remove: ["d1"], put: [moved] })).status, 204);
  assert.equal((await tooMany()).code, "chart_setup_changed", "there is room now, and it still does not apply");
  const { drawings } = await read("kai", COIN);
  assert.deepEqual([drawings?.length, drawings?.[0]], [CHART_DRAWINGS_PER_COIN - 1, moved]);
}));

test("nothing from before the account was erased comes back, and saving works at once after", { skip }, () => withChart(async ({ read, save, saveLayout, removeLayout, draw }, admin) => {
  const erase = async (as: Person) => {
    // Signing up again keeps the account's id and removes the record of the deletion.
    await admin.query("INSERT INTO social_account_deletions (account_id, privacy, portfolio_public) VALUES ($1, 'public', true)", [PEOPLE[as]]);
    await admin.query("UPDATE social_account_deletions SET erased_at = now() WHERE account_id = $1", [PEOPLE[as]]);
    await admin.query("DELETE FROM social_account_deletions WHERE account_id = $1", [PEOPLE[as]]);
  };
  const layout = randomUUID();
  await saveLayout("kai", layout, { name: "Scalping", settings: { style: "bars" } });
  await draw("kai", { put: [line("a")] });
  const before = await read("kai", COIN);
  await erase("kai");
  const empty = { owner: PEOPLE.kai, generation: 1, revision: 0, layout_id: null, settings: {}, layouts: [], drawings: [] };
  assert.deepEqual(await read("kai", COIN), empty);
  // Whatever number the queued write had, also one the new setup will reach.
  for (const revision of [0, 1, before.revision]) {
    const old = { generation: before.generation, revision };
    for (const answer of [
      await save("kai", { ...old, layout_id: null, settings: { style: "line" } }),
      await saveLayout("kai", layout, { ...old, name: "Scalping", settings: { style: "bars" } }),
      await removeLayout("kai", layout, old),
      await draw("kai", { ...old, put: [line("a")] }),
    ]) assert.deepEqual([answer.status, answer.code], [409, "chart_setup_changed"]);
  }
  assert.deepEqual(await read("kai", COIN), empty);
  assert.equal((await save("kai", { generation: 1, revision: 0, layout_id: null, settings: { style: "line" } })).status, 204);
  assert.deepEqual((await read("kai")).settings, { style: "line" });
  await erase("kai");
  assert.deepEqual(await read("kai", COIN), { ...empty, generation: 2 });

  // An account that had saved nothing: its first write may be the one that was waiting.
  await erase("nova");
  assert.equal((await draw("nova", { generation: 0, revision: 0, put: [line("a")] })).code, "chart_setup_changed");
  assert.deepEqual((await read("nova", COIN)).drawings, []);
}));

test("what cannot be stored, or belongs to another account, is refused before anything is written", { skip }, () => withChart(async ({ read, save, saveLayout, removeLayout, draw }) => {
  counted.clear();
  const refused = [
    save("kai", { owner: PEOPLE.nova, layout_id: null, settings: { style: "line" } }),
    save("kai", { layout_id: null, settings: { "Not A Name": "1" } }),
    save("kai", { layout_id: null, settings: { style: "nul \0" } }),
    save("kai", { settings: { style: "line" } }),
    saveLayout("kai", randomUUID(), { name: "   ", settings: {} }),
    saveLayout("kai", randomUUID(), { name: "two\nlines", settings: {} }),
    saveLayout("kai", randomUUID(), { name: "two\u2028lines", settings: {} }),
    saveLayout("kai", randomUUID(), { name: "\u200b\u3164", settings: {} }),
    removeLayout("kai", randomUUID(), { owner: PEOPLE.nova }),
    saveLayout("kai", randomUUID(), { name: "\u2800", settings: {} }),
    saveLayout("kai", randomUUID(), { name: "\u0301", settings: {} }),
    save("kai", { revision: 1.5, layout_id: null }),
    save("kai", { generation: undefined, layout_id: null }),
    save("kai", { layout_id: null, settings: JSON.parse('{"__proto__":"1","style":"line"}') as object }),
    draw("kai", { put: [line("a", JSON.parse('{"style":{"__proto__":{"a":1}}}') as object)] }),
    draw("kai", { put: [JSON.parse('{"id":"a","tool":"line","points":[],"__proto__":{"a":1}}') as object] }),
    draw("kai", { put: [line("a", { points: "1e400" })] }),
    draw("kai", { put: [line("a", { points: JSON.parse("[".repeat(1_000) + "]".repeat(1_000)) as unknown })] }),
    draw("kai", { coin: "   ", put: [line("a")] }),
    draw("kai", { coin: "0x2::a::B<\0>", put: [line("a")] }),
    draw("kai", { coin: "0x2::a::B<0x2::c::D\0>", put: [line("a")] }),
    draw("kai", { coin: "0x2::a::1B", put: [line("a")] }),
    draw("kai", { put: [line("a", { text: "字".repeat(CHART_DRAWING_BYTES / 3) })] }),
    saveLayout("kai", randomUUID(), { owner: PEOPLE.nova, name: "Theirs", settings: {} }),
    draw("kai", { owner: PEOPLE.nova, put: [line("a")] }),
    draw("kai", { put: [line("a"), line("a")] }),
    draw("kai", { put: [line("a", { text: "\ud800" })] }),
    draw("kai", { put: [line("a", { text: "x".repeat(CHART_DRAWING_BYTES) })] }),
  ];
  for (const answer of await Promise.all(refused)) assert.deepEqual([answer.status, answer.code], [400, "invalid_request"]);
  assert.equal((await saveLayout("kai", "not-an-id", { name: "A", settings: {} })).code, "invalid_parameter");
  const kai = await read("kai", COIN);
  assert.deepEqual([kai.revision, kai.layouts, kai.drawings], [0, [], []]);
  // Counted on the account, which every way of signing in shares, and not on the sign-in.
  assert.deepEqual([...counted], [PEOPLE.kai]);
}));
