import assert from "node:assert/strict";
import test from "node:test";
import type { QueryResultRow } from "pg";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinThesisStampSchema, type CoinThesisSharedStamp } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { COIN_SQL } from "@blast/server/modules/social/home/holders.ts";
import { STAMP_SQL, TRADED_SQL, checkEligibility, readListedCoin, walletsDigest, type ListedCoin, type ThesisEligibility } from "./stamp.ts";

const NOW = 1_800_000_000_000;
const COIN = `0x${"c0".repeat(32)}::coin::COIN`;
const A = `0x${"a".repeat(64)}`;
const B = `0x${"b".repeat(64)}`;
const LISTED: ListedCoin = { coin_type: COIN, decimals: 9, supply_atoms: "1000000000000000000", price_usd: "0.0042" };

type Sync = Readonly<{ status: string; checkpoint: number; timestamp_ms: number }>;
type Chain = Readonly<{
  /** Each wallet's `wallet_sync` row; a wallet absent here has none. */
  sync?: Readonly<Record<string, Sync>>;
  balances?: Readonly<Record<string, string>>;
  probe?: Readonly<{ traded: boolean; capped: boolean }>;
  /** The wallets whose newest rows have a trade of the coin, when the probe's answer depends on them. */
  traders?: readonly string[];
}>;

const result = <Row extends QueryResultRow>(rows: readonly unknown[]) => ({ rows: rows as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] });

/**
 * The chain as `STAMP_SQL` and `TRADED_SQL` see it. The stamp statement is answered as Postgres would: a wallet with
 * no sync row has a null status, and `bool_and(status IS NOT DISTINCT FROM 'ready')` is false for it.
 */
function chain({ sync = {}, balances = {}, probe = { traded: false, capped: false }, traders }: Chain) {
  const reads: string[] = [];
  const db: ReadableDatabase = {
    async read<Row extends QueryResultRow>(sql: string, values: readonly unknown[] = []) {
      if (sql === STAMP_SQL) {
        reads.push("stamp");
        const wallets = [...new Set(values[0] as string[])];
        const rows = wallets.map((owner) => sync[owner]);
        const present = rows.filter((row): row is Sync => row !== undefined);
        const balance = wallets.reduce((sum, owner) => sum + BigInt(balances[owner] ?? "0"), 0n);
        return result<Row>([{
          ready: rows.every((row) => row?.status === "ready"),
          as_of_checkpoint: present.length ? String(Math.min(...present.map((row) => row.checkpoint))) : null,
          as_of_ms: present.length ? String(Math.min(...present.map((row) => row.timestamp_ms))) : null,
          balance: balance.toString(),
        }]);
      }
      if (sql === TRADED_SQL) {
        reads.push(`probe:${values[3]}`);
        return result<Row>([traders ? { traded: (values[0] as string[]).some((owner) => traders.includes(owner)), capped: false } : probe]);
      }
      throw new Error(`unexpected statement ${sql.slice(0, 60)}`);
    },
  };
  return { db, reads };
}

const ready = (checkpoint = 500, timestamp_ms = NOW - 1_000): Sync => ({ status: "ready", checkpoint, timestamp_ms });
const input = (wallets: readonly string[], extra: Partial<Parameters<typeof checkEligibility>[1]> = {}) => ({
  callsign: "maya", wallets: async () => wallets, sharedOf: async (linked: readonly string[]) => linked, coin: LISTED, hiddenKinds: [], ...extra,
});
/** The wallets the account shares among its linked ones. */
const sharing = (...shared: readonly string[]) => ({ sharedOf: async () => shared });

/** The gate's stamp, which must carry a shared position. */
function shared(gate: ThesisEligibility): CoinThesisSharedStamp {
  assert.equal(gate.stamp?.position, "shared");
  return gate.stamp as CoinThesisSharedStamp;
}

test("the stamp statement reads a wallet without a sync row as syncing", () => {
  assert.match(STAMP_SQL, /bool_and\(s\.status IS NOT DISTINCT FROM 'ready'\)/);
  assert.match(STAMP_SQL, /LEFT JOIN chain_read_v1\.wallet_sync s/);
});

test("a holder's stamp freezes the balance at the lowest sync cut with the coin's supply and price", async () => {
  const { db, reads } = chain({ sync: { [A]: ready(500, NOW - 2_000), [B]: ready(480, NOW - 3_000) }, balances: { [A]: "1200", [B]: "34" } });
  const gate = await checkEligibility(db, input([A, B]));
  assert.equal(gate.reason, "holds");
  assert.deepEqual(gate.stamp, {
    position: "shared", eligibility: "holds", as_of_checkpoint: 480, as_of_ms: NOW - 3_000, balance_atoms: "1234", decimals: 9,
    supply_atoms: LISTED.supply_atoms, price_usd: "0.0042",
    basis_complete: false, avg_entry_usd: null, bought_usd: null, sold_usd: null, realized_usd: null,
  });
  assert.equal(gate.digest, walletsDigest([B, A]));
  assert.deepEqual(coinThesisStampSchema.parse(gate.stamp), gate.stamp);
  assert.deepEqual(reads, ["stamp"], "a holder needs no traded probe");
});

test("dust is a holding: one atom stamps as held", async () => {
  const { db } = chain({ sync: { [A]: ready() }, balances: { [A]: "1" } });
  const gate = await checkEligibility(db, input([A]));
  assert.equal(gate.reason, "holds");
  assert.equal(shared(gate).balance_atoms, "1");
});

test("the coin's price is stamped only while fresh, and a missing supply stays null", async () => {
  const coin = (row: Partial<Record<string, unknown>>) => ({
    read: async (sql: string) => {
      assert.equal(sql, COIN_SQL);
      return result([{ presale_id: null, coin_type: COIN, sale_decimals: 6, pool_id: "0x1", lifecycle: "migrated", price_usd: "1.5", price_as_of_ms: String(NOW - 60_000), supply: "900", launch_id: null, tracked_pool_only: true, ...row }]);
    },
  }) as unknown as ReadableDatabase;
  assert.deepEqual(await readListedCoin(coin({}), COIN, { nowMs: NOW }), { coin_type: COIN, decimals: 6, supply_atoms: "900", price_usd: "1.5" });
  assert.equal((await readListedCoin(coin({ price_as_of_ms: String(NOW - 121_000) }), COIN, { nowMs: NOW })).price_usd, null, "stale");
  assert.equal((await readListedCoin(coin({ price_usd: null, price_as_of_ms: null }), COIN, { nowMs: NOW })).price_usd, null, "no price");
  // No indexed supply: the node's circulating supply, else null.
  const nodeSupply = async () => ({ [COIN]: { circulatingSupplyAtoms: "777" } }) as never;
  assert.equal((await readListedCoin(coin({ supply: null }), COIN, { nowMs: NOW, trackedPoolMarket: nodeSupply })).supply_atoms, "777");
  assert.equal((await readListedCoin(coin({ supply: null }), COIN, { nowMs: NOW, trackedPoolMarket: async () => ({}) })).supply_atoms, null);
  assert.equal((await readListedCoin(coin({ supply: "0" }), COIN, { nowMs: NOW })).supply_atoms, null, "a zero supply is unknown");
  // A presale's coin is listed once it is migrated, whatever its pool id says.
  const presale = { presale_id: "0x5a1e", tracked_pool_only: false };
  for (const pool_id of ["0x1", null]) assert.equal((await readListedCoin(coin({ ...presale, pool_id }), COIN, { nowMs: NOW })).supply_atoms, "900");
  await assert.rejects(readListedCoin(coin({ ...presale, lifecycle: "open" }), COIN, { nowMs: NOW }), { code: "not_found" });
  // A curve launch, or a coin not listed at all, is not found.
  await assert.rejects(readListedCoin(coin({ tracked_pool_only: false }), COIN, { nowMs: NOW }), { code: "not_found" });
  await assert.rejects(readListedCoin({ read: async () => result([]) } as unknown as ReadableDatabase, COIN, { nowMs: NOW }), { code: "not_found" });
});

test("a stamp with no price or supply keeps both null and still parses", async () => {
  const { db } = chain({ sync: { [A]: ready() }, balances: { [A]: "5" } });
  const gate = await checkEligibility(db, input([A], { coin: { ...LISTED, supply_atoms: null, price_usd: null } }));
  assert.equal(shared(gate).price_usd, null);
  assert.equal(shared(gate).supply_atoms, null);
  coinThesisStampSchema.parse(gate.stamp);
});

test("a zero balance is eligible only through a trade of the coin in each wallet's newest rows", async () => {
  const traded = chain({ sync: { [A]: ready() }, probe: { traded: true, capped: true } });
  const gate = await checkEligibility(traded.db, input([A]));
  assert.equal(gate.reason, "traded");
  assert.equal(shared(gate).eligibility, "traded");
  assert.equal(shared(gate).balance_atoms, "0");
  assert.deepEqual(traded.reads, ["stamp", "probe:10000"], "the probe reads COST_BASIS_ROWS_PER_WALLET + 1 rows per wallet");
  const miss = chain({ sync: { [A]: ready() } });
  assert.deepEqual(await checkEligibility(miss.db, input([A])), { reason: "not_found_trade", stamp: null, digest: null });
  const capped = chain({ sync: { [A]: ready() }, probe: { traded: false, capped: true } });
  assert.deepEqual(await checkEligibility(capped.db, input([A])), { reason: "unknown", stamp: null, digest: null });
  // While trades are hidden, a past trade makes no one eligible, and the probe never runs.
  const hidden = chain({ sync: { [A]: ready() }, probe: { traded: true, capped: false } });
  assert.equal((await checkEligibility(hidden.db, input([A], { hiddenKinds: ["trade_buy", "trade_sell"] }))).reason, "not_found_trade");
  assert.deepEqual(hidden.reads, ["stamp"]);
});

test("a syncing wallet refuses the stamp before any balance or probe counts", async () => {
  const { db, reads } = chain({ sync: { [A]: { ...ready(), status: "syncing" } }, balances: { [A]: "99" } });
  assert.deepEqual(await checkEligibility(db, input([A])), { reason: "syncing", stamp: null, digest: null });
  assert.deepEqual(reads, ["stamp"]);
  const stale = chain({ sync: { [A]: { ...ready(), status: "stale" } }, balances: { [A]: "99" } });
  assert.equal((await checkEligibility(stale.db, input([A]))).reason, "syncing");
});

test("one ready wallet and one with no sync row is syncing, whatever the ready one holds", async () => {
  const { db } = chain({ sync: { [A]: ready() }, balances: { [A]: "1000" } });
  assert.deepEqual(await checkEligibility(db, input([A, B])), { reason: "syncing", stamp: null, digest: null });
});

test("no callsign refuses before any wallet is read; no linked wallet is no_wallet", async () => {
  let walletReads = 0;
  const { db, reads } = chain({});
  const gate = await checkEligibility(db, input([A], { callsign: null, wallets: async () => { walletReads += 1; return [A]; } }));
  assert.deepEqual(gate, { reason: "no_callsign", stamp: null, digest: null });
  assert.equal(walletReads, 0);
  assert.deepEqual(await checkEligibility(db, input([])), { reason: "no_wallet", stamp: null, digest: null });
  assert.deepEqual(reads, []);
});

test("an account that shares no wallet may post, with a private stamp and no digest, whatever its wallets hold", async () => {
  const chains: readonly Chain[] = [
    { balances: { [A]: "1000" } }, { balances: { [A]: "7" } }, { traders: [A] },
  ];
  const gates = [];
  for (const more of chains) {
    const { db, reads } = chain({ sync: { [A]: ready() }, ...more });
    gates.push(await checkEligibility(db, input([A], sharing())));
    assert.equal(reads.filter((read) => read === "stamp").length, 1, "nothing more is read for the stamp");
  }
  assert.deepEqual(gates.map((gate) => gate.reason), ["holds", "holds", "traded"]);
  for (const gate of gates) assert.deepEqual([gate.stamp, gate.digest], [{ position: "private" }, null]);
  assert.deepEqual(coinThesisStampSchema.parse(gates[0]!.stamp), { position: "private" });
  assert.equal(coinThesisStampSchema.safeParse({ position: "private", balance_atoms: "0" }).success, false, "private carries no other field");
});

test("a partly shared account is stamped from the shared wallets alone", async () => {
  // A is shared; B is linked only, holds more, synced at a lower checkpoint and traded the coin.
  const sync = { [A]: ready(500, NOW - 2_000), [B]: ready(480, NOW - 3_000) };
  const gateOf = (more: Chain) => checkEligibility(chain({ sync, ...more }).db, input([A, B], sharing(A)));
  const both = await gateOf({ balances: { [A]: "10", [B]: "1000" } });
  assert.deepEqual([shared(both).balance_atoms, shared(both).eligibility, shared(both).as_of_checkpoint, shared(both).as_of_ms], ["10", "holds", 500, NOW - 2_000]);
  assert.equal(both.digest, walletsDigest([A]));
  // The shared wallet is empty: its own trades decide, never B's balance or trades.
  const held = await gateOf({ balances: { [B]: "1000" } });
  const traded = await gateOf({ traders: [B] });
  assert.deepEqual([held.reason, traded.reason], ["holds", "traded"]);
  assert.deepEqual(held.stamp, traded.stamp);
  assert.deepEqual([shared(held).balance_atoms, shared(held).eligibility], ["0", null]);
  assert.equal(shared(await gateOf({ balances: { [B]: "1000" }, traders: [A] })).eligibility, "traded");
  // A shared balance alone makes the account eligible as before.
  assert.deepEqual((await gateOf({ balances: { [A]: "10" } })).stamp, both.stamp);
});

test("the ledger columns are never filled: no listed coin has a complete basis", async () => {
  for (const balances of [{ [A]: "10" }, {}]) {
    const { db } = chain({ sync: { [A]: ready() }, balances, probe: { traded: true, capped: false } });
    const stamp = shared(await checkEligibility(db, input([A])));
    assert.deepEqual([stamp.basis_complete, stamp.avg_entry_usd, stamp.bought_usd, stamp.sold_usd, stamp.realized_usd], [false, null, null, null, null]);
  }
});

test("the wallet digest is social_trader_pnl's: sorted, deduplicated, comma-joined md5", () => {
  assert.equal(walletsDigest([B, A, A]), walletsDigest([A, B]));
  assert.equal(walletsDigest([]), "d41d8cd98f00b204e9800998ecf8427e");
});
