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
type Answer = Readonly<{ status: number; code: string | undefined; body: unknown }>;

/** The subjects the writes were counted on. */
const counted = new Set<string | undefined>();

async function withChart(run: (chart: ReturnType<typeof chartOf>) => Promise<void>): Promise<void> {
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
    await run(chartOf(routes));
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}

function chartOf(routes: ReturnType<typeof createChartSetupRoutes>) {
  /** A page of its own for each write, unless the body names one. */
  const page = () => ({ writer: randomUUID(), sequence: 1 });
  const call = async (handler: typeof routes.read, as: Person, method: string, path: string, body?: object): Promise<Answer> => {
    const response = await handler(new Request(`${ORIGIN}${CHART_SETUP_PATH}${path}`, {
      method,
      headers: { authorization: `Bearer ${as}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify({ owner: PEOPLE[as], ...page(), ...body }) } : {}),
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
  ({ id, tool: "line", points: [{ at: 1_767_000_000_000, price: 0.004725, unit: "usd", quote: "0x2::sui::SUI" }], ...more });
const ids = (setup: Readonly<{ drawings?: readonly { id: string }[] }>) => setup.drawings?.map(({ id }) => id);

test("settings follow the account, one change at a time, and nobody else's", { skip }, () => withChart(async ({ read, save }) => {
  assert.deepEqual(await read("kai"), { owner: PEOPLE.kai, saved: false, layout_id: null, settings: {}, layouts: [] });
  assert.equal((await save("kai", { layout_id: null, settings: { style: "heikin-ashi", indicators: "MA,RSI" } })).status, 204);
  // Two devices changing different settings at once both keep theirs.
  const both = await Promise.all([
    save("kai", { layout_id: null, settings: { style: "line" } }),
    save("kai", { layout_id: null, settings: { "min-trade": "100", indicators: null } }),
  ]);
  assert.deepEqual(both.map(({ status }) => status), [204, 204]);
  const kai = await read("kai");
  assert.deepEqual([kai.saved, kai.settings], [true, { style: "line", "min-trade": "100" }]);
  assert.equal((await read("nova")).saved, false);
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
    owner: PEOPLE.kai, saved: true, layout_id: scalping, settings: { style: "candles" },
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

test("drawings are kept by coin, and two devices never write over each other's", { skip }, () => withChart(async ({ read, draw }) => {
  assert.deepEqual((await read("kai", COIN)).drawings, []);
  assert.equal((await read("kai")).drawings, undefined);
  // The page's own fields come back as they were sent, for a tool the server has never heard of too.
  const channel = line("b", { tool: "channel", color: "#ff4d9d", text: "Top 🚀", locked: true });
  await draw("kai", { put: [line("a"), channel] });
  assert.deepEqual((await read("kai", COIN)).drawings, [line("a"), channel]);

  await Promise.all([draw("kai", { put: [line("phone")] }), draw("kai", { put: [line("desk")], remove: ["b"] })]);
  assert.deepEqual(ids(await read("kai", COIN))?.toSorted(), ["a", "desk", "phone"]);
  // A moved line keeps its place in the order.
  const moved = line("a", { points: [{ at: 1, price: 2, unit: "quote", quote: "q" }] });
  await draw("kai", { put: [moved] });
  assert.deepEqual((await read("kai", COIN)).drawings?.[0], moved);

  await draw("kai", { coin: "0x2::sui::SUI", put: [line("a")] });
  assert.deepEqual(ids(await read("kai", `0x${"2".padStart(64, "0")}::sui::SUI`)), ["a"], "any spelling of a coin is that coin");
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

test("a late copy of a write never undoes what came after it", { skip }, () => withChart(async ({ read, save, saveLayout, removeLayout, draw }) => {
  const phone = randomUUID();
  const layout = randomUUID();
  // The phone's writes, each answered; then another device's; then every one of the phone's arrives once more.
  const late = [
    () => draw("kai", { writer: phone, sequence: 1, put: [line("gone"), line("moved")] }),
    () => saveLayout("kai", layout, { writer: phone, sequence: 2, name: "Scalping", settings: { style: "bars" } }),
    () => save("kai", { writer: phone, sequence: 3, layout_id: layout, settings: { style: "line" } }),
  ];
  for (const write of late) assert.equal((await write()).status, 204);
  const moved = line("moved", { color: "#fff" });
  await draw("kai", { remove: ["gone"], put: [moved] });
  await saveLayout("kai", layout, { name: "Fast" });
  await save("kai", { layout_id: layout, settings: { style: "area" } });
  await save("kai", { layout_id: null });
  const before = await read("kai", COIN);
  assert.deepEqual([before.drawings, before.layout_id, before.layouts], [[moved], null, [{ layout_id: layout, name: "Fast", settings: { style: "area" } }]]);
  for (const write of late) assert.equal((await write()).status, 204, "answered, so the phone moves on");
  assert.deepEqual(await read("kai", COIN), before);
  // Making a layout that is there changes nothing, from any page.
  assert.equal((await saveLayout("kai", layout, { name: "Scalping", settings: {} })).status, 204);
  assert.deepEqual(await read("kai", COIN), before);

  await removeLayout("kai", layout);
  await late[1]!();
  assert.deepEqual((await read("kai")).layouts, []);
  // The phone's next write counts, and a refused one does not use up its place.
  assert.equal((await save("kai", { writer: phone, sequence: 4, layout_id: layout })).code, "not_found");
  assert.equal((await save("kai", { writer: phone, sequence: 4, layout_id: null, settings: { style: "line" } })).status, 204);
  assert.deepEqual((await read("kai")).settings, { style: "line" });
}));

test("writes at the same moment cannot pass a limit together", { skip }, () => withChart(async ({ read, saveLayout, draw }) => {
  await draw("kai", { put: Array.from({ length: CHART_DRAWINGS_PER_COIN - 1 }, (_, n) => line(`d${n}`)) });
  for (let n = 1; n < CHART_LAYOUTS_MAX; n++) await saveLayout("kai", randomUUID(), { name: `L${n}`, settings: {} });
  const pairs = await Promise.all([
    draw("kai", { put: [line("x")] }), draw("kai", { put: [line("y")] }),
    saveLayout("kai", randomUUID(), { name: "X", settings: {} }), saveLayout("kai", randomUUID(), { name: "Y", settings: {} }),
  ]);
  assert.deepEqual(pairs.map(({ status }) => status).toSorted(), [204, 204, 409, 409]);
  const kai = await read("kai", COIN);
  assert.deepEqual([kai.drawings?.length, kai.layouts.length], [CHART_DRAWINGS_PER_COIN, CHART_LAYOUTS_MAX]);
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
    save("kai", { writer: "phone", layout_id: null }),
    save("kai", { sequence: 0, layout_id: null }),
    draw("kai", { coin: "   ", put: [line("a")] }),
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
  assert.deepEqual([kai.saved, kai.layouts, kai.drawings], [false, [], []]);
  // Counted on the account, which every way of signing in shares, and not on the sign-in.
  assert.deepEqual([...counted], [PEOPLE.kai]);
}));
