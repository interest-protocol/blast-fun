import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { toBase58 } from "@mysten/sui/utils";
import type { Pool } from "pg";

import { SEND_SETTLES_WITHIN_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import { createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { airdropSendRequest, type AirdropSendRequest, type AirdropSendResponse } from "@blast/core/modules/social/contracts/airdrops.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";
import type { findPresaleTransaction } from "@blast/server/modules/sponsor/runtime.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

import { AIRDROP_ANSWER_WAIT_MS, claimAirdropSend, settleEarlierSends } from "./sends.ts";

const skip = !process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const NOW = Date.UTC(2026, 11, 25, 21);
const SENDER = `0x${"5e".repeat(32)}`;
let digests = 0;
const digest = () => toBase58(new Uint8Array(32).fill(0).with(31, digests += 1));

type Sui = Awaited<ReturnType<typeof findPresaleTransaction>>;
const SUCCESS = { status: "success", gasUsed: 1n } as unknown as Sui;
const FAILURE = { status: "failure", gasUsed: 1n } as unknown as Sui;

/** A disposable database reached as `blast_web`, and what Sui says of each digest; one it was not told of gets no answer. */
async function withServer(run: (server: Readonly<{
  web: Pool;
  sui: Map<string, Sui>;
  ask: (request: Partial<AirdropSendRequest> & Pick<AirdropSendRequest, "run_id">, at?: number) => Promise<AirdropSendResponse>;
}>) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const web = createRuntimePool(urlAs(database.url, "blast_web"), {
    connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 2_000, max: 4, statementTimeoutMs: 5_000,
  }, "airdrop-sends-test");
  const context: Pick<SocialRequestContext, "transaction"> = {
    transaction: (operation, options) => withTransaction(web, (transaction) => operation(transaction.forModule("social"), transaction), options),
  };
  const sui = new Map<string, Sui>();
  const find = (async (asked: string) => {
    const answer = sui.get(asked);
    if (!answer) throw new Error("no node answered");
    return answer;
  }) as typeof findPresaleTransaction;
  try {
    await run({
      web, sui,
      ask: async (request, at = NOW) => {
        const full = { sender: SENDER, batches: 2, ...request };
        await settleEarlierSends(context, full, find);
        return claimAirdropSend(context, full, at);
      },
    });
  } finally {
    await web.end();
    await database.drop();
  }
}

test("a hanging airdrop holds back the same wallet's next one, whichever browser starts it", { skip }, () => withServer(async ({ sui, ask }) => {
  const [first, second, lost, landed] = [randomUUID(), randomUUID(), digest(), digest()];
  assert.deepEqual(await ask({ run_id: first }), { status: "go" });
  assert.deepEqual(await ask({ run_id: first, send: { batch: 0, digest: landed } }), { status: "go" });
  assert.deepEqual(await ask({ run_id: first, send: { batch: 1, digest: lost } }), { status: "go" }, "its own batches go side by side");
  const held = { status: "waiting", run_id: first, sent: 0, unsure: 0, batches: 2 };
  assert.deepEqual(await ask({ run_id: second }), held, "before the wallet is asked");
  assert.deepEqual(await ask({ run_id: second, send: { batch: 0, digest: digest() } }), held, "and at the send");
  assert.deepEqual(await ask({ run_id: second, replaces: { run_id: first, sent: 1 } }), held, "no choice of the sender's passes one that may still land");
  assert.deepEqual(await ask({ run_id: first, send: { batch: 1, digest: digest() } }), held, "nor may its own batch go out as another transaction");
  assert.deepEqual(await ask({ run_id: first, send: { batch: 1, digest: lost } }), { status: "go" }, "the same bytes run once, so they may go again");
  assert.deepEqual(await ask({ run_id: randomUUID(), sender: `0x${"6f".repeat(32)}`, send: { batch: 0, digest: digest() } }), { status: "go" }, "another wallet is free");

  // A node that is not yet far enough past the send proves nothing.
  sui.set(landed, SUCCESS);
  sui.set(lost, { missingAtMs: NOW + SEND_SETTLES_WITHIN_MS });
  assert.deepEqual(await ask({ run_id: second }), { ...held, sent: 1 });
  sui.set(lost, { missingAtMs: NOW + SEND_SETTLES_WITHIN_MS + 1 });
  const stopped = { status: "paid_before", run_id: first, sent: 1, unsure: 0, batches: 2 };
  assert.deepEqual(await ask({ run_id: second }), stopped, "it paid some wallets, so its sender is asked");
  assert.deepEqual(await ask({ run_id: second, replaces: { run_id: randomUUID(), sent: 1 } }), stopped, "a yes to another airdrop is no yes to this one");
  assert.deepEqual(await ask({ run_id: second, replaces: { run_id: first, sent: 1 } }), { status: "go" });
  assert.deepEqual(await ask({ run_id: first, send: { batch: 1, digest: lost } }), { status: "go" }, "a look alone closes nothing");
  sui.set(lost, { missingAtMs: NOW + SEND_SETTLES_WITHIN_MS + 1 });
  assert.deepEqual(await ask({ run_id: second, replaces: { run_id: first, sent: 1 }, send: { batch: 0, digest: digest() } }), { status: "go" });
  assert.deepEqual(await ask({ run_id: first, send: { batch: 1, digest: lost } }), { status: "replaced", run_id: first, sent: 1, unsure: 0, batches: 2 }, "the first browser cannot send its bytes any more");
}));

test("a yes to leave an airdrop behind ends when more of it has paid", { skip }, () => withServer(async ({ sui, ask }) => {
  const [first, second, early, late] = [randomUUID(), randomUUID(), digest(), digest()];
  await ask({ run_id: first, send: { batch: 0, digest: early } });
  sui.set(early, SUCCESS);
  const yes = { run_id: first, sent: 1 };
  assert.deepEqual(await ask({ run_id: second, replaces: yes }), { status: "go" });
  await ask({ run_id: first, send: { batch: 1, digest: late } });
  sui.set(late, SUCCESS);
  assert.deepEqual(await ask({ run_id: second, replaces: yes, send: { batch: 0, digest: digest() } }), { status: "paid_before", run_id: first, sent: 2, unsure: 0, batches: 2 });
}));

test("of two started in the same moment, one goes", { skip }, () => withServer(async ({ web, ask }) => {
  // A third connection holds the wallet's turn until both stand before it, so neither can have gone first by luck.
  const turn = await web.connect();
  await turn.query("BEGIN");
  await turn.query("SELECT pg_advisory_xact_lock(hashtextextended('airdrop:' || $1::text, 0))", [SENDER]);
  const sending = Promise.all([randomUUID(), randomUUID()].map((run_id) => ask({ run_id, send: { batch: 0, digest: digest() } })));
  const until = Date.now() + 1_500;
  let waiting = 0;
  while (waiting < 2 && Date.now() < until) {
    waiting = (await turn.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())")).rowCount ?? 0;
  }
  await turn.query("COMMIT");
  turn.release();
  const answers = await sending;
  assert.equal(waiting, 2, "both wait for the wallet's turn");
  assert.deepEqual(answers.map(({ status }) => status).sort(), ["go", "waiting"]);
}));

test("an airdrop that ended, that paid nobody, or that never gets an answer locks no wallet", { skip }, () => withServer(async ({ sui, ask }) => {
  const send = async (run_id: string, answers: readonly (Sui | null)[], at = NOW, sent?: Readonly<{ run_id: string; sent: number }>) => {
    for (const [batch, answer] of answers.entries()) {
      const each = digest();
      assert.deepEqual(await ask({ run_id, replaces: sent, send: { batch, digest: each } }, at), { status: "go" });
      if (answer) sui.set(each, answer);
    }
  };
  const paid = randomUUID();
  await send(paid, [SUCCESS, SUCCESS]);
  assert.deepEqual(await ask({ run_id: randomUUID() }), { status: "paid_before", run_id: paid, sent: 2, unsure: 0, batches: 2 }, "its sender may only have seen it hang");
  await send(randomUUID(), [FAILURE], NOW, { run_id: paid, sent: 2 });
  const silent = randomUUID();
  await send(silent, [SUCCESS, null]);
  const over = NOW + AIRDROP_ANSWER_WAIT_MS;
  assert.equal((await ask({ run_id: randomUUID() }, over - 1)).status, "waiting");
  assert.deepEqual(await ask({ run_id: randomUUID() }, over), { status: "paid_before", run_id: silent, sent: 1, unsure: 1, batches: 2 });
  const quiet = randomUUID();
  await send(quiet, [null], over, { run_id: silent, sent: 1 });
  const later = over + AIRDROP_ANSWER_WAIT_MS;
  assert.deepEqual(await ask({ run_id: randomUUID() }, later), { status: "paid_before", run_id: quiet, sent: 0, unsure: 1, batches: 2 }, "nobody knows whether it paid, so its sender is asked");
  assert.equal((await ask({ run_id: quiet, send: { batch: 0, digest: digest() } }, later)).status, "waiting", "and its own batch is not signed again");
  await send(randomUUID(), [SUCCESS, SUCCESS], later, { run_id: quiet, sent: 0 });
}));

test("a batch that failed on Sui goes out again as a new transaction, and foreign facts are refused", { skip }, () => withServer(async ({ sui, ask }) => {
  const [run_id, failed] = [randomUUID(), digest()];
  await ask({ run_id, send: { batch: 0, digest: failed } });
  sui.set(failed, FAILURE);
  const again = digest();
  assert.deepEqual(await ask({ run_id, send: { batch: 0, digest: again } }), { status: "go" });
  sui.set(again, SUCCESS);
  assert.deepEqual(await ask({ run_id, send: { batch: 0, digest: digest() } }), { status: "paid", digest: again }, "a batch that paid is not sent as a third one");
  const invalid = (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_request";
  const other = `0x${"6f".repeat(32)}`;
  await assert.rejects(ask({ run_id, sender: other, send: { batch: 0, digest: digest() } }), invalid, "another wallet's airdrop");
  await assert.rejects(ask({ run_id: randomUUID(), sender: other, send: { batch: 0, digest: failed } }), invalid, "another airdrop's transaction");
  await assert.rejects(ask({ run_id, batches: 3 }), invalid, "another number of batches");
  assert.equal(airdropSendRequest.safeParse({ sender: SENDER, run_id, batches: 2, send: { batch: 2, digest: digest() } }).success, false, "a batch it does not have");
}));
