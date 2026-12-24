import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Pool } from "pg";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { freshTestDatabase } from "../../../../../packages/core/test/fixtures/modules/database/template.ts";
import { listedType } from "../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { FIXTURE_CHECKPOINT, FIXTURE_FINGERPRINT } from "../../../../../packages/core/test/fixtures/modules/database/role-fixtures.ts";
import { finish, prepare, prune, type Config } from "./queue.ts";
import { message } from "./message.ts";
import { QSUI } from "./qsui.ts";

const launch = "0x" + "a".repeat(64);
const config: Config = { feed: "dry-run", binding: "test", fingerprint: FIXTURE_FINGERPRINT, launchpad: "0xabc" };
const skip = !process.env.MISSION_CONTROL_TEST_DATABASE_URL;

// The fixture is stamped by PostgreSQL, whose clock can lead the host's.
async function marketTime(admin: Pool) {
  const { rows } = await admin.query("SELECT timestamp_ms FROM chain_read_v1.projection_coverage WHERE pipeline='market'");
  return Number(rows[0].timestamp_ms);
}

test("restricted reader, atomic replay, milestones, overlapping claims and crash recovery", { skip }, async () => {
  const db = await freshTestDatabase();
  const admin = new Pool({ connectionString: db.url });
  const reader = new Pool({ connectionString: db.url, options: "-c role=blast_telegram" });
  try {
    await admin.query(`CREATE TABLE launch_rows(checkpoint bigint, tx_slot bigint, event_slot bigint,
      part bigint, timestamp_ms bigint, event_type text, payload jsonb, tx_digest text DEFAULT repeat('A',43));
      CREATE VIEW chain_read_v1.launch_activity AS SELECT * FROM launch_rows;
      INSERT INTO blast_infra_fixture.coin_metadata(coin_type,symbol,decimals)
        VALUES ('ORBIT','ORBIT',6),('SUI','SUI',9);
      INSERT INTO pools VALUES ('blast_curve:${launch}','blast_curve','ORBIT','SUI','live',
        ${FIXTURE_CHECKPOINT+1},0,0,'{"graduation_target":"100000000000"}')`);
    await admin.query(await readFile(new URL("../../../scripts/telegram-reader.sql", import.meta.url), "utf8"));
    await assert.rejects(reader.query("SELECT * FROM social_accounts"), { code: "42501" });
    await assert.rejects(reader.query("SELECT * FROM launch_rows"), { code: "42501" });
    const now = await marketTime(admin);
    const step = (ms: number) => prepare(reader, config, now + ms);
    assert.equal((await step(0)).claim, undefined);
    await assert.rejects(prepare(reader, { ...config, binding: "wrong-chat" }, now), /invalid_cursor/);
    await assert.rejects(prepare(reader, { ...config, fingerprint: "wrong" }, now), /deployment/);

    const add = async (n: number, event: string, reserve: number, side?: string) => {
      const cp = FIXTURE_CHECKPOINT + n;
      await admin.query(`INSERT INTO launch_rows VALUES ($1,1,1,0,$2,$3,$4)`,
        [cp, now + n, `0xabc::events::${event}<ORBIT,SUI>`,
          { launch_id: launch, ...(side ? { real_quote_reserve: String(reserve * 1e9) } : {}) }]);
      if (side) await admin.query(`INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,
         coin_type,quote_type,quote_amount,venue,usd_value,coin_amount,market_cap_usd)
        VALUES ($1,1,1,0,$2,repeat('B',42)||$1::bigint::text,$3,'market','${launch}','user','ORBIT','SUI',24000000000,'blast_curve',500.01,100000000000,16100)`,
        [cp, now + n, side]);
    };
    const advance = async (n: number) => {
      const cp = FIXTURE_CHECKPOINT + n;
      await admin.query(`INSERT INTO checkpoint_journal
        (checkpoint,network,digest,previous_digest,epoch,timestamp_ms,total_transactions,format_version,payload,payload_hash)
        VALUES ($1,'mainnet',$2,NULL,900,$3,0,1,''::bytea,decode(repeat('00',32),'hex'))`,
        [cp, String(n).padStart(32,"2"), now + n]);
      await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive=$1,timestamp_ms_hi_inclusive=$2 WHERE pipeline IN ('market','intake')", [cp, now + n]);
    };
    await add(1, "LaunchCreated", 0);
    await add(2, "Bought", 62, "trade_buy");
    // A prior opening fill contributes volume but does not make this a repeat buy.
    await admin.query(`INSERT INTO launch_rows VALUES ($1,1,2,0,$2,'0xabc::events::OpeningRoundDelivered',$3)`,
      [FIXTURE_CHECKPOINT, now, { launch_id: launch }]);
    await admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,
       coin_type,quote_type,quote_amount,venue,usd_value)
      VALUES ($1,1,2,0,$2,'earlier','trade_buy','market','${launch}','user','ORBIT','SUI',1000000000,'blast_curve',20)`,
      [FIXTURE_CHECKPOINT, now]);
    assert.equal((await step(1)).queued, 0);
    await advance(2);
    const parallel = await Promise.all([step(2), step(2)]);
    const claims = parallel.flatMap((p) => p.claim ? [p.claim] : []);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].posts[0].kind, "launch");
    await finish(reader, config.feed, claims[0], { status: "preview" }, now + 2);
    assert.equal((await step(1000)).claim, undefined);
    const milestone = (await step(6000)).claim!;
    assert.match(message(milestone.posts, now + 6000).text, /60%.*▰{6}▱{4}.*62%.*Spent  <b>24 SUI/s);
    assert.match(message(milestone.posts, now + 6000).text, /🔥(?:🟢){6}🔥\n\n💵/);
    const text = message(milestone.posts, now + 6000).text;
    assert.match(text, /100,000 ORBIT.*Market cap  <b>\$16.1K.*Avg price  \$0.0050001.*24h  \$520.01 vol · 1 buy/s);
    assert.match(text, /suivision.xyz\/account\/0x[a]{64}/);
    assert.doesNotMatch(text, /Repeat buy/);
    await finish(reader, config.feed, milestone, { status: "retry", wait: 12_000 }, now + 6000);
    assert.equal((await step(17_999)).claim, undefined);
    const retry = (await step(18_000)).claim!;
    assert.equal(retry.attempts, 2);
    await finish(reader, config.feed, retry, { status: "preview" }, now + 18_000);

    await add(3, "Sold", 55, "trade_sell");
    await add(4, "Bought", 65, "trade_buy");
    await add(5, "Bought", 100, "trade_buy");
    await add(6, "Migrated", 0);
    await advance(6);
    const graduation = (await step(24_000)).claim!;
    assert.equal(graduation.posts[0].kind, "graduated");
    assert.match(message(graduation.posts, now + 24_000).text, /suivision.xyz\/txblock\/A{43}/);
    assert.equal((await step(25_000)).claim, undefined);
    await admin.query("UPDATE telegram_feeds SET paused=true WHERE feed='dry-run'");
    assert.equal((await step(54_000)).claim, undefined);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM telegram_posts WHERE status='uncertain'")).rows[0].n, 1);
    await admin.query("UPDATE telegram_feeds SET paused=false WHERE feed='dry-run'");
    const resumed = (await step(55_000)).claim!;
    assert.equal(resumed.posts.length, 2);
    assert.ok(resumed.posts.every((post) => post.kind === "trade" && post.trade?.side === "buy"));
    assert.ok(resumed.posts.every((post) => post.progress === undefined));
    await finish(reader, config.feed, resumed, { status: "preview" }, now + 55_000);
    assert.equal((await step(61_000)).claim, undefined);
    const { rows } = await admin.query("SELECT status,count(*)::int AS n FROM telegram_posts GROUP BY status ORDER BY status");
    assert.deepEqual(rows, [{ status: "preview", n: 4 }, { status: "uncertain", n: 1 }]);
    await assert.rejects(finish(reader, config.feed, graduation, { status: "preview" }, now + 62_000), /expired_claim/);
    const live: Config = { ...config, feed: "live" };
    assert.equal((await prepare(reader, live, now)).queued, 0);
    const general: Config = { ...config, feed: "general", binding: "public" };
    assert.equal((await prepare(reader, general, now)).queued, 0);
    // A trade after migration has no launch event at its own position.
    await admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,
       coin_type,quote_type,quote_amount,venue)
      VALUES ($1,1,1,0,$2,'digest','trade_sell','market','user','user','ORBIT','SUI',5000000000,'cetus')`,
      [FIXTURE_CHECKPOINT + 7, now + 7]);
    await advance(7);
    const sale = await prepare(reader, live, now + 7000);
    assert.equal(sale.queued, 0);
    assert.equal(sale.claim, undefined);
    assert.equal((await prepare(reader, general, now + 7000)).queued, 0);
    // A sell queued by an older deployment cannot ride along with a new buy.
    const old = { ...resumed.posts[0], source: "old-sale", trade: { side: "sell" } };
    await admin.query(`INSERT INTO telegram_posts(feed,source,launch,event_ms,priority,post)
      VALUES ('live',$1,$2,$3,2,$4)`, [old.source, launch, now + 7, old]);
    await admin.query(`INSERT INTO blast_infra_fixture.activity
      (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,
       coin_type,quote_type,quote_amount,venue,usd_value)
      VALUES ($1,1,1,0,$2,'another','trade_buy','market','user','user','ORBIT','SUI',5000000000,'cetus',1),
             ($1,1,2,0,$2,'small','trade_buy','market','user','user','ORBIT','SUI',10000000,'cetus',0.0058229015),
             ($1,1,3,0,$2,'unknown','trade_buy','market','user','user','ORBIT','SUI',10000000,'cetus',NULL)`,
      [FIXTURE_CHECKPOINT + 8, now + 8]);
    await advance(8);
    const buys = await prepare(reader, live, now + 8000);
    assert.equal(buys.queued, 1);
    const venue = buys.claim!;
    assert.equal(venue.posts.length, 1);
    const publicBuy = (await prepare(reader, general, now + 8000)).claim!;
    assert.deepEqual(publicBuy.posts, venue.posts);
    await finish(reader, "general", publicBuy, { status: "sent", id: 11 }, now + 8000);
    await admin.query("UPDATE telegram_posts SET event_ms=$1 WHERE feed='general'", [now - 8 * 86400_000]);
    assert.equal((await prune(reader, "general", now + 9000)).rowCount, 0);
    assert.equal((await prune(reader, "general", now + 8 * 86400_000)).rowCount, 1);
    const community: Config = { ...config, feed: "community", binding: "another-group" };
    const joined = await prepare(reader, community, now + 8000);
    assert.equal(joined.queued, 0);
    assert.equal(joined.claim, undefined);
    const skipped = await admin.query("SELECT status,attempts FROM telegram_posts WHERE source='old-sale'");
    assert.deepEqual(skipped.rows, [{ status: "superseded", attempts: 0 }]);
    assert.match(message(venue.posts, now + 8000).text, /Buy!.*Spent  <b>5 SUI.*24h  4 buys.*Cetus/s);
    await finish(reader, "live", venue, { status: "paused" }, now + 8000);
    assert.equal((await prepare(reader, live, now + 20000)).paused, true);
    const next = await prepare(reader, general, now + 20000);
    assert.equal(next.paused, false);
    assert.equal(next.claim, undefined);
    assert.equal((await admin.query("SELECT sum(failures)::int AS n FROM telegram_posts")).rows[0].n, 0);
    assert.equal((await prune(reader, "dry-run", now + 8 * 86400_000)).rowCount, 4);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM telegram_posts WHERE status='uncertain'")).rows[0].n, 1);

    // One older retry must never exhaust the budget of its new batch mates.
    for (let i = 0; i < 4; i++) {
      const post = { ...claims[0].posts[0], source: `new-${i}` };
      await admin.query(`INSERT INTO telegram_posts(feed,source,launch,event_ms,priority,post,failures)
        VALUES ('dry-run',$1,$2,$3,0,$4,$5)`, [post.source, launch, now + i, post, i === 0 ? 4 : 0]);
    }
    const batch = (await step(80_000)).claim!;
    assert.equal(batch.posts.length, 3);
    await finish(reader, config.feed, batch, { status: "retry", wait: 0 }, now + 80_000);
    const results = await admin.query("SELECT status, failures FROM telegram_posts WHERE source LIKE 'new-%' ORDER BY source");
    assert.deepEqual(results.rows, [
      { status: "rejected", failures: 5 }, { status: "queued", failures: 1 },
      { status: "queued", failures: 1 }, { status: "queued", failures: 0 },
    ]);
    assert.equal((await step(89_999)).claim, undefined);
    const fresh = (await step(90_000)).claim!;
    assert.equal(fresh.posts[0].source, "new-1");
    await admin.query("UPDATE telegram_posts SET failures=4 WHERE source='new-1'");
    await finish(reader, config.feed, fresh, { status: "retry", wait: 0 }, now + 90_000);
    assert.equal((await step(95_000)).claim?.posts[0].source, "new-2");
  } finally {
    await reader.end();
    await admin.end();
    await db.drop();
  }
});

test("presale graduation and subsequent buys use the sale identity even on other venues", { skip }, async () => {
  const db = await freshTestDatabase();
  const admin = new Pool({ connectionString: db.url });
  const reader = new Pool({ connectionString: db.url, options: "-c role=blast_telegram" });
  try {
    const sale = "0x" + "b".repeat(64);
    const testSale = "0x" + "c".repeat(64);
    const now = await marketTime(admin);
    const cp = FIXTURE_CHECKPOINT + 1;
    await admin.query(`CREATE VIEW chain_read_v1.launch_activity AS
      SELECT 0::bigint checkpoint, 0 tx_slot, 0 event_slot, 0 part, 0::bigint timestamp_ms,
        '' event_type,'{}'::jsonb payload,'' tx_digest WHERE false;
      INSERT INTO blast_infra_fixture.coin_metadata(coin_type, symbol, decimals)
        VALUES ('MOON','MOON', 6),('SUI','SUI', 9)`);
    await admin.query(await readFile(new URL("../../../scripts/telegram-reader.sql", import.meta.url), "utf8"));
    await prepare(reader, config, now);
    await admin.query(`INSERT INTO blast_infra_fixture.vaults
      (vault_id, origin_id, origin_kind, meme_type, quote_type, venue_type, pool_id,
       created_checkpoint, created_tx_slot, created_event_slot, created_timestamp_ms, created_tx_digest)
      VALUES ('vault',$1,'presale','MOON','SUI','bluefin','pool',$2, 2, 1,$3, repeat('C', 43)),
             ('other',$4,'launch','OTHER','SUI','cetus','other-pool',$2, 3, 1,$3,'other'),
             ('test',$5,'presale','TEST',$6,'cetus','test-pool',$2, 3, 2,$3,'test')`,
      [sale, cp, now, launch, testSale, CREATE_TEST_SUI_QUOTE_TYPE]);
    await assert.rejects(reader.query("SELECT fee_split FROM chain_read_v1.vaults"), { code: "42501" });
    const activity = async (slot: number, kind: string, usd: number, id = sale, coin = "MOON", checkpoint = cp) => {
      await admin.query(`INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,
         presale_id, coin_type, quote_type, quote_amount, venue, usd_value)
        VALUES ($1,$2, 4294967295, 0,$3,$4,$5,'market',$6,$6,$7,$8,'SUI', 1000000000,'other',$9)`,
        [checkpoint, slot, now + slot, "tx" + slot, kind, launch, id, coin, usd]);
    };
    await activity(1, "trade_buy", 99); // before the migration
    await activity(3, "trade_buy", 99, testSale, "TEST");
    await activity(4, "presale_commit", 99);
    await activity(5, "presale_claim", 99);
    await activity(6, "trade_buy", 99, launch); // wrong origin
    await activity(7, "trade_buy", 99, sale, "OTHER");
    await activity(8, "trade_buy", 0.99);
    await activity(9, "trade_sell", 3);
    await activity(10, "trade_buy", 1);
    async function advance(checkpoint: number) {
      const ms = now + (checkpoint === cp ? 10 : 11);
      await admin.query(`INSERT INTO checkpoint_journal
        (checkpoint, network, digest, previous_digest, epoch, timestamp_ms, total_transactions, format_version, payload, payload_hash)
        VALUES ($1,'mainnet',$2, NULL, 900,$3, 0, 1,''::bytea, decode(repeat('00', 32),'hex'))`,
        [checkpoint, String(checkpoint).padStart(32, "2"), ms]);
      await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive=$1, timestamp_ms_hi_inclusive=$2 WHERE pipeline IN ('market','intake')", [checkpoint, ms]);
    }
    await advance(cp);
    const first = await prepare(reader, config, now + 100);
    assert.equal(first.queued, 2);
    const grad = first.claim!;
    assert.equal(grad.posts[0].kind, "graduated");
    const link = "https://blast.fun/presale/" + sale;
    assert.equal(message(grad.posts, now).reply_markup.inline_keyboard[0][0].url, link);
    assert.doesNotMatch(message(grad.posts, now).text, /Bonding curve/);
    await finish(reader, config.feed, grad, { status: "preview" }, now + 100);
    const buy = (await prepare(reader, config, now + 6000)).claim!;
    assert.equal(buy.posts[0].kind, "trade");
    assert.equal(buy.posts[0].progress, undefined);
    assert.deepEqual(buy.posts[0].trade?.day, { volume: "4.99", buys: 1, repeat: false });
    assert.ok(message(buy.posts, now).text.includes(link));
    await finish(reader, config.feed, buy, { status: "preview" }, now + 6000);
    // A group that joins after graduation gets only new trades, without a curve or replay.
    const late = { ...config, feed: "general" as const };
    assert.equal((await prepare(reader, late, now)).queued, 0);
    await activity(11, "trade_buy", 5.78, sale, "MOON", cp + 1);
    await advance(cp + 1);
    const next = await prepare(reader, late, now + 150000);
    assert.equal(next.queued, 1);
    assert.deepEqual(next.claim!.posts[0].trade?.day, { volume: "10.77", buys: 2, repeat: true });
    assert.equal(message(next.claim!.posts, now + 150000).reply_markup.inline_keyboard[0][0].url, link);
  } finally {
    await reader.end();
    await admin.end();
    await db.drop();
  }
});

test("QSUI isolates migrated venue buys, rejects a ticker clone and never replays preview into live", { skip }, async () => {
  const db = await freshTestDatabase();
  const admin = new Pool({ connectionString: db.url });
  const reader = new Pool({ connectionString: db.url, options: "-c role=blast_telegram" });
  const preview: Config = { ...config, feed: "qsui-dry-run", binding: "preview" };
  const live: Config = { ...config, feed: "qsui-live", binding: "qsui" };
  const solo = listedType("SOLO");
  try {
    await admin.query(`CREATE TABLE launch_rows(checkpoint bigint, tx_slot bigint, event_slot bigint,
      part bigint, timestamp_ms bigint, event_type text, payload jsonb, tx_digest text);
      CREATE VIEW chain_read_v1.launch_activity AS SELECT * FROM launch_rows;
      INSERT INTO blast_infra_fixture.coin_metadata(coin_type,symbol,decimals)
        VALUES ('${QSUI.coinType}','QSUI',9),('CLONE','QSUI',9),('${solo}','JustOneCoin',6);
      INSERT INTO pools VALUES
        ('blast_curve:${QSUI.launch}','blast_curve','${QSUI.coinType}','${solo}','migrated',${FIXTURE_CHECKPOINT},0,0,'{}'),
        ('blast_curve:${launch}','blast_curve','CLONE','${solo}','migrated',${FIXTURE_CHECKPOINT},0,0,'{}')`);
    await admin.query(await readFile(new URL("../../../scripts/telegram-reader.sql", import.meta.url), "utf8"));
    const now = await marketTime(admin);
    assert.equal((await prepare(reader, preview, now)).queued, 0);
    async function advance(n: number) {
      const cp = FIXTURE_CHECKPOINT + n;
      await admin.query(`INSERT INTO checkpoint_journal
        (checkpoint,network,digest,previous_digest,epoch,timestamp_ms,total_transactions,format_version,payload,payload_hash)
        VALUES ($1,'mainnet',$2,NULL,900,$3,0,1,''::bytea,decode(repeat('00',32),'hex'))`,
        [cp, String(n).padStart(32,"2"), now + n]);
      await admin.query(`INSERT INTO blast_infra_fixture.activity
        (checkpoint,tx_slot,event_slot,part,timestamp_ms,digest,kind,product,actor,tx_sender,
         coin_type,quote_type,quote_amount,venue,usd_value)
        VALUES ($1,1,1,0,$2,'fake','trade_buy','market','user','user','CLONE',$4,10000000,'cetus',840),
               ($1,1,2,0,$2,'sell','trade_sell','market','user','user',$3,$4,10000000,'cetus',10),
               ($1,1,3,0,$2,'buy','trade_buy','market','user','user',$3,$4,10000000,'cetus',12)`,
        [cp, now + n, QSUI.coinType, solo]);
      await admin.query("UPDATE watermarks SET checkpoint_hi_inclusive=$1,timestamp_ms_hi_inclusive=$2 WHERE pipeline IN ('market','intake')", [cp, now + n]);
    }
    await advance(1);
    const first = await prepare(reader, preview, now + 1);
    assert.equal(first.queued, 1);
    const post = first.claim!.posts[0];
    assert.equal(post.launch, QSUI.launch);
    assert.equal(post.coinType, QSUI.coinType);
    assert.match(message([post], now).text, /10 SOLO.*QSUI\/SOLO/s);
    await finish(reader, preview.feed, first.claim!, { status: "preview" }, now + 1);
    assert.equal((await prepare(reader, live, now + 1)).queued, 0);
    await advance(2);
    // Even a stale payload inserted into the correct queue cannot join a recap.
    await admin.query(`INSERT INTO telegram_posts(feed,source,launch,event_ms,priority,post)
      VALUES ('qsui-live','wrong',$1,$2,2,$3)`, [QSUI.launch, now, { ...post, source: "wrong", coinType: "CLONE" }]);
    const second = await prepare(reader, live, now + 2);
    assert.equal(second.queued, 1);
    assert.equal(second.claim?.posts.length, 1);
    assert.equal(second.claim?.posts[0].coinType, QSUI.coinType);
    assert.equal((await admin.query("SELECT status FROM telegram_posts WHERE source='wrong'")).rows[0].status, "superseded");
    await assert.rejects(prepare(reader, { ...live, binding: "other-chat" }, now + 3), /invalid_cursor/);
    await assert.rejects(admin.query(await readFile(new URL(
      "../../../../../packages/core/src/modules/database/migrations/0203_telegram_qsui.down.sql", import.meta.url), "utf8")), { code: "23514" });
  } finally {
    await reader.end();
    await admin.end();
    await db.drop();
  }
});

test("the whale size rule reads blast-infra's label reasons when the column exists, and nothing before it does", { skip }, async () => {
  const { WHALE_TRADE_SQL } = await import("./collect.ts");
  const db = await freshTestDatabase();
  const admin = new Pool({ connectionString: db.url });
  try {
    const before = await admin.query(`SELECT ${WHALE_TRADE_SQL} AS whale FROM (SELECT 1 AS usd) a`);
    assert.deepEqual(before.rows, [{ whale: null }]);
    const { rows } = await admin.query(`SELECT ${WHALE_TRADE_SQL} AS whale FROM (VALUES
      (1, NULL::jsonb),
      (2, '{"whale":[{"rule":"trade_usd","value":"12400.5","cutoff":"10000"}]}'),
      (3, '{"whale":[{"rule":"holding_bps","value":"412","cutoff":"300","balance":"1","live_supply":"2"}]}'),
      (4, '{"sniper":[{"rule":"first_minute_buy","value":14,"cutoff":60,"amount_usd":null,"coin_amount":"1","position":"1:1:1:0"}]}')
    ) a(n, label_reasons) ORDER BY n`);
    assert.deepEqual(rows.map((row) => row.whale), [false, true, false, false]);
  } finally {
    await admin.end();
    await db.drop();
  }
});
