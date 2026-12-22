import { testClient } from "../../../../core/test/fixtures/lib/web-security/client-address.ts";
import assert from "node:assert/strict";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress } from "@mysten/sui/utils";

import {
  fixtureChainNode,
  SUI_MAINNET_CHAIN_IDENTIFIER,
} from "../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { createPresaleDeploymentGate } from "@blast/core/modules/presale/deployment/service.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { kindOf, OTHER_WALLET } from "../../../../core/test/fixtures/modules/sponsor/fixtures.ts";
import {
  assertError,
  CAP,
  CLOCK,
  DID,
  fixtureChain,
  harness,
  identity,
  MemoryLimiter,
  memoryReservations,
  post,
  SPONSOR,
  sponsorBody,
} from "../../../test/fixtures/modules/sponsor/route-fixtures.ts";
import { createSponsorService } from "./service.ts";
import { expireUnsubmittedCreation, KeyedSponsorRefusal, type SponsorReservationState } from "./reservations.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";

/**
 * Sponsorship under a durable reservation id: a server workflow that recovers
 * its first answer instead of paying twice. The Mayan bridge out
 * (`bridge_out`) stands for all of them; promotions and coin names share the
 * same path. Only the in-process service accepts these intents.
 */

const wallet = Ed25519Keypair.generate();
const EMBEDDED = wallet.toSuiAddress();
const BRIDGE_BUDGETS = ["mayan_bridge_out_account_daily", "mayan_bridge_out_global_daily"];

function service(clock = () => new Date(CLOCK)) {
  const limits = new MemoryLimiter();
  const chain = fixtureChain();
  const reservations = memoryReservations();
  const todayCalls: string[] = [];
  const sponsor = createSponsorService({
    deployment: createPresaleDeploymentGate({
      environment: identity(),
      node: async () => fixtureChainNode(SUI_MAINNET_CHAIN_IDENTIFIER),
    }),
    wallets: {
      async require(did) {
        if (did !== DID) throw new PresaleRouteError("not_embedded_wallet");
        return EMBEDDED;
      },
    },
    chain: chain.chain,
    reservations: reservations.store,
    executions: {
      async today(did) {
        todayCalls.push(did);
        return { allowed: false };
      },
    },
    config: () => ({
      sponsorAddress: SPONSOR,
      maxGasMist: CAP,
      swapTargets: [],
      tradeFee: () => null,
    }),
    clock,
    limits,
  });
  return { sponsor, reservations, todayCalls, limits };
}

async function bridgeKind(): Promise<Uint8Array> {
  const send = new Transaction();
  send.transferObjects([send.splitCoins(send.gas, [0n])[0]!], EMBEDDED);
  return bcs.TransactionKind.serialize(await kindOf(send, { sender: EMBEDDED })).toBytes();
}

async function bridgeRequest(reservationId: string) {
  return {
    caller: { kind: "privy" as const, did: DID }, presaleId: null, sender: EMBEDDED, kindBytes: await bridgeKind(),
    intent: "bridge_out" as const, ip: "198.51.100.4", reservationId, validBeforeMs: CLOCK.getTime() + 60_000,
  };
}

const refusedAs = (code: string) => (error: unknown) => error instanceof PresaleRouteError && error.code === code;

test("a bridge transfer is sponsored after the presale daily budgets are exhausted, and counts only in its own", async () => {
  const s = service();
  s.limits.refuse.add("presale_sponsor_account_daily");
  s.limits.refuse.add("presale_sponsor_global");
  const request = await bridgeRequest("66666666-6666-4666-8666-666666666666");
  const answer = await s.sponsor.sponsorBridgeOut(request);
  const data = bcs.TransactionData.parse(fromBase64(answer.transaction_bytes)).V1!;
  assert.deepEqual(bcs.TransactionKind.serialize(data.kind).toBytes(), request.kindBytes);
  assert.equal(normalizeSuiAddress(data.gasData.owner!), SPONSOR);
  assert.equal(answer.expires_at_ms, request.validBeforeMs);
  assert.deepEqual(s.todayCalls, []);
  const [row] = s.reservations.reserved();
  assert.deepEqual([row?.intent, row?.presaleId, row?.sender], ["bridge_out", null, EMBEDDED]);
  assert.deepEqual(s.limits.calls, BRIDGE_BUDGETS);
});

test("a bridge transfer the bridge route did not build is never sponsored", async () => {
  const s = service();
  await assert.rejects(s.sponsor.sponsor(await bridgeRequest("77777777-7777-4777-8777-777777777777")), refusedAs("target_not_allowed"));
  assert.equal(s.reservations.rows.length, 0);

  const h = harness();
  await assertError(
    await h.route(post(await sponsorBody({ intent: "bridge_out", presale_id: null })), testClient()),
    "invalid_request",
  );
  assert.equal(h.reservations.reserved().length, 0);
});

test("a durable reservation id atomically retains bytes and replays without another reservation or budget count", async (t) => {
  const s = service();
  const request = await bridgeRequest("11111111-1111-4111-8111-111111111111");
  // No separate completion write exists for this keyed workflow: a process
  // dying immediately after claim can recover the whole first reservation.
  t.mock.method(s.reservations.store, "complete", async () => { throw new Error("must be atomic"); });
  const first = await s.sponsor.sponsorBridgeOut(request);
  const replay = await s.sponsor.sponsorBridgeOut(request);
  assert.deepEqual(replay, first);
  assert.equal(first.reservation_id, request.reservationId);
  const recovery = { reservationId: request.reservationId, accountKey: DID, sender: EMBEDDED };
  assert.deepEqual(await s.sponsor.recoverBridgeOut(recovery), first);
  await assert.rejects(s.sponsor.recoverBridgeOut({ ...recovery, sender: OTHER_WALLET }), refusedAs("target_not_allowed"));
  await assert.rejects(s.sponsor.recoverPromote(recovery), refusedAs("target_not_allowed"));
  assert.equal(s.reservations.rows.length, 1);
  assert.equal(s.reservations.rows[0]!.state, "reserved");
  assert.deepEqual(s.limits.calls, BRIDGE_BUDGETS);
  assert.deepEqual(s.todayCalls, []);
});

test("a crash after shared budgets but before reservation insert never recounts it", async (t) => {
  const s = service();
  const request = await bridgeRequest("22222222-2222-4222-8222-222222222222");
  const original = s.reservations.store.claim;
  const crash = t.mock.method(s.reservations.store, "claim", async () => { throw new Error("crash before insert"); });
  await assert.rejects(s.sponsor.sponsorBridgeOut(request), /crash before insert/);
  crash.mock.restore();
  assert.equal(s.reservations.store.claim, original);
  await assert.rejects(s.sponsor.sponsorBridgeOut(request), refusedAs("service_unavailable"));
  assert.equal(s.reservations.rows.length, 0);
  assert.deepEqual(s.limits.calls, BRIDGE_BUDGETS);
});

test("overlapping owners cannot both consume a keyed request's shared budgets", async (t) => {
  const s = service();
  const request = await bridgeRequest("33333333-3333-4333-8333-333333333333");
  let release!: () => void;
  let reached!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const entered = new Promise<void>((resolve) => { reached = resolve; });
  const original = s.reservations.store.claim;
  t.mock.method(s.reservations.store, "claim", async (...args: Parameters<typeof original>) => { reached(); await held; return original(...args); });
  const first = s.sponsor.sponsorBridgeOut(request);
  await entered;
  try {
    await assert.rejects(s.sponsor.sponsorBridgeOut(request), refusedAs("service_unavailable"));
  } finally {
    release();
  }
  const reserved = await first;
  assert.deepEqual(await s.sponsor.sponsorBridgeOut(request), reserved);
  assert.equal(s.reservations.rows.length, 1);
  assert.deepEqual(s.limits.calls, BRIDGE_BUDGETS);
});

test("definite keyed budget and slot refusals replay before rebuilding and never recount", async (t) => {
  for (const reason of ["mayan_bridge_out_account_daily", "mayan_bridge_out_global_daily", "open_reservations", "claim_busy"] as const) {
    const s = service();
    const request = await bridgeRequest("44444444-4444-4444-8444-444444444444");
    if (reason === "open_reservations" || reason === "claim_busy") {
      t.mock.method(s.reservations.store, "claim", async () => reason === "open_reservations" ? { status: "full" as const, nextExpiry: null } : { status: "busy" as const });
    } else s.limits.refuse.add(reason);
    const refused = (error: unknown) => error instanceof KeyedSponsorRefusal && error.reason === reason;
    await assert.rejects(s.sponsor.sponsorBridgeOut(request), refused);
    assert.deepEqual(await s.reservations.store.budgetAttempt!(request.reservationId), { state: "refused", refusalReason: reason });
    const counts = [...s.limits.calls];
    t.mock.method(s.reservations.store, "open", async () => { assert.fail("Retained refusal must precede expensive rebuilding"); });
    await assert.rejects(s.sponsor.sponsorBridgeOut(request), refused);
    await assert.rejects(s.sponsor.recoverBridgeOut({ reservationId: request.reservationId, accountKey: DID, sender: EMBEDDED }), refused);
    assert.deepEqual(s.limits.calls, counts);
    assert.equal(s.reservations.rows.length, 0);
  }
});

test("a bridge-out deadline reached during budget work refuses the attempt without reserving gas", async (t) => {
  let now = CLOCK.getTime();
  const s = service(() => new Date(now));
  const request = { ...await bridgeRequest("88888888-8888-4888-8888-888888888888"), validBeforeMs: now + 12_000 };
  const consume = s.limits.consume.bind(s.limits);
  t.mock.method(s.limits, "consume", async (...args: Parameters<typeof consume>) => {
    const result = await consume(...args);
    if (args[0] === "mayan_bridge_out_global_daily") now = request.validBeforeMs;
    return result;
  });
  const refused = (error: unknown) => error instanceof KeyedSponsorRefusal && error.reason === "claim_busy";
  await assert.rejects(s.sponsor.sponsorBridgeOut(request), refused);
  assert.deepEqual(await s.reservations.store.budgetAttempt!(request.reservationId), { state: "refused", refusalReason: "claim_busy" });
  await assert.rejects(s.sponsor.sponsorBridgeOut(request), refused);
  assert.equal(s.reservations.rows.length, 0);
  assert.deepEqual(s.limits.calls, BRIDGE_BUDGETS);
});

test("a thrown shared limiter error remains ambiguous and is never counted again", async (t) => {
  const s = service();
  const request = await bridgeRequest("55555555-5555-4555-8555-555555555555");
  let consumes = 0;
  t.mock.method(s.limits, "consume", async () => { consumes++; throw new Error("uncertain limiter outcome"); });
  await assert.rejects(s.sponsor.sponsorBridgeOut(request), /uncertain limiter outcome/);
  assert.deepEqual(await s.reservations.store.budgetAttempt!(request.reservationId), { state: "started", refusalReason: null });
  t.mock.method(s.reservations.store, "open", async () => { assert.fail("Parked attempt must precede rebuild"); });
  await assert.rejects(s.sponsor.sponsorBridgeOut(request), refusedAs("service_unavailable"));
  assert.equal(consumes, 1);
});

test("never-published recovery expires only atomically locked reserved bytes, retaining submitted and settled states", async () => {
  const at = new Date(CLOCK.getTime() + 200_000);
  for (const state of ["reserved", "expired", "submitted", "executed", "unconfirmed", "failed_execution", "reserving", "reservation_failed"] as SponsorReservationState[]) {
    for (const fresh of [false, true]) {
      let writes = 0;
      const sponsor = {
        moduleName: "presale-sponsor",
        async read(sql: string) {
          assert.match(sql, /FOR UPDATE/);
          assert.match(sql, /privy_did = \$2 AND sender = \$3/);
          return { rows: [{ state, submitted_at: ["submitted", "executed", "unconfirmed", "failed_execution"].includes(state) ? new Date(CLOCK) : null, expires_at: new Date(at.getTime() + (fresh ? 1 : -1)) }] };
        },
        async write(table: string, sql: string) {
          assert.equal(table, "presale_sponsor_reservations");
          assert.match(sql, /state = 'reserved' AND submitted_at IS NULL AND expires_at <= \$2/);
          writes++;
          return { rowCount: 1 };
        },
      } as unknown as ModuleTransaction<"presale-sponsor">;
      const expired = await expireUnsubmittedCreation(sponsor, { reservationId: "11111111-1111-4111-8111-111111111111", privyDid: DID, sender: EMBEDDED }, at);
      assert.equal(expired, !fresh && ["reserved", "expired"].includes(state), `${state} fresh=${fresh}`);
      assert.equal(writes, !fresh && state === "reserved" ? 1 : 0);
    }
  }
});
