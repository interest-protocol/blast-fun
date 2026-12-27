import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import {
  accountBlocksSchema,
  accountReportedSchema,
  COIN_MESSAGE_STRANGERS_PER_DAY,
  COIN_MESSAGES_PER_DAY,
  coinMessageSentSchema,
  coinMessagesPageSchema,
  coinMessageUnreadSchema,
} from "@blast/core/modules/social/contracts/coin-messages.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { FIXTURE_PRESALE_ID, rebuildChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { createCoinMessageRoutes } from "./route.ts";
import type { SentCoin } from "./store.ts";

/** Direct messages and blocks over the web migrations, as the web runtime role `blast_web`. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const BASE = "/api/social/me";
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 8, statementTimeoutMs: 10_000 };
const PEOPLE = ["kai", "nova", ...Array.from({ length: COIN_MESSAGE_STRANGERS_PER_DAY + 1 }, (_, n) => `extra_${n}`)];
const idOf = (callsign: string) => uuid(0xa00 + PEOPLE.indexOf(callsign));

type Call = (as: string, method: string, path: string, body?: unknown) => Promise<{ status: number; body: unknown; code: string | undefined }>;

/** What the next send reads of its coin. */
let coin: SentCoin = { marketCapUsd: null, onPad: false };

async function withMessages(run: (call: Call, admin: Pool) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL_SETTINGS, "coin-messages-test");
  try {
    await rebuildChainRead(admin);
    for (const callsign of PEOPLE) {
      await admin.query(
        `INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at, privacy, sharing_since)
         VALUES ($1, $2, $3, now(), now(), 'public', now())`,
        [idOf(callsign), `did:privy:${callsign}`, callsign],
      );
    }
    const routes = createCoinMessageRoutes({
      kit: createSocialRouteKit({
        tradingVisible: () => true,
        expectedOrigin: ORIGIN,
        // The bearer token is the callsign: the real verifier has its own tests.
        verifyAccessToken: async (token) => ({ appId: "test", expiration: 0, issuedAt: 0, issuer: "privy.io", sessionId: "s-1", userId: `did:privy:${token}` }),
        limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "coin-messages-fixture-pepper-0123456789" }),
        accounts: new PostgresSocialAccounts(() => web),
        primary: () => web,
      }),
      database: () => autocommitReader(web, "social", { label: "test" }),
      sentCoinOf: async () => coin,
      findBlockedTerm: async (text) => (text.includes("forbidden") ? "forbidden" : null),
    });
    const handlerOf = (method: string, path: string) => {
      if (path.startsWith(`${BASE}/blocks`)) return method === "GET" ? routes.blocks : method === "PUT" ? routes.block : routes.unblock;
      if (path === `${BASE}/reports`) return routes.report;
      if (path === `${BASE}/messages/unread`) return routes.unread;
      if (path === `${BASE}/messages/read`) return routes.markRead;
      if (path === `${BASE}/messages/accept`) return routes.accept;
      return method === "GET" ? routes.list : method === "POST" ? routes.send : routes.dismiss;
    };
    await run(async (as, method, path, body) => {
      const response = await handlerOf(method, `${BASE}${path.split("?")[0]}`)(new Request(`${ORIGIN}${BASE}${path}`, {
        method,
        headers: { authorization: `Bearer ${as}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }), testClient());
      const text = await response.text();
      const parsed = text === "" ? null : (JSON.parse(text) as { error?: { code: string } });
      return { status: response.status, body: parsed, code: parsed?.error?.code };
    }, admin);
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}

const message = (to: string, note?: string | null) => ({ message_id: randomUUID(), to, coin_key: FIXTURE_PRESALE_ID, note });
const box = async (call: Call, as: string, name: string, more = "") =>
  coinMessagesPageSchema.parse((await call(as, "GET", `/messages?box=${name}${more}`)).body);
const unread = async (call: Call, as: string) => {
  const counts = coinMessageUnreadSchema.parse((await call(as, "GET", "/messages/unread")).body);
  return [counts.unread, counts.unread_requests];
};
const follow = (admin: Pool, follower: string, target: string) => admin.query(
  "INSERT INTO social_follows (follower_account_id, target_kind, target_id, source) VALUES ($1, 'account', $2, 'user')",
  [idOf(follower), idOf(target)],
);

test("a stranger's one message is a request; a reply moves the talk to the inbox", { skip }, () =>
  withMessages(async (call) => {
    const first = message("nova", "  look at this  ");
    coin = { marketCapUsd: "4200.50", onPad: false };
    const sent = await call("kai", "POST", "/messages", first);
    coin = { marketCapUsd: "9000.00", onPad: false };
    assert.equal(sent.status, 201);
    const { at_ms } = coinMessageSentSchema.parse(sent.body);
    // A lost answer: the same send stores nothing more, and other content under its id is refused.
    assert.deepEqual(await call("kai", "POST", "/messages", first), { status: 200, body: sent.body, code: undefined });
    assert.equal((await call("kai", "POST", "/messages", { ...first, note: "other" })).code, "message_conflict");
    assert.equal((await call("extra_0", "POST", "/messages", first)).code, "message_conflict");

    assert.deepEqual((await box(call, "nova", "inbox")).messages, []);
    assert.deepEqual((await box(call, "nova", "requests")).messages, [{
      message_id: first.message_id,
      from: { callsign: "kai", display_name: null, avatar_url: null, verified: false },
      coin_key: FIXTURE_PRESALE_ID,
      note: "look at this",
      sent_market_cap_usd: "4200.50",
      at_ms,
      read: false,
    }]);
    assert.deepEqual(await unread(call, "nova"), [0, 1]);

    // Removing the request does not give the stranger a second one.
    assert.equal((await call("nova", "DELETE", `/messages/${first.message_id}`)).status, 204);
    assert.deepEqual(await unread(call, "nova"), [0, 0]);
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).code, "message_refused");

    assert.equal((await call("nova", "POST", "/messages", message("kai"))).status, 201);
    assert.deepEqual(await unread(call, "kai"), [1, 0]);
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).status, 201);
    assert.deepEqual(await unread(call, "nova"), [1, 0]);
  }));

test("accepting a person moves all their messages to the inbox, through a block and its undo", { skip }, () =>
  withMessages(async (call, admin) => {
    assert.equal((await call("nova", "POST", "/messages/accept", { from: "kai" })).code, "not_found");
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).status, 201);
    for (let n = 0; n < 2; n += 1) assert.equal((await call("nova", "POST", "/messages/accept", { from: "kai" })).status, 204);
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).status, 201);
    assert.deepEqual(await unread(call, "nova"), [2, 0]);
    assert.equal((await admin.query("SELECT 1 FROM social_follows")).rowCount, 0);
    await call("nova", "PUT", "/blocks/kai");
    assert.deepEqual(await unread(call, "nova"), [0, 0]);
    await call("nova", "DELETE", "/blocks/kai");
    assert.deepEqual(await unread(call, "nova"), [2, 0]);
  }));

test("pages keep their order, and only the reader marks or removes a message", { skip }, () =>
  withMessages(async (call, admin) => {
    await follow(admin, "nova", "kai");
    const ids: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const next = message("nova");
      ids.unshift(next.message_id);
      assert.equal((await call("kai", "POST", "/messages", next)).status, 201);
    }
    const first = await box(call, "nova", "inbox", "&limit=2");
    const second = await box(call, "nova", "inbox", `&limit=2&cursor=${first.next_cursor}`);
    assert.deepEqual([...first.messages, ...second.messages].map((row) => row.message_id), ids);
    assert.equal(second.next_cursor, null);

    await call("kai", "POST", "/messages/read", { message_ids: ids });
    await call("kai", "DELETE", `/messages/${ids[0]}`);
    assert.deepEqual(await unread(call, "nova"), [3, 0]);
    assert.equal((await call("nova", "POST", "/messages/read", { message_ids: ids.slice(0, 2) })).status, 204);
    assert.deepEqual(await unread(call, "nova"), [1, 0]);
    assert.equal((await call("nova", "GET", "/messages?cursor=nonsense")).code, "invalid_parameter");
  }));

test("a block hides the person and drops the follow, and the blocked person sees no difference", { skip }, () =>
  withMessages(async (call, admin) => {
    await follow(admin, "nova", "kai");
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).status, 201);
    for (let n = 0; n < 2; n += 1) assert.equal((await call("nova", "PUT", "/blocks/kai")).status, 204);
    assert.deepEqual(accountBlocksSchema.parse((await call("nova", "GET", "/blocks")).body).blocked.map((row) => row.callsign), ["kai"]);
    assert.deepEqual([(await box(call, "nova", "inbox")).messages, (await box(call, "nova", "requests")).messages], [[], []]);
    assert.deepEqual(await unread(call, "nova"), [0, 0]);
    assert.equal((await admin.query("SELECT 1 FROM social_follows")).rowCount, 0);
    assert.equal((await call("nova", "POST", "/messages", message("kai"))).code, "message_blocked");
    // Without the follow kai is a stranger who has written once, blocked or not.
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).code, "message_refused");
    // A stranger's first message, and one from somebody nova accepted, answer as if there were no block.
    await call("nova", "PUT", "/blocks/extra_0");
    const first = message("nova");
    const sent = await call("extra_0", "POST", "/messages", first);
    assert.equal(sent.status, 201);
    assert.deepEqual(await call("extra_0", "POST", "/messages", first), { ...sent, status: 200 });
    assert.equal((await call("extra_0", "POST", "/messages", message("nova"))).code, "message_refused");
    await call("nova", "POST", "/messages/accept", { from: "kai" });
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).status, 201);

    // An unblock brings back what came before the block, never what was sent during it.
    for (const name of ["kai", "extra_0"]) assert.equal((await call("nova", "DELETE", `/blocks/${name}`)).status, 204);
    assert.deepEqual(await unread(call, "nova"), [1, 0]);
    assert.equal((await call("nova", "POST", "/messages", message("kai"))).status, 201);
    assert.equal((await call("nova", "PUT", "/blocks/nova")).code, "cannot_block_self");
  }));

test("a person and each of their messages are reported once, by the one who got the message", { skip }, () =>
  withMessages(async (call, admin) => {
    const sent = message("nova", "buy this now");
    await call("kai", "POST", "/messages", sent);
    // Removed and blocked first: the report still finds the message.
    await call("nova", "DELETE", `/messages/${sent.message_id}`);
    await call("nova", "PUT", "/blocks/kai");
    const report = { callsign: "kai", message_id: sent.message_id, reason: " scam " };
    for (const [body, already_reported] of [[report, false], [{ ...report, reason: "again" }, true], [{ callsign: "kai" }, false], [{ callsign: "kai" }, true]] as const) {
      const answer = await call("nova", "POST", "/reports", body);
      assert.deepEqual([answer.status, accountReportedSchema.parse(answer.body)], [already_reported ? 200 : 201, { already_reported }]);
    }
    assert.equal((await call("extra_0", "POST", "/reports", report)).code, "not_found");
    assert.equal((await call("kai", "POST", "/reports", { callsign: "nova", message_id: sent.message_id })).code, "not_found");
    assert.equal((await call("kai", "POST", "/reports", { callsign: "kai" })).code, "cannot_report_self");
    const { rows } = await admin.query("SELECT message_id, reason FROM social_account_reports ORDER BY message_id NULLS LAST");
    assert.deepEqual(rows, [{ message_id: sent.message_id, reason: "scam" }, { message_id: null, reason: null }]);
  }));

test("a bad coin, note or person is refused and nothing is stored", { skip }, () =>
  withMessages(async (call, admin) => {
    for (const [body, code] of [
      [message("kai"), "cannot_message_self"],
      [message("nobody_here"), "not_found"],
      [{ ...message("nova"), coin_key: hex("dead") }, "not_found"],
      [{ ...message("nova"), coin_key: "blast" }, "invalid_request"],
      [message("nova", "claim at free-sui.com"), "message_note_invalid"],
      [message("nova", "two\nlines"), "message_note_invalid"],
      [message("nova", "x".repeat(281)), "message_note_invalid"],
      [message("nova", "a forbidden word"), "blocked_term"],
    ] as const) assert.equal((await call("kai", "POST", "/messages", body)).code, code, JSON.stringify(body));
    assert.equal((await admin.query("SELECT 1 FROM social_coin_messages")).rowCount, 0);
  }));

test("another launchpad's coin can be sent; one that could not be looked up asks for a retry", { skip }, () =>
  withMessages(async (call) => {
    const pad = { ...message("nova"), coin_key: `${hex("0bad")}::moon::MOON` };
    coin = { marketCapUsd: null, onPad: null };
    assert.equal((await call("kai", "POST", "/messages", pad)).code, "service_unavailable");
    coin = { marketCapUsd: "900.00", onPad: true };
    assert.equal((await call("kai", "POST", "/messages", pad)).status, 201);
    coin = { marketCapUsd: null, onPad: false };
    const [stored] = coinMessagesPageSchema.parse((await call("nova", "GET", "/messages?box=requests")).body).messages;
    assert.deepEqual([stored?.coin_key, stored?.sent_market_cap_usd], [pad.coin_key, "900.00"]);
    // A repeated send still finds its message while the pads can't be read.
    coin = { marketCapUsd: null, onPad: null };
    assert.equal((await call("kai", "POST", "/messages", pad)).status, 200);
    coin = { marketCapUsd: null, onPad: false };
  }));

test("a closed account's messages and blocks are gone, and a repeated send to it still finds its message", { skip }, () =>
  withMessages(async (call, admin) => {
    const sent = message("nova");
    assert.equal((await call("kai", "POST", "/messages", sent)).status, 201);
    await call("nova", "POST", "/messages", message("kai"));
    await admin.query("UPDATE social_accounts SET deleted_at = now(), sui_address = NULL, privacy = 'private', sharing_since = NULL, portfolio_public = false WHERE account_id = $1", [idOf("nova")]);
    assert.equal((await call("kai", "POST", "/messages", sent)).status, 200);
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).code, "not_found");
    assert.deepEqual(await unread(call, "kai"), [0, 0]);
  }));

test("daily limits hold for strangers and in total, also when sends race", { skip }, () =>
  withMessages(async (call, admin) => {
    const strangers = PEOPLE.filter((name) => name.startsWith("extra_"));
    const raced = await Promise.all(strangers.map((to) => call("kai", "POST", "/messages", message(to))));
    assert.deepEqual(raced.map(({ status }) => status).sort(), [...Array(COIN_MESSAGE_STRANGERS_PER_DAY).fill(201), 429]);
    // Someone who follows the sender is not a stranger.
    await follow(admin, "nova", "kai");
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).status, 201);
    await admin.query(
      `INSERT INTO social_coin_messages (message_id, sender_account_id, recipient_account_id, coin_key)
       SELECT gen_random_uuid(), $1, $2, $3 FROM generate_series(1, $4)`,
      [idOf("kai"), idOf("nova"), FIXTURE_PRESALE_ID, COIN_MESSAGES_PER_DAY - COIN_MESSAGE_STRANGERS_PER_DAY - 1],
    );
    assert.equal((await call("kai", "POST", "/messages", message("nova"))).code, "message_limit");
  }));
