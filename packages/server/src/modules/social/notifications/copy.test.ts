import assert from "node:assert/strict";
import test from "node:test";

import { socialNotificationPageSchema, socialNotificationWirePageSchema } from "@blast/core/modules/social/contracts/notifications.ts";
import { renderNotification, type NotificationRow } from "@blast/server/modules/social/notifications/copy.ts";
import { decodeNotificationCursor, encodeNotificationCursor, parseNotificationPage } from "@blast/server/modules/social/notifications/store.ts";

const NOW = Date.UTC(2026, 9, 3, 12);
const L = `0x${"1a0c4".padStart(64, "0")}`;

function row(fields: Partial<NotificationRow>): NotificationRow {
  return {
    id: "1", kind: "follow", launch_id: L, occurred_at_ms: NOW - 14 * 60_000, data: {}, read: false,
    coin_name: "Meridian", coin_symbol: "MRDN", coin_icon_url: "https://cdn/m.png", coin_token: "0xa::mrdn::MRDN",
    venue: "bluefin",
    callsign: null, display_name: null, avatar_url: null, x_handle: null, why: null,
    ...fields,
  };
}

test("UI-13 copy: a buy by somebody you follow reads like the tape, and points at the coin", () => {
  const follow = renderNotification(row({ data: { usd: "13680" }, callsign: "lucaromano", display_name: "Luca Romano" }), NOW);
  // One grammar with the tape and the ticker, dollars at the buy's own time.
  assert.deepEqual([follow.title, follow.sub], ["Luca blasted $13,680 into Meridian", ""]);
  assert.equal(follow.href, `/coin/${L}`);
  assert.deepEqual(follow.coin, { coin_key: L, coin_type: "0xa::mrdn::MRDN", name: "Meridian", symbol: "MRDN", icon_url: "https://cdn/m.png" });
  assert.deepEqual(follow.actor, { callsign: "lucaromano", display_name: "Luca Romano", avatar_url: null, verified: false });
  // Their why carries the second line when they wrote one.
  assert.equal(renderNotification(row({ data: { usd: "20" }, callsign: "mirachen", why: "early and cheap" }), NOW).sub, "“early and cheap”");
});

test("a buy with no dollar figure and no name still reads", () => {
  const anonymous = renderNotification(row({ data: {}, callsign: null, display_name: null }), NOW);
  assert.equal(anonymous.title, "A wallet blasted into Meridian");
  assert.equal(anonymous.actor, null);
  assert.equal(renderNotification(row({ data: {}, callsign: "anon_1" }), NOW).title, "@anon_1 blasted into Meridian");
});

test("a sell and a venue buy use their own verbs", () => {
  const named = { callsign: "kaimoreno", display_name: "Kai Moreno" };
  assert.equal(renderNotification(row({ ...named, data: { usd: "400", side: "sell" } }), NOW).title, "Kai sold $400 of Meridian");
  assert.equal(renderNotification(row({ ...named, data: { usd: "400", dex: true } }), NOW).title, "Kai bought $400 of Meridian");
  assert.equal(renderNotification(row({ ...named, data: { side: "sell", dex: true } }), NOW).title, "Kai sold Meridian");
});

test("a followed coin's dev is named when the naming rule allows, else called the dev", () => {
  const unnamed = renderNotification(row({ data: { usd: "900", side: "sell", dev: true } }), NOW);
  assert.deepEqual([unnamed.title, unnamed.sub, unnamed.actor], ["The dev sold $900 of Meridian", "", null]);
  const named = renderNotification(row({ data: { usd: "900", side: "sell", dev: true }, callsign: "kaimoreno", display_name: "Kai Moreno" }), NOW);
  // A coin's follower may not know who the dev is, so the second line says.
  assert.deepEqual([named.title, named.sub], ["Kai sold $900 of Meridian", "Meridian’s dev"]);
});

test("every coin action reads as one line with its amount", () => {
  const dev = { dev: true };
  const title = (data: Record<string, unknown>) => renderNotification(row({ data }), NOW).title;
  assert.equal(title({ action: "launch", ...dev }), "The dev launched Meridian");
  assert.equal(title({ action: "creator_fees", q: "12500000000", qd: 9, qs: "SUI", ...dev }), "The dev claimed 12.5 SUI in creator fees from Meridian");
  assert.equal(title({ action: "creator_fees", ...dev }), "The dev claimed creator fees from Meridian");
  assert.equal(title({ action: "creator_caps", ...dev }), "The dev claimed the creator caps of Meridian");
  assert.equal(title({ action: "vest", m: "1200000000000", md: 6, ...dev }), "The dev locked 1.2M MRDN in vesting");
  assert.equal(title({ action: "vest_claim", m: "50000000000", md: 6 }), "A wallet claimed 50,000 MRDN from vesting");
  assert.equal(title({ action: "airdrop", m: "1000000000000", md: 6, n: 25 }), "A wallet airdropped 1M MRDN to 25 wallets");
  assert.equal(title({ action: "transfer", m: "3000000", md: 6, n: 1, ...dev }), "The dev sent 3 MRDN to another wallet");
  // An amount the write could not record never prints as zero.
  assert.equal(title({ action: "vest", m: "x", md: 6 }), "A wallet locked Meridian in vesting");
  // A launch says nothing more: the coin is the dev's by definition.
  assert.equal(renderNotification(row({ data: { action: "launch", dev: true }, callsign: "kaimoreno", display_name: "Kai" }), NOW).sub, "");
});

test("a graduation names where the coin trades now", () => {
  const graduated = renderNotification(row({ kind: "graduated", data: {} }), NOW);
  assert.deepEqual([graduated.title, graduated.sub], ["Meridian graduated", "Now trading on Bluefin"]);
  assert.equal(graduated.href, `/coin/${L}`);
  // No actor: a graduation is the coin's own news.
  assert.equal(graduated.actor, null);
  assert.equal(renderNotification(row({ kind: "graduated", venue: null }), NOW).sub, "Now trading");
});

test("a referral payout is not about a coin, and keeps its own line and link", () => {
  const paid = renderNotification(row({ kind: "referral_paid", launch_id: null, coin_name: null }), NOW);
  assert.deepEqual([paid.title, paid.sub], ["We contributed your share", ""]);
  assert.equal(paid.href, "/invites");
  assert.equal(paid.coin, null);
  // `funded` draws a check in the info tone, which is what a payout is. The
  // graduated badge is the up arrow a risen coin gets, and no coin rose here;
  // there is no notifications board to defer to, so this is decided on merit.
  assert.equal(paid.kind, "funded");
});

test("a coin the reader called, past a threshold, reads the price now only while it is fresh", () => {
  const data = { t: 100, e: "0.31", p: "0.62" };
  const fresh = renderNotification(row({ kind: "call_up", data, price_usd: "0.6127", price_as_of_ms: String(NOW - 30_000) }), NOW);
  assert.deepEqual([fresh.title, fresh.sub], ["MRDN is up 100% since your call", "Called at $0.3100 · now $0.6127"]);
  const stale = renderNotification(row({ kind: "call_up", data, price_usd: "0.6127", price_as_of_ms: String(NOW - 3 * 3_600_000) }), NOW);
  assert.equal(stale.sub, "Called at $0.3100");
});

test("UI-13 paging: the cursor round-trips and refuses edits; limit 1 to 50", () => {
  const cursor = encodeNotificationCursor({ occurredAtMs: 1_790_000_000_000, id: "42" });
  assert.deepEqual(decodeNotificationCursor(cursor), { occurredAtMs: 1_790_000_000_000, id: "42" });
  assert.throws(() => decodeNotificationCursor(`${cursor}x`), { code: "invalid_parameter" });
  assert.throws(() => decodeNotificationCursor("e30.abc"), { code: "invalid_parameter" });
  assert.deepEqual(parseNotificationPage(new URLSearchParams()), { limit: 30, before: null });
  assert.equal(parseNotificationPage(new URLSearchParams("limit=50")).limit, 50);
  assert.throws(() => parseNotificationPage(new URLSearchParams("limit=0")), { code: "invalid_parameter" });
  assert.throws(() => parseNotificationPage(new URLSearchParams("limit=51")), { code: "invalid_parameter" });
});

test("the first-party notification boundary keeps complete producer copy", () => {
  const notification = renderNotification(row({
    kind: "follow", callsign: "mirachen", coin_name: "x".repeat(301), why: "y".repeat(601),
  }), NOW);
  const page = { items: [notification], next_cursor: null, unread_count: 1 };
  assert.ok(notification.title.length > 300);
  assert.equal(notification.sub, `“${"y".repeat(601)}”`);
  assert.equal(socialNotificationPageSchema.safeParse(page).success, false);
  assert.deepEqual(socialNotificationWirePageSchema.parse(page), page);
});

test("a row with no launch never offers a dead coin link", () => {
  // The reads exclude such a row; if one ever reached here it must not send
  // the reader to /coin/null.
  const orphan = renderNotification(row({ kind: "graduated", launch_id: null, coin_name: null, coin_symbol: null, coin_icon_url: null, coin_token: null }), NOW);
  assert.equal(orphan.href, "/");
  assert.equal(orphan.coin, null);
  assert.equal(renderNotification(row({ kind: "referral_paid", launch_id: null }), NOW).href, "/invites");
});

test("a backed presale says whether it succeeded or failed, and opens the sale", () => {
  const P = `0x${"5a1e".padStart(64, "0")}`;
  const sale = (fields: Partial<NotificationRow>) => row({
    launch_id: null, coin_name: null, coin_symbol: null, coin_icon_url: null, coin_token: null,
    presale_id: P, sale_name: "Kelp", sale_symbol: "KELP", sale_icon_url: "https://cdn/k.png", sale_token: "0xb::kelp::KELP",
    raise_target: "100", total_commitments: "100", venue: "cetus", ...fields,
  });
  const funded = renderNotification(sale({ kind: "funded" }), NOW);
  assert.deepEqual([funded.title, funded.sub, funded.href], ["Kelp is funded", "Trading opens on Cetus", `/presale/${P}`]);
  assert.deepEqual(funded.presale, { presale_id: P, name: "Kelp", symbol: "KELP", icon_url: "https://cdn/k.png", coin_type: "0xb::kelp::KELP" });
  assert.equal(renderNotification(sale({ kind: "funded", total_commitments: "240" }), NOW).sub, "2.4× oversubscribed · trading opens on Cetus");
  const launched = renderNotification(sale({ kind: "claim", data: { refund: false } }), NOW);
  assert.deepEqual([launched.title, launched.sub], ["Kelp launched", "Your $KELP are ready to claim"]);
  const refunded = renderNotification(sale({ kind: "claim", data: { refund: true } }), NOW);
  assert.deepEqual([refunded.title, refunded.sub], ["Kelp didn\u2019t reach its target", "Your refund is ready to claim"]);
  assert.ok(socialNotificationPageSchema.safeParse({ items: [funded, launched, refunded], next_cursor: null, unread_count: 0 }).success);
});
