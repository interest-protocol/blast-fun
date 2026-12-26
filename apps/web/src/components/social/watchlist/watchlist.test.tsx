import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { SocialPresaleSummary } from "@blast/core/modules/social/contracts/presales.ts";

import type { ApiResult } from "#web/components/social/social-api.ts";
import { clearViewerQueries } from "#web/lib/query/invalidate.ts";
import { createTestQueryClient, settleQueries } from "#web/lib/query/test-client.ts";
import { FollowingList } from "./FollowingPresales";
import { WatchlistCardView } from "./WatchlistCard";
import { cachedWatchlistCalls } from "./watchlist-cache.ts";
import { fetchWatchlistKeys } from "./watchlist-client.ts";
import { rowOfProfilePresale, rowOfSummary, watchedCoin, watchedCoinIds, watchlistLine, type WatchlistRow } from "./watchlist-model";
import { WatchlistStore, type WatchlistCalls } from "./watchlist-store";

const NOW = Date.UTC(2026, 9, 3, 18);
const HOUR = 3_600_000;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function summary(n: number, over: Partial<SocialPresaleSummary> = {}): SocialPresaleSummary {
  return {
    presale_id: id(n), name: `Sale ${n}`, symbol: `S${n}`, icon_url: "", phase: "open", venue: "cetus",
    start_ms: NOW - HOUR, end_ms: NOW + 6 * HOUR + 12 * 60_000 + 41_000, ended_ms: null, launched_ms: null,
    target_usd: "250000.00", raised_usd: "184221.00", quote_type: "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC", quote_symbol: "USDC", quote_decimals: 6, target_atoms: "250000000000",
    raised_atoms: "184221000000", fill_bps: 7368, participants: 1012, interested: 3,
    presale_price_usd: null, presale_price_quote: null, price_usd: null, multiple: null, verified_team: false, audited: false, metadata: null, ...over,
  };
}

/** Scripted calls: keys (the stars, newest first), a page of saved presales and writes answered in order (`writes` default ok). */
function scripted(ids: string[], writes: ApiResult<null>[] = []) {
  const log: string[] = [];
  let release: (() => void) | null = null;
  const calls: WatchlistCalls = {
    keys: async () => {
      log.push("keys");
      if (release === null) await new Promise<void>((resolve) => { release = resolve; });
      return { status: "ok", body: { keys: ids }, httpStatus: 200 };
    },
    page: async () => {
      log.push("page");
      const items = ids.filter((key) => !key.includes("::")).map((presale) => ({ presale: summary(Number.parseInt(presale.slice(2), 16)), added_ms: 1, starred: true, followed: false }));
      return { status: "ok", body: { items, total: items.length, next_cursor: null, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } }, httpStatus: 200 };
    },
    set: async (_options, presaleId, on) => {
      log.push(`${on ? "PUT" : "DELETE"} ${presaleId}`);
      return writes.shift() ?? { status: "ok", body: null, httpStatus: 204 };
    },
  };
  return {
    calls,
    log,
    release: () => (release ? release() : (release = () => undefined)),
  };
}

const options = { getAccessToken: async () => "token" };

test("the watchlist keys client keeps sales and curve coins in saved order and rejects duplicates", async () => {
  const body = { keys: [id(2), `${id(3)}::curve::CURVE`, id(1)] };
  const read = (value: unknown) => fetchWatchlistKeys({
    ...options,
    fetch: async () => Response.json(value, { headers: { "X-Request-ID": "watchlist-ref" } }),
  });

  assert.deepEqual(await read(body), { status: "ok", body, httpStatus: 200 });
  assert.deepEqual(await read({ keys: [id(1), id(1)] }), {
    status: "error",
    code: "invalid_response",
    httpStatus: 200,
    requestId: "watchlist-ref",
  });
});

test("UI-12 (OA-11): the store reads the ids once; a star shows at once and is written; a toggle crossing the read wins", async () => {
  const { calls, log, release } = scripted([id(1)]);
  const store = new WatchlistStore(options, calls);
  const reading = store.loadIds();
  void store.loadIds();
  assert.equal(store.getSnapshot().status, "loading");
  // Unstar 1 and star 2 while the read is in flight.
  const off = store.toggle({ presale_id: id(1) }, false);
  const on = store.toggle(summary(2), true);
  assert.equal(store.has(id(2)), true);
  release();
  await reading;
  assert.deepEqual([await off, await on], ["off", "on"]);
  assert.deepEqual([...store.getSnapshot().ids], [id(2)]);
  assert.equal(store.getSnapshot().status, "ready");
  assert.deepEqual(log, ["keys", `DELETE ${id(1)}`, `PUT ${id(2)}`]);
});

test("UI-12: a refused star goes back; a full watchlist says so; the card's rows follow a change", async () => {
  const { calls, release } = scripted([id(1), id(3)], [{ status: "error" }, { status: "ok", body: null, httpStatus: 204 }, { status: "refused", code: "watchlist_limit", retryAfterSeconds: null }]);
  release();
  const store = new WatchlistStore(options, calls);
  await store.loadIds();
  await store.loadRows();
  assert.deepEqual(store.getSnapshot().rows?.items.map((item) => item.presale.presale_id), [id(1), id(3)]);
  let notified = 0;
  store.subscribe(() => (notified += 1));
  // A failed unstar: the row and the star come back.
  const failing = store.toggle({ presale_id: id(1) }, false);
  assert.deepEqual(store.getSnapshot().rows?.items.map((item) => item.presale.presale_id), [id(3)]);
  assert.equal(store.getSnapshot().rows?.total, 1);
  // A save made while the unstar is in flight stays first.
  const saving = store.toggle(summary(2), true);
  assert.equal(await failing, "failed");
  assert.equal(await saving, "on");
  assert.deepEqual([...store.getSnapshot().ids], [id(2), id(1), id(3)]);
  assert.equal(store.getSnapshot().rows?.total, 2);
  // A star past the limit: "limit", not starred.
  assert.equal(await store.toggle(summary(4), true), "limit");
  assert.equal(store.has(id(4)), false);
  assert.ok(notified >= 4);
  // A good star leads the card at once.
  const starring = store.toggle(summary(5), true);
  assert.equal(store.getSnapshot().rows?.items[0]?.presale.presale_id, id(5));
  assert.equal(await starring, "on");
});

test("a page requested before an unsave cannot restore the removed row", async (t) => {
  const client = createTestQueryClient();
  t.after(() => client.clear());
  const store = new WatchlistStore(options, cachedWatchlistCalls(client));
  const saved = new Set([1, 2]);
  const started = Promise.withResolvers<void>();
  const stale = Promise.withResolvers<void>();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      saved.delete(input.endsWith(id(1)) ? 1 : 2);
      return new Response(null, { status: 204 });
    }
    if (input.endsWith("/keys")) return Response.json({ keys: [...saved].map(id) });
    const items = [...saved].map((n) => ({ presale: summary(n), added_ms: 1, starred: true, followed: false }));
    if (++reads === 2) {
      started.resolve();
      await stale.promise;
    }
    return Response.json({ items, total: items.length, next_cursor: null, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } });
  });

  await store.loadIds();
  await store.loadRows();
  assert.equal(store.getSnapshot().rows?.total, 2);
  assert.equal(await store.toggle({ presale_id: id(1) }, false), "off");
  await started.promise;
  assert.equal(await store.toggle({ presale_id: id(2) }, false), "off");
  assert.deepEqual(store.getSnapshot().rows?.items, []);
  stale.resolve();
  await settleQueries(client);
  assert.deepEqual(store.getSnapshot().rows?.items, []);
  assert.equal(store.getSnapshot().rows?.total, 0);
});

test("an older page cannot repaint a row while its removal is pending", async () => {
  const { calls } = scripted([id(1)]);
  const removing = Promise.withResolvers<ApiResult<null>>();
  const pendingPage = Promise.withResolvers<Awaited<ReturnType<WatchlistCalls["page"]>>>();
  const store = new WatchlistStore(options, { ...calls, page: () => pendingPage.promise, set: () => removing.promise });
  const read = store.loadRows();
  const removal = store.toggle({ presale_id: id(1) }, false);

  pendingPage.resolve(await calls.page(options, 10));
  await read;
  assert.deepEqual(store.getSnapshot().rows?.items.map((item) => item.presale.presale_id), []);
  removing.resolve({ status: "error" });
  assert.equal(await removal, "failed");
});

test("a failed removal restores its row after a separate removal succeeds", async () => {
  const saved = [id(1), id(2)];
  const { calls } = scripted(saved);
  const refused = Promise.withResolvers<ApiResult<null>>();
  const store = new WatchlistStore(options, {
    ...calls,
    set: (opts, key, on) => {
      if (key === id(1)) return refused.promise;
      saved.splice(saved.indexOf(key), 1);
      return calls.set(opts, key, on);
    },
  });
  await store.loadRows();
  const first = store.toggle({ presale_id: id(1) }, false);
  assert.equal(await store.toggle({ presale_id: id(2) }, false), "off");
  refused.resolve({ status: "error" });
  const outcome = await first;
  assert.deepEqual(store.getSnapshot().rows?.items.map((item) => item.presale.presale_id), [id(1)]);
  assert.equal(store.getSnapshot().rows?.total, 1);
  assert.equal(outcome, "failed");
});

test("a presale accepts one watchlist write at a time", async () => {
  const { calls, log } = scripted([]);
  const save = Promise.withResolvers<ApiResult<null>>();
  const store = new WatchlistStore(options, { ...calls, set: (opts, key, on) => on ? save.promise : calls.set(opts, key, on) });
  const saving = store.toggle(summary(1), true);
  assert.equal(store.isPending(id(1)), true);
  assert.equal(await store.toggle(summary(1), false), "pending");
  assert.equal(store.has(id(1)), true);
  assert.deepEqual(log, []);
  save.resolve({ status: "ok", body: null, httpStatus: 204 });
  assert.equal(await saving, "on");
  assert.equal(await store.toggle(summary(1), false), "off");
  assert.deepEqual(log, [`DELETE ${id(1)}`]);
});

test("a previous viewer's removal leaves the current viewer's card read alone", async (t) => {
  const client = createTestQueryClient();
  t.after(() => client.clear());
  let viewer = "first";
  const captureViewer = () => {
    const captured = viewer;
    return () => viewer === captured;
  };
  const firstWrite = Promise.withResolvers<Response>();
  const secondRead = Promise.withResolvers<Response>();
  const secondReadStarted = Promise.withResolvers<void>();
  const page = (n: number) => Response.json({
    items: [{ presale: summary(n), added_ms: 1, starred: true, followed: false }],
    total: 1, next_cursor: null, as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 },
  });
  t.mock.method(globalThis, "fetch", async (_: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return firstWrite.promise;
    if (new Headers(init?.headers).get("authorization") === "Bearer first") return page(1);
    secondReadStarted.resolve();
    return secondRead.promise;
  });

  const first = new WatchlistStore({ getAccessToken: async () => "first" }, cachedWatchlistCalls(client), captureViewer);
  await first.loadRows();
  const removing = first.toggle(summary(1), false);
  viewer = "second";
  clearViewerQueries(client);
  const second = new WatchlistStore({ getAccessToken: async () => "second" }, cachedWatchlistCalls(client), captureViewer);
  const reading = second.loadRows();
  await secondReadStarted.promise;
  firstWrite.resolve(new Response(null, { status: 204 }));
  assert.equal(await removing, "superseded");
  secondRead.resolve(page(2));
  await reading;
  assert.deepEqual(second.getSnapshot().rows?.items.map((item) => item.presale.presale_id), [id(2)]);
});

test("a saved curve coin joins the ids at once but never the card's sale rows", async () => {
  const curve = `${id(3)}::curve::CURVE`;
  const { calls, release } = scripted([id(1)]);
  release();
  const store = new WatchlistStore(options, calls);
  await store.loadIds();
  await store.loadRows();
  const pending = store.toggle({ presale_id: curve }, true);
  // The newest save leads, so Home's first 50 always hold it.
  assert.deepEqual([...store.getSnapshot().ids], [curve, id(1)]);
  assert.deepEqual(store.getSnapshot().rows?.items.map((item) => item.presale.presale_id), [id(1)]);
  assert.equal(store.getSnapshot().rows?.total, 1);
  assert.equal(await pending, "on");
});

// A presale's name is followed by its tag, which is only seen, and by the same word for a screen reader.
test("UI-12 (§5.5): the watchlist lines and the card", () => {
  const open = rowOfSummary(summary(1, { name: "Meridian" }));
  assert.equal(watchlistLine(open, NOW), "73% filled · 6h 12m left");
  const pending = rowOfSummary(summary(2, { name: "Sable", phase: "pending", start_ms: Date.UTC(2026, 9, 14, 18) }));
  assert.equal(watchlistLine(pending, NOW), "Opens Oct 14, 18:00 UTC");
  assert.equal(watchlistLine(rowOfSummary(summary(3, { phase: "trading", multiple: "4.2" })), NOW), "4.2× since presale");
  assert.equal(watchlistLine(rowOfSummary(summary(3, { phase: "trading", multiple: null })), NOW), "Trading");
  assert.equal(watchlistLine(rowOfSummary(summary(4, { phase: "funded" })), NOW), "Funded");
  assert.equal(watchlistLine(rowOfProfilePresale({ presale_id: id(5), symbol: "C", name: "Cobalt", icon_url: "", status: "cancelled", venue: "cetus", start_ms: 0, end_ms: 0, fill_pct: 20, quote_symbol: "USDC", quote_decimals: 6, launched_ms: null, first_unlock_ms: null }), NOW), "Cancelled");

  const rows: WatchlistRow[] = [open, pending, rowOfSummary(summary(4, { name: "Cobalt", phase: "funded" }))];
  const html = renderToStaticMarkup(<WatchlistCardView items={rows} nowMs={NOW} status="ready" total={3} />);
  const text = html.replace(/<svg.*?<\/svg>|<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /Following 3 Meridian Presale Presale 73% filled · 6h 12m left Sable Presale Presale Opens 14 Oct ’26 Cobalt Presale Presale Funded/);
  assert.doesNotMatch(html, /<button|Notify/);
  assert.equal((html.match(/href="\/presale\//g) ?? []).length, 3);
  // Empty and visitor states keep the short status, without a count. Errors retain retry.
  assert.match(renderToStaticMarkup(<WatchlistCardView items={[]} nowMs={NOW} status="visitor" total={0} />), /<span>Following<\/span><\/h3><div class="[^"]*compactEmpty[^"]*"[^>]*><p[^>]*>No followed presales<\/p>/);
  assert.doesNotMatch(renderToStaticMarkup(<WatchlistCardView items={[]} nowMs={NOW} status="loading" total={0} />), /No followed presales/);
  // The title says it; no sentence repeating what a watchlist is for (Jose, 2026-12-18).
  const empty = renderToStaticMarkup(<WatchlistCardView items={[]} nowMs={NOW} status="ready" total={0} />);
  assert.match(empty, /No followed presales.*Browse launches/);
  assert.doesNotMatch(empty, /Save a presale/);
  assert.match(renderToStaticMarkup(<WatchlistCardView items={[]} nowMs={NOW} status="error" total={0} />), /couldn’t load.*Try again/);
});

test("the boards' watchlist: a presale now trading is a coin row (ticker, price, 24h change), listed first", () => {
  const coin = rowOfSummary(summary(6, { name: "Hippo", symbol: "HIPPO", phase: "trading", price_usd: "0.00000812", multiple: "4.2" }));
  const falling = rowOfSummary(summary(7, { name: "Navi", symbol: "NAVX", phase: "trading", price_usd: "0.0412", multiple: "0.8" }));
  const open = rowOfSummary(summary(1, { name: "Meridian" }));
  const pending = rowOfSummary(summary(2, { name: "Sable", phase: "pending", start_ms: Date.UTC(2026, 9, 14, 18) }));
  const unpriced = rowOfSummary(summary(8, { name: "Quiet", phase: "trading", price_usd: null, multiple: null }));
  const changes = new Map([[id(6), 1820], [id(7), -305]]);
  const html = renderToStaticMarkup(<WatchlistCardView changes={changes} items={[pending, open, unpriced, coin, falling]} nowMs={NOW} status="ready" total={5} />);
  const text = html.replace(/<svg.*?<\/svg>|<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(text, /Following 5 HIPPO \$0\.0₅812 \+18\.2% NAVX \$0\.0412 −3\.05% Meridian Presale Presale 73% filled · 6h 12m left Sable Presale Presale Opens 14 Oct ’26 Quiet Presale Presale Trading/);
  assert.match(html, /<span class="up">\+18\.2%<\/span>/);
  assert.match(html, /<span class="down">−3\.05%<\/span>/);
  assert.match(html, /aria-label="HIPPO, \$0\.0₅812, \+18\.2% today"/);
  assert.doesNotMatch(text, /×/, "the multiple since the presale is not drawn under a coin's price");
  // Only the coin rows' changes are read.
  assert.deepEqual(watchedCoinIds([pending, open, unpriced, coin, falling]), [id(6), id(7)]);
});

test("a coin row's 24h change: up, down, none (left out, never the multiple or a dash) and still reading", () => {
  const coin = rowOfSummary(summary(6, { symbol: "CETUS", phase: "trading", price_usd: "0.0951", multiple: "4.2" }));
  assert.deepEqual(watchedCoin(coin, 571)?.move, { text: "+5.71%", tone: "up" });
  assert.deepEqual(watchedCoin(coin, -305)?.move, { text: "−3.05%", tone: "down" });
  assert.deepEqual(watchedCoin(coin, 0)?.move, { text: "+0%", tone: "up" });
  assert.equal(watchedCoin(coin, null)?.move, null);
  assert.equal(watchedCoin(coin, null)?.label, "CETUS, $0.0951");
  assert.equal(watchedCoin(coin, undefined)?.move, "loading");
  const shown = (changes?: ReadonlyMap<string, number | null>) => renderToStaticMarkup(<WatchlistCardView changes={changes} items={[coin]} nowMs={NOW} status="ready" total={1} />);
  // No change: the price alone.
  assert.match(shown(new Map([[id(6), null]])), /<span class="v"><b>\$0\.0951<\/b><\/span>/);
  // Still reading: a skeleton in the change's place, out of the accessible name.
  const reading = shown(new Map());
  assert.match(reading, /<span class="v"><b>\$0\.0951<\/b><span aria-hidden="true" class="text">\+0\.00%<\/span><\/span>/);
  assert.match(reading, /aria-label="CETUS, \$0\.0951"/);
});

test("another tab requests a fresh read without displacing an optimistic change", async () => {
  const { calls, release } = scripted([]);
  release();
  const server = [id(1)];
  const reads: boolean[] = [];
  let broadcasts = 0;
  const store = new WatchlistStore(options, {
    ...calls,
    keys: async (_options, fresh) => {
      reads.push(Boolean(fresh));
      return { status: "ok", body: { keys: server.slice() }, httpStatus: 200 };
    },
  });
  store.setSavedHandler(() => { broadcasts++; });
  store.refresh();
  assert.deepEqual(reads, [], "unopened lists stay lazy");
  await store.loadIds();
  const save = store.toggle(summary(2), true);
  server.unshift(id(3), id(2));
  store.refresh();
  store.refresh();
  assert.deepEqual(reads, [false]);
  assert.deepEqual([...store.getSnapshot().ids], [id(2), id(1)]);
  assert.equal(await save, "on");
  assert.deepEqual(reads, [false, true]);
  assert.deepEqual([...store.getSnapshot().ids], server);
  assert.equal(broadcasts, 1, "a refresh never echoes");
});

test("a stale viewer read never publishes keys, a failed save never broadcasts", async () => {
  const { calls, release } = scripted([id(1)], [{ status: "error" }]);
  let same = true;
  const store = new WatchlistStore(options, calls, () => () => same);
  store.setSavedHandler(() => assert.fail("no saved change"));
  const read = store.loadIds();
  same = false;
  release();
  await read;
  assert.equal(store.has(id(1)), false);
  const next = new WatchlistStore(options, calls);
  next.setSavedHandler(() => assert.fail("no saved change"));
  await next.loadIds();
  assert.equal(await next.toggle(summary(2), true), "failed");
  assert.deepEqual([...next.getSnapshot().ids], [id(1)]);
});

test("profile Following is the one shared list, with an empty state that leads to a presale", () => {
  const empty = renderToStaticMarkup(<FollowingList items={[]} status="ready" nowMs={NOW} />);
  assert.match(empty, /No followed presales yet/);
  assert.match(empty, /href="\/"/);
  assert.doesNotMatch(empty, /data-aside-card|compactEmpty|<h3/);
  const pending = rowOfSummary(summary(2, { name: "Sable", phase: "pending" }));
  const coin = rowOfSummary(summary(3, { name: "Kite", phase: "trading", price_usd: "0.12" }));
  const rows = renderToStaticMarkup(<FollowingList items={[pending, coin]} status="ready" nowMs={NOW}
    changes={new Map([[coin.presale_id, 571]])} />);
  assert.match(rows, /Coin.*Price · Status.*KITE.*\+5.71%.*SABLE/i);
  assert.equal((rows.match(/data-slot="data-row"/g) ?? []).length, 2);
  assert.doesNotMatch(rows, /data-aside-card|listCard|<h3/);
});
