import assert from "node:assert/strict";
import test from "node:test";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { CREATE_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { createTopCoinCounts } from "@blast/server/modules/social/happening/top-coin-counts.ts";
import {
  TOP_COIN_COUNTS_BY_COIN_SERVICES_SQL, TOP_COIN_COUNTS_BY_COIN_SQL, TOP_COIN_COUNTS_SERVICES_SQL, TOP_COIN_COUNTS_SQL, readTopCoins,
} from "@blast/server/modules/social/happening/top-coins.ts";
import { seedChainRead, type ChainActivityRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { CLOCK, MARKET_CHECKPOINT, NOW, coin, hex, sale } from "../../../../test/fixtures/modules/social/top-coins.ts";

/** Each scenario has its own coin, priced at $2: what its wallets hold and trade, and the counts they make. */

/** Each form of the counts, without and with the service wallets list. */
const FORMS = [
  ["all coins at once", TOP_COIN_COUNTS_SQL, TOP_COIN_COUNTS_SERVICES_SQL],
  ["one coin at a time", TOP_COIN_COUNTS_BY_COIN_SQL, TOP_COIN_COUNTS_BY_COIN_SERVICES_SQL],
] as const;

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const HOUR = 3_600_000;
const LONG_AGO = NOW - 30 * 24 * HOUR;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Two wallets each: a public account's, a private account's, those of an account public for the last hour only, and of a public one that never began sharing. */
const PUBLIC = [hex(0xa1), hex(0xa2)] as const;
const PRIVATE = [hex(0xb1), hex(0xb2)] as const;
const RECENT = [hex(0xc1), hex(0xc2)] as const;
const UNSHARED = [hex(0xc3), hex(0xc4)] as const;
/** Claimed by the public account and by another one, so nobody's. */
const DISPUTED = hex(0xd1);
/** The public account's third wallet, which the service list names. */
const SERVICE = hex(0xe1);
const [LONE, LONE_2] = [hex(0xf1), hex(0xf2)];
const POOL = hex(0x9001);
const LAUNCH = hex(0x9002);

type Trade = Readonly<{ wallet: string; usd: number | null; side?: "buy" | "sell"; at?: number; row?: Partial<ChainActivityRow> }>;
type Scenario = Readonly<{ says: string; holds?: Readonly<Record<string, number>>; trades?: readonly Trade[]; buyers: number; holders: number }>;

const both = (wallets: readonly string[], usd: number) => Object.fromEntries(wallets.map((wallet) => [wallet, usd]));
const buys = (wallets: readonly string[], usd: number, at?: number): Trade[] => wallets.map((wallet) => ({ wallet, usd, at }));
/** `usd` dollars of the scenario's coin, in atoms. */
const coins = (usd: number): Partial<ChainActivityRow> => ({ coin_amount: String(Math.round(usd * 5e8)) });
const unpricedSell = (wallet: string, usd: number): Trade => ({ wallet, usd: null, side: "sell", row: coins(usd) });

const SCENARIOS: readonly Scenario[] = [
  { says: "a public account's two wallets count once, their money together", holds: both(PUBLIC, 30), trades: buys(PUBLIC, 30), buyers: 1, holders: 1 },
  { says: "a private account's two wallets count as two", holds: both(PRIVATE, 60), trades: buys(PRIVATE, 60), buyers: 2, holders: 2 },
  { says: "a private account's two wallets are never added together", holds: both(PRIVATE, 30), trades: buys(PRIVATE, 30), buyers: 0, holders: 0 },
  { says: "a public account that never began sharing is not grouped", holds: both(UNSHARED, 30), trades: buys(UNSHARED, 30), buyers: 0, holders: 0 },
  { says: "wallets linked to nothing count as a private account's do", holds: both([LONE, LONE_2], 60), trades: buys([LONE, LONE_2], 60), buyers: 2, holders: 2 },
  { says: "a name covers the wallet's fills from before it", holds: both(RECENT, 30), trades: buys(RECENT, 30, CLOCK - 5 * HOUR), buyers: 1, holders: 1 },
  { says: "a wallet two accounts claim counts on its own", holds: { [PUBLIC[0]]: 60, [DISPUTED]: 60 }, trades: buys([PUBLIC[0], DISPUTED], 60), buyers: 2, holders: 2 },
  { says: "$50 is enough", holds: { [LONE]: 50 }, trades: buys([LONE], 50), buyers: 1, holders: 1 },
  { says: "an atom under $50 held is no holder, so no buyer", holds: { [LONE]: 49.999999998 }, trades: buys([LONE], 60), buyers: 0, holders: 0 },
  { says: "under $50 bought is no buyer", holds: { [LONE]: 50 }, trades: buys([LONE], 49.99), buyers: 0, holders: 1 },
  { says: "several buys add up", holds: { [LONE]: 50 }, trades: buys([LONE, LONE], 25), buyers: 1, holders: 1 },
  { says: "bought then moved away is no buyer", trades: buys([LONE], 100), buyers: 0, holders: 0 },
  { says: "bought then sold is no buyer, whatever it held before", holds: { [LONE]: 60 }, trades: [...buys([LONE], 100), { wallet: LONE, usd: 100, side: "sell" }], buyers: 0, holders: 1 },
  { says: "one wallet's sell lowers its public account's net", holds: { [PUBLIC[0]]: 60 }, trades: [...buys([PUBLIC[0]], 60), { wallet: PUBLIC[1], usd: 20, side: "sell" }], buyers: 0, holders: 1 },
  { says: "many tiny sells count", holds: { [LONE]: 60 }, trades: [...buys([LONE], 50.04), ...Array.from({ length: 5 }, () => ({ wallet: LONE, usd: 0.009, side: "sell" as const }))], buyers: 0, holders: 1 },
  { says: "tiny buys do not", holds: { [LONE]: 60 }, trades: [...buys([LONE], 49.99), ...buys([LONE, LONE], 0.009)], buyers: 0, holders: 1 },
  { says: "a USDC buy is worth its USDC", holds: { [LONE]: 60 }, trades: [{ wallet: LONE, usd: null, row: { quote_type: CREATE_QUOTE_TYPE, quote_amount: "50000000" } }], buyers: 1, holders: 1 },
  { says: "a buy without known dollars adds nothing", holds: { [LONE]: 60 }, trades: [...buys([LONE], 49), { wallet: LONE, usd: null, row: coins(100) }], buyers: 0, holders: 1 },
  { says: "a small sell without known dollars, as a router's fee, leaves a buyer one", holds: { [LONE]: 60 }, trades: [...buys([LONE], 60), unpricedSell(LONE, 0.18)], buyers: 1, holders: 1 },
  { says: "a large sell without known dollars counts at the coin's price", holds: { [LONE]: 60 }, trades: [...buys([LONE], 500), unpricedSell(LONE, 451)], buyers: 0, holders: 1 },
  { says: "a public account's net takes both wallets' sells without known dollars", holds: both(PUBLIC, 30), trades: [...buys(PUBLIC, 60), ...PUBLIC.map((wallet) => unpricedSell(wallet, 30))], buyers: 1, holders: 1 },
  { says: "one wallet's sell without known dollars lowers its public account's net", holds: { [PUBLIC[0]]: 60 }, trades: [...buys([PUBLIC[0]], 60), unpricedSell(PUBLIC[1], 20)], buyers: 0, holders: 1 },
  { says: "a sell with neither dollars nor coins known leaves the net unproven", holds: { [LONE]: 60 }, trades: [...buys([LONE], 500), { wallet: LONE, usd: null, side: "sell" }], buyers: 0, holders: 1 },
];
/** The last coin: addresses that hold no position, beside one wallet that does. */
const SUPPLY = SCENARIOS.length;

test("Top coins counts traders and holders anyone can recompute", {
  skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set",
  timeout: 60_000,
}, async () => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), {
    max: 1, connectionTimeoutMs: 5000, idleInTransactionMs: 5000, idleTimeoutMs: 1000, lockTimeoutMs: 2000, statementTimeoutMs: 30_000,
  }, "top-coins-identities-test");
  let slot = 0;
  const held = (n: number, owner: string, usd: number) => ({ coin_type: coin(n), owner, balance: String(Math.round(usd * 5e8)), updated_checkpoint: 1 });
  const trade = (n: number, { wallet, usd, side = "buy", at = CLOCK - HOUR, row }: Trade): ChainActivityRow => ({
    checkpoint: 1, tx_slot: slot++, event_slot: 0, part: 0, timestamp_ms: at, digest: "identities", kind: `trade_${side}`, product: "market",
    actor: wallet, tx_sender: wallet, presale_id: null, coin_type: coin(n), quote_type: "sui", quote_amount: "1", coin_amount: null,
    quote_refund: null, usd_value: usd === null ? null : String(usd), usd_price_as_of_ms: null, venue: null, participants_after: null,
    total_commitments_after: null, ...row,
  });
  const account = (n: number, privacy: "public" | "private", since: number | null) => admin.query(
    `INSERT INTO social_accounts (account_id, privy_did, callsign, privacy, sharing_since)
     VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'public' THEN to_timestamp($5::bigint / 1000.0) END)`,
    [uuid(n), `did:privy:identities-${n}`, `identities_${n}`, privacy, since]);
  const link = (n: number, wallets: readonly string[]) => admin.query(
    "INSERT INTO social_account_wallets (address, account_id, verified_at) SELECT unnest($1::text[]), $2, to_timestamp($3::bigint / 1000.0)", [wallets, uuid(n), LONG_AGO]);
  const read = async (services = false) => {
    const top = await readTopCoins(autocommitReader(replica, "social"), { clockMs: CLOCK, nowMs: NOW, marketCheckpoint: MARKET_CHECKPOINT, walletServices: services }, createTopCoinCounts({ budgetMs: 30_000 }));
    assert.ok(top);
    return top;
  };
  type Counted = Readonly<{ coin_type: string; buyers_24h: number | null; holders: number | null }>;
  const countsOf = (rows: readonly Counted[], n: number) => {
    const row = rows.find((candidate) => candidate.coin_type === coin(n));
    return { buyers: row?.buyers_24h, holders: row?.holders };
  };
  const readForm = async (sql: string) => (await replica.query<Counted>(sql, [CLOCK, NOW, MARKET_CHECKPOINT])).rows;
  const readForms = () => Promise.all(FORMS.map(async ([form, sql]) => [form, (await readForm(sql)).sort((a, b) => a.coin_type.localeCompare(b.coin_type))] as const));
  try {
    const places = [hex(10_000 + SUPPLY), POOL, LAUNCH, hex(0)];
    await admin.query(`INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
      VALUES ('blast_curve:' || $1, 'blast_curve', $2, 'sui', 'migrated', 1, 1)`, [LAUNCH, coin(SUPPLY)]);
    await seedChainRead(admin, {
      presales: Array.from({ length: SUPPLY + 1 }, (_, n) => n === SUPPLY ? { ...sale(n), pool_id: POOL } : sale(n)),
      prices: Array.from({ length: SUPPLY + 1 }, (_, n) => ({ coin_type: coin(n), usd_price: "2", as_of_ms: NOW, source: "pool" as const })),
      coin_balances: [
        ...SCENARIOS.flatMap(({ holds = {} }, n) => Object.entries(holds).map(([owner, usd]) => held(n, owner, usd))),
        ...[...places, LONE].map((owner) => held(SUPPLY, owner, 1_000)), held(SUPPLY, SERVICE, 30), held(SUPPLY, PUBLIC[0], 30),
      ],
      activity: [
        ...SCENARIOS.flatMap(({ trades = [] }, n) => trades.map((row) => trade(n, row))),
        ...[...places, LONE].map((wallet) => trade(SUPPLY, { wallet, usd: 1_000 })), trade(SUPPLY, { wallet: SERVICE, usd: 30 }), trade(SUPPLY, { wallet: PUBLIC[0], usd: 30 }),
      ],
      wallet_services: [{ owner: SERVICE, kind: "service", name: "Service" }],
    });
    await account(1, "public", LONG_AGO);
    await account(2, "private", LONG_AGO);
    await account(3, "public", CLOCK - HOUR);
    await account(4, "private", LONG_AGO);
    await account(5, "public", null);
    await link(1, [...PUBLIC, DISPUTED, SERVICE]);
    await link(2, PRIVATE);
    await link(3, RECENT);
    await link(5, UNSHARED);
    await admin.query("INSERT INTO presale_embedded_wallets (privy_did, address, resolved_at) VALUES ($1, $2, to_timestamp($3::bigint / 1000.0))", ["did:privy:identities-4", DISPUTED, LONG_AGO]);

    const top = await read();
    for (const [n, { says, buyers, holders }] of SCENARIOS.entries()) assert.deepEqual(countsOf(top.trending, n), { buyers, holders }, says);
    for (const [form, sql, servicesSql] of FORMS) {
      const rows = await readForm(sql);
      for (const [n, { says, buyers, holders }] of SCENARIOS.entries()) assert.deepEqual(countsOf(rows, n), { buyers, holders }, `${form}: ${says}`);
      assert.deepEqual(countsOf(rows, SUPPLY), { buyers: 2, holders: 2 }, `${form}: the sale's object, its pool, its launch and 0x0 hold no position`);
      assert.deepEqual(countsOf(await readForm(servicesSql), SUPPLY), { buyers: 1, holders: 1 }, `${form}: a listed service wallet is left out of its account, whose other wallet then holds $30`);
    }
    assert.deepEqual(countsOf((await read(true)).trending, SUPPLY), { buyers: 1, holders: 1 }, "a response that may read the service wallets list leaves them out");

    const forms = await readForms();
    const unlink = (wallets: readonly string[]) => admin.query("DELETE FROM social_account_wallets WHERE address = ANY($1::text[])", [wallets]);
    await link(4, [LONE, LONE_2]);
    assert.deepEqual(await read(), top, "a private link added changes nothing");
    assert.deepEqual(await readForms(), forms, "a private link added changes nothing");
    await unlink([LONE, LONE_2, ...PRIVATE]);
    assert.deepEqual(await read(), top, "a private link removed changes nothing");
    assert.deepEqual(await readForms(), forms, "a private link removed changes nothing");
  } finally {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  }
});
