import { accepts } from "./qsui.ts";
import { collectLocks } from "./vesting.ts";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { addBurnTotal, addDay, collect, market, type Identity, type Feed, type Tx } from "./collect.ts";
import { current, type Post, type QueuedPost, type State } from "./events.ts";
import { choose } from "./message.ts";
import type { Result } from "./delivery.ts";

export type Config = Identity & { feed: Feed; binding: string };
type Cursor = {
  vesting_checkpoint?: string | null;
  binding: string; checkpoint: string; checkpoint_ms: string;
  paused: boolean; next_send_ms: string; trade_sends: string[];
};
type Claim = { id: string; posts: Post[]; attempts: number };

async function reserve(tx: Tx, feed: Feed, cursor: Cursor, now: number, locks: boolean, launchpad: string): Promise<Claim | undefined> {
  if (Number(cursor.next_send_ms) > now) return;
  // Do not touch the restricted view if vesting is off or its collection failed.
  const active = locks ? `EXISTS (
    SELECT 1 FROM chain_read_v1.utility_vesting_schedules s
    WHERE s.schedule_id=substr(q.source,9) AND s.created_digest=q.post->>'digest'
      AND s.status='active' AND s.released=0 AND s.refunded=0
  )` : "false";
  const { rows } = await tx.read<State & { post: QueuedPost; attempts: number; active: boolean }>(
    `SELECT q.post,q.attempts,l.graduated,l.peak,l.progress,
       CASE WHEN q.post->>'kind'='vesting' THEN ${active} ELSE true END AS active
     FROM telegram_posts q
     LEFT JOIN telegram_launches l USING(feed,launch) WHERE q.feed=$1 AND q.status='queued'
       AND (CASE WHEN q.post->>'kind'='vesting' THEN $2::boolean ELSE l.launch IS NOT NULL END)
     ORDER BY q.priority,q.event_ms,q.source LIMIT 1000`, [feed, locks]);
  const ready: Post[] = [];
  const obsolete: string[] = [];
  const downgraded: string[] = [];
  for (const row of rows) {
    const lock = row.post.lock;
    const stale = row.post.kind === "vesting" && (!row.active || !lock?.finalMs || BigInt(lock.finalMs) <= BigInt(now));
    const post = stale ? undefined : current(row.post, row);
    if (!post || !accepts(feed, post)) obsolete.push(row.post.source);
    else if (post.kind !== row.post.kind) downgraded.push(post.source);
    else ready.push(post);
  }
  if (obsolete.length) await tx.write("telegram_posts",
    "UPDATE telegram_posts SET status='superseded' WHERE feed=$1 AND source=ANY($2)", [feed, obsolete]);
  if (downgraded.length) await tx.write("telegram_posts", `UPDATE telegram_posts SET priority=2,
    post=(post - 'level' - 'progress') || '{"kind":"trade"}'::jsonb WHERE feed=$1 AND source=ANY($2)`, [feed, downgraded]);
  const posts = choose(ready, now, cursor.trade_sends.map(Number));
  if (!posts.length) return;
  if (posts.length === 1) await addDay(tx, posts[0]);
  if (posts.length === 1) await addBurnTotal(tx, posts[0], launchpad);
  const id = randomUUID();
  const updated = await tx.write<{ attempts: number }>("telegram_posts", `UPDATE telegram_posts SET
    status='sending',claim=$3,claimed_ms=$4,attempts=attempts+1
    WHERE feed=$1 AND source=ANY($2) AND status='queued' RETURNING attempts`,
    [feed, posts.map((post) => post.source), id, now]);
  await tx.write("telegram_feeds", "UPDATE telegram_feeds SET next_send_ms=$2 WHERE feed=$1", [feed, now + 30_000]);
  return { id, posts, attempts: Math.max(...updated.rows.map((row) => row.attempts)) };
}

export function prepare(pool: Pool, config: Config, now: number, locks = false) {
  return withTransaction(pool, async (db) => {
    const tx = db.forModule("telegram");
    const { feed, binding } = config;
    const cut = await market(tx, config);
    await tx.write("telegram_feeds", `INSERT INTO telegram_feeds(feed,binding,checkpoint,checkpoint_ms)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [feed, binding, cut.checkpoint, cut.ms]);
    const { rows: [cursor] } = await tx.read<Cursor>("SELECT * FROM telegram_feeds WHERE feed=$1 FOR UPDATE", [feed]);
    const start = Number(cursor.checkpoint);
    if (cursor.binding !== binding || start > cut.checkpoint || start < cut.first - 1 ||
        Number(cursor.checkpoint_ms) > cut.ms) throw new Error("telegram.invalid_cursor");
    // Expire lost acknowledgments even during pauses, cooldowns and catch-up.
    await tx.write("telegram_posts", `UPDATE telegram_posts SET status='uncertain'
      WHERE feed=$1 AND status='sending' AND claimed_ms <= $2`, [feed, now - 30_000]);
    const end = Math.min(start + 128, cut.checkpoint);
    const caughtUp = end === cut.checkpoint;
    const queued = start === end ? 0 : await collect(tx, feed, config, start, Number(cursor.checkpoint_ms), end);
    if (start !== end) await tx.write("telegram_feeds",
      "UPDATE telegram_feeds SET checkpoint=$2,checkpoint_ms=$3 WHERE feed=$1",
      [feed, end, caughtUp ? cut.ms : cursor.checkpoint_ms]);
    const claim = caughtUp && !cursor.paused ? await reserve(tx, feed, cursor, now, locks, config.launchpad) : undefined;
    return { queued, claim, caughtUp, paused: cursor.paused, lag: now - cut.ms };
  }, { isolationLevel: "REPEATABLE READ", retry: true, label: "telegram.prepare" });
}

export function finish(pool: Pool, feed: Feed, claim: Claim, result: Result, now: number) {
  return withTransaction(pool, async (db) => {
    const tx = db.forModule("telegram");
    const { rows: [cursor] } = await tx.read<Cursor>("SELECT * FROM telegram_feeds WHERE feed=$1 FOR UPDATE", [feed]);
    const transient = result.status === "retry" && !result.wait;
    const status = result.status === "retry" || result.status === "paused" ? "queued" : result.status;
    const updated = await tx.write<{ failures: number; status: string }>("telegram_posts",
      `UPDATE telegram_posts SET failures=failures+$5,
        status=CASE WHEN failures+$5 >= 5 THEN 'rejected' ELSE $3 END,message_id=$4
       WHERE feed=$1 AND claim=$2 AND status='sending' RETURNING failures,status`,
      [feed, claim.id, status, result.status === "sent" ? result.id : null, transient ? 1 : 0]);
    if (updated.rowCount !== claim.posts.length) throw new Error("telegram.expired_claim");
    const sends = cursor.trade_sends.map(Number);
    if (claim.posts[0].kind === "trade" && (status === "sent" || status === "preview")) sends.push(now);
    const failures = Math.max(0, ...updated.rows.filter((row) => row.status === "queued").map((row) => row.failures));
    const delay = result.status === "retry" ? result.wait || 5000 * 2 ** failures : 0;
    await tx.write("telegram_feeds", `UPDATE telegram_feeds SET
      next_send_ms=$2,trade_sends=$3,paused=paused OR $4 WHERE feed=$1`,
      [feed, now + Math.max(5000, delay), sends.slice(-3), result.status === "paused"]);
    return updated.rows.some((row) => row.status === "rejected") ? "rejected" : status;
  }, { retry: true, label: "telegram.finish" });
}

// Keep a delayed delivery through its full claim window plus seven days.
// Superseded rows without a claim still expire by event time.
export function prune(pool: Pool, feed: Feed, now: number) {
  return withTransaction(pool, (db) => db.forModule("telegram").write("telegram_posts",
    `DELETE FROM telegram_posts WHERE feed=$1 AND source IN (
      SELECT source FROM telegram_posts WHERE feed=$1 AND event_ms < $2 AND status IN ('preview','sent','superseded')
        AND (claimed_ms IS NULL OR claimed_ms + 30000 < $2)
      ORDER BY event_ms LIMIT 5000)`, [feed, now - 7 * 86400_000]));
}

export function prepareLocks(pool: Pool, config: Config) {
  return withTransaction(pool, async db => {
    const tx = db.forModule("telegram");
    const { rows: [cursor] } = await tx.read<Cursor>("SELECT * FROM telegram_feeds WHERE feed=$1 FOR UPDATE", [config.feed]);
    if (!cursor || cursor.binding !== config.binding || cursor.vesting_checkpoint === undefined)
      throw new Error("telegram.vesting_unavailable");
    const cut = await market(tx, config);
    return collectLocks(tx, config, cursor.vesting_checkpoint, cut.checkpoint);
  }, { isolationLevel: "REPEATABLE READ", retry: true, label: "telegram.vesting" });
}
