import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { PUBLIC_READ_OPTIONS } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { BEHIND_SHARED_MS, cachedMarketUpstream, LINKS_SHARED_MS, unpack } from "@blast/server/modules/launchpad-market/public-cache.ts";
import { createMarketRoutes } from "@blast/server/modules/launchpad-market/routes.ts";
import { createPublicPresaleReader } from "@blast/server/modules/social/presales/public-reads.ts";
import { testClient } from "../../../../core/test/fixtures/lib/web-security/client-address.ts";

const origin = "https://synthetic.invalid";
/** JSON that gzip cannot bring under the shared cache's limit. */
const unpackable = () => JSON.stringify({ value: randomBytes(512 * 1_024).toString("base64") });

test("market routes use bounded cached text without constructing and re-reading an intermediate Response", async () => {
  let reads = 0;
  const shared = cachedMarketUpstream({ origin, fetch: async () => Response.json({ reads: ++reads }) }, createPublicPresaleReader());
  const routes = createMarketRoutes({
    limiter: null,
    upstream: () => ({
      ...shared,
      fetch: () => assert.fail("The route should use the already-bounded text path"),
    }),
  });
  for (let i = 0; i < 2; i++) {
    const response = await routes.handle(new Request(`https://blast.test/api/launchpad/market/pools/blast_curve/0x${"a".repeat(64)}`), testClient());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { reads: 1 });
  }
  assert.equal(reads, 1);
});

test("market data coalesces across callers for five seconds while status stays fresh", async () => {
  let now = 0;
  let sourceReads = 0;
  const upstream = cachedMarketUpstream({ origin, fetch: async () => {
    sourceReads++;
    return Response.json({ sourceRead: sourceReads });
  } }, createPublicPresaleReader(() => now));
  const path = `${origin}/v1/pools/blast_curve/fixture/candles?interval=1m`;
  const replies = await Promise.all(Array.from({ length: 100 }, () => upstream.fetch(path)));
  assert.equal(sourceReads, 1);
  for (const reply of replies) assert.deepEqual(await reply.json(), { sourceRead: 1 });
  now = 5_000;
  assert.deepEqual(await (await upstream.fetch(path)).json(), { sourceRead: 2 });
  for (let i = 0; i < 2; i++) await upstream.fetch(`${origin}/v1/status`);
  assert.equal(sourceReads, 4, "Status must not hide changes in readiness/lag");
});

test("market errors and malformed success bodies are never cached", async () => {
  for (const status of [401, 404, 429, 503, 200]) {
    let reads = 0;
    const upstream = cachedMarketUpstream({ origin, fetch: async () => {
      reads++;
      return new Response("invalid provider body", { status });
    } }, createPublicPresaleReader());
    for (let i = 0; i < 2; i++) {
      const response = await upstream.fetch(`${origin}/v1/pools/fixture`);
      assert.equal(response.status, status);
      if (status !== 200) assert.doesNotMatch(response.headers.get("content-type") ?? "", /application\/json/);
      assert.equal(await response.text(), "invalid provider body");
    }
    assert.equal(reads, 2);
  }
});

test("market cache isolates query pages and origin and never retains mutations", async () => {
  let reads = 0;
  const upstream = cachedMarketUpstream({ origin, fetch: async () => Response.json({ read: ++reads }) }, createPublicPresaleReader());
  const one = `${origin}/v1/pools/fixture/trades?limit=1`;
  await upstream.fetch(one);
  await upstream.fetch(`${one}0`);
  await upstream.fetch(one);
  assert.equal(reads, 2);
  for (let i = 0; i < 2; i++) await upstream.fetch("https://other.invalid/v1/pools/fixture");
  for (let i = 0; i < 2; i++) await upstream.fetch(one, { method: "POST" });
  assert.equal(reads, 6);
});

test("coalesced failures retain independent response bodies and a fresh retry recovers", async () => {
  let reads = 0;
  const upstream = cachedMarketUpstream({ origin, fetch: async () => {
    reads++;
    return reads === 1 ? new Response("synthetic unavailable", { status: 503 }) : Response.json({ recovered: true });
  } }, createPublicPresaleReader());
  const path = `${origin}/v1/pools/fixture/trades`;
  const replies = await Promise.all(Array.from({ length: 20 }, () => upstream.fetch(path)));
  for (const reply of replies) {
    assert.equal(reply.status, 503);
    assert.equal(await reply.text(), "synthetic unavailable");
  }
  assert.equal(reads, 1);
  assert.deepEqual(await (await upstream.fetch(path)).json(), { recovered: true });
  assert.equal(reads, 2);
});

test("separate server bundles share uncached responses without turning them into errors", async () => {
  const otherBundle = await import(new URL("./public-cache.ts?other-bundle", import.meta.url).href) as typeof import("@blast/server/modules/launchpad-market/public-cache.ts");
  for (const [status, text] of [
    [503, "synthetic unavailable"],
    [200, unpackable()],
  ] as const) {
    let reads = 0;
    const publicRead = createPublicPresaleReader();
    const source = { origin, fetch: async () => {
      reads++;
      return reads === 1 ? new Response(text, { status }) : Response.json({ recovered: true });
    } };
    const bundles = [cachedMarketUpstream(source, publicRead), otherBundle.cachedMarketUpstream(source, publicRead)];
    const path = `${origin}/v1/pools/fixture/trades`;
    const replies = await Promise.all(bundles.map((bundle) => bundle.fetch(path)));
    assert.equal(reads, 1);
    for (const reply of replies) {
      assert.equal(reply.status, status);
      assert.equal(await reply.text(), text);
    }
    assert.deepEqual(await (await bundles[1].fetch(path)).json(), { recovered: true });
    assert.equal(reads, 2, "Uncacheable responses must not prevent a fresh retry");
  }
});

test("large successful bodies bypass retention and oversized streams are cancelled", { timeout: 1_000 }, async () => {
  const large = unpackable();
  let reads = 0;
  const upstream = cachedMarketUpstream({ origin, fetch: async () => {
    reads++;
    return new Response(large);
  } }, createPublicPresaleReader());
  for (let i = 0; i < 2; i++) assert.equal(await (await upstream.fetch(`${origin}/v1/pools/fixture`)).text(), large);
  assert.equal(reads, 2);

  for (const status of [200, 503]) {
    let cancelled = false;
    const oversized = cachedMarketUpstream({ origin, fetch: async () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
      cancel() { cancelled = true; },
    }), { status }) }, createPublicPresaleReader());
    await assert.rejects(oversized.fetch(`${origin}/v1/pools/fixture`), /read limit/);
    assert.equal(cancelled, true);
  }
});

test("a hint's read past the shared answer reads blast-infra again, once per checkpoint", async () => {
  let checkpoint = 4;
  let reads = 0;
  const shared = cachedMarketUpstream({ origin, fetch: async () => {
    reads++;
    return Response.json({ provenance: { checkpoint } });
  } }, createPublicPresaleReader(() => 0));
  const routes = createMarketRoutes({ limiter: null, upstream: () => shared });
  const candles = `https://blast.test/api/launchpad/market/pools/blast_curve/0x${"a".repeat(64)}/candles?interval=1m`;
  const read = async (url: string) => {
    const response = await routes.handle(new Request(url), testClient());
    return { checkpoint: ((await response.json()) as { provenance: { checkpoint: number } }).provenance.checkpoint, cache: response.headers.get("cache-control") };
  };
  assert.equal((await read(candles)).checkpoint, 4);
  checkpoint = 6;
  assert.equal((await read(`${candles}&at=4`)).checkpoint, 4, "the shared answer already reaches the hint");
  assert.equal(reads, 1);
  const hinted = await Promise.all([read(`${candles}&at=5`), read(`${candles}&at=5`)]);
  assert.deepEqual(hinted.map((reply) => reply.checkpoint), [6, 6], "an older shared answer is read again");
  assert.match(hinted[0].cache ?? "", /^public/);
  assert.equal(reads, 2, "viewers of one hint share that read");
});

test("an answer short of its hint is shared only until its readers ask again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let checkpoint = 4, reads = 0;
  const upstream = cachedMarketUpstream({ origin, fetch: async () => { reads++; return Response.json({ provenance: { checkpoint } }); } }, createPublicPresaleReader());
  const read = async () => JSON.parse((await upstream.readText!(`${origin}/v1/pools/fixture/candles?interval=1m`, undefined, 5)).text).provenance.checkpoint;
  assert.deepEqual(await Promise.all([read(), read(), read()]), [4, 4, 4]);
  assert.equal(reads, 2, "the ordinary read and the hint's, whoever asks");
  checkpoint = 5;
  t.mock.timers.tick(BEHIND_SHARED_MS - 1);
  assert.equal(await read(), 4);
  t.mock.timers.tick(1);
  assert.equal(await read(), 5);
  t.mock.timers.tick(BEHIND_SHARED_MS);
  await read();
  assert.equal(reads, 3, "one that reaches it is shared its whole time");
});

test("a map that is not from the day asked for is refused and never kept, so the next reader gets that day's", async () => {
  const end = Date.UTC(2026, 10, 11) - 1;
  let reads = 0;
  const shared = cachedMarketUpstream({ origin, fetch: async () => {
    reads++;
    return Response.json({ timestamp_ms: end, coverage: { balance_history: "full", past_from_ms: reads === 1 ? null : 0 }, provenance: { timestamp_ms: end } });
  } }, createPublicPresaleReader(() => 0));
  const routes = createMarketRoutes({ limiter: null, upstream: () => shared });
  const read = () => routes.handle(new Request(`https://blast.test/api/launchpad/market/coins/0x${"a".repeat(64)}::meme::MEME/links?day=2026-11-10`), testClient());
  const statuses = [await read(), await read(), await read()].map((response) => response.status);
  assert.deepEqual([statuses, reads], [[503, 200, 200], 2]);
});

test("a slow read of a coin's holder history is given longer than blast-infra's own six seconds, every other read three", async (t) => {
  const waits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    waits.push(ms);
    return new AbortController().signal;
  });
  const routes = createMarketRoutes({ limiter: null, upstream: () => ({ origin, fetch: async () => Response.json({}) }) });
  const coin = `coins/0x${"a".repeat(64)}::meme::MEME`;
  const one = `pads/coins/0x${"b".repeat(64)}`;
  for (const path of [`${coin}/links`, `${coin}/distributions`, "pads/coins", "pads/coins?sort=volume&limit=100", one, coin, `${coin}/holders?view=snapshot`]) {
    const response = await routes.handle(new Request(`https://blast.test/api/launchpad/market/${path}`), testClient());
    assert.equal(response.status, 200, path);
  }
  assert.deepEqual(waits, [7_000, 7_000, 3_000, 3_000, 3_000, 3_000, 3_000]);
  const { waitMs } = PUBLIC_READ_OPTIONS.market!;
  assert.ok(typeof waitMs === "function");
  assert.deepEqual([`${coin}/links`, `${coin}/links?day=2026-12-01`, `${coin}/distributions`, "pads/coins?sort=new", one, coin].map(path => waitMs(`${origin}/v1/${path}`)), [7_000, 7_000, 7_000, undefined, undefined, undefined], "and one replica waits as long for another's read");
});

test("a busy pool's full candle page is kept packed, so readers at once and just after share one read", async () => {
  const candles = Array.from({ length: 2_000 }, (_, i) => ({ bucket_start_ms: 1_700_000_000_000 + i * 900_000, open: `3.${i}81237`, high: `3.${i}91237`, low: `3.${i}71237`, close: `3.${i}85237`,
    volume_quote: String(BigInt(i) * 918_273_645_123n), volume_usd: `${i * 731}.52`, buys: i % 91, sells: i % 87, trades: i % 178, note: "é".repeat(60) }));
  const page = JSON.stringify({ candles });
  assert.ok(Buffer.byteLength(page) > 512 * 1_024);
  const kept = new Map<string, string>();
  const publicRead = createPublicPresaleReader();
  let reads = 0;
  const upstream = cachedMarketUpstream({ origin, fetch: async () => { reads++; return new Response(page); } }, (key, load, ttl) => publicRead(key, async () => {
    const value = await load();
    kept.set(key, value as string);
    return value;
  }, ttl));
  const path = `${origin}/v1/pools/fixture/candles?interval=15m&limit=2000`;
  const replies = await Promise.all([1, 2, 3].map(() => upstream.readText!(path)));
  for (const reply of [...replies, await upstream.readText!(path)]) assert.deepEqual(reply, { status: 200, text: page });
  assert.equal(reads, 1);
  const [[key, value]] = [...kept];
  assert.notEqual(key, path, "a server that cannot unpack must not find it");
  assert.ok(value.length < 448 * 1_024);
  const otherBundle = await import(new URL("./public-cache.ts?unpacking-bundle", import.meta.url).href) as typeof import("@blast/server/modules/launchpad-market/public-cache.ts");
  const text = unpack(key, value);
  assert.equal(otherBundle.unpack(key, value), text, "one unpacking for the whole server");
  assert.equal(await text, page);
  assert.notEqual(unpack(key, value), text, "and nothing held after it");
});

test("linked holders and distributions share for the public cache's ceiling, which the Redis cache accepts", async () => {
  const ttls: number[] = [];
  const upstream = cachedMarketUpstream({ origin, fetch: async () => Response.json({ holders: [] }) }, async (_key, load, ttl) => {
    ttls.push(ttl);
    return load();
  });
  await upstream.fetch(`${origin}/v1/coins/0x2::sui::SUI/links`);
  await upstream.fetch(`${origin}/v1/coins/0x2::sui::SUI/distributions`);
  await upstream.fetch(`${origin}/v1/coins/0x2::sui::SUI/holders?view=snapshot&limit=25`);
  assert.deepEqual(ttls, [LINKS_SHARED_MS, LINKS_SHARED_MS, 5_000]);
  assert.ok(LINKS_SHARED_MS <= 10_000, "public-read-cache rejects a TTL above ten seconds");
});

// Fails if one viewer's read of a wallet can be answered from another's, or a creator's list can name a launch the site hides.
test("a wallet that is named is read for each viewer, and a creator's hidden launches are left out", async () => {
  const id = (digit: string) => `0x${digit.repeat(64)}`;
  let reads = 0;
  const answer = async (path: string, body: object) => {
    const shared = cachedMarketUpstream({ origin, fetch: async () => (reads++, Response.json(body)) }, createPublicPresaleReader());
    const visible = async (url: URL) => !url.pathname.endsWith(id("c"));
    const routes = createMarketRoutes({ limiter: null, upstream: () => ({ ...shared, visible }) });
    const [first] = await Promise.all([0, 1].map(() => routes.handle(new Request(`https://blast.test/api/launchpad/market/pads/coins${path}`), testClient())));
    return first!.status === 200 ? first!.json() : first!.status;
  };
  const page = { wallets_checkpoint: 1, trades: [], traders: [], wallet: null };
  for (const [path, times] of [[`trades?trader=${id("d")}`, 2], [`traders?wallet=${id("d")}`, 2], [`wallets/${id("d")}`, 2], ["traders", 1]] as const) {
    reads = 0;
    assert.deepEqual(await answer(`/${id("a")}/${path}`, page), page);
    assert.equal(reads, times, path);
  }
  // Launches a, c, e, f and c of one creator, whose c is hidden: it takes no place, and each launch is in one page.
  const coins = ["a", "c", "e", "c", "c", "f", "c"].map((digit) => ({ pad: "blast", creator: id("d"), launch_id: id(digit) }));
  const list = async (query: string) => {
    const fetch = async (input: RequestInfo | URL) => {
      const { searchParams } = new URL(String(input));
      const [limit, offset] = [Number(searchParams.get("limit") ?? 25), Number(searchParams.get("offset") ?? 0)];
      return Response.json({ creator: id("d"), coins: coins.slice(offset, offset + limit), next_offset: offset + limit < coins.length ? offset + limit : null });
    };
    const upstream = { ...cachedMarketUpstream({ origin, fetch }, createPublicPresaleReader()), visible: async (url: URL) => !url.pathname.endsWith(id("c")) };
    const response = await createMarketRoutes({ limiter: null, upstream: () => upstream }).handle(new Request(`https://blast.test/api/launchpad/market/pads/coins?creator=${id("d")}${query}`), testClient());
    const body = await response.json();
    return [body.coins.map(({ launch_id: launch }: { launch_id: string }) => launch[2]).join(""), body.next_offset];
  };
  for (const hint of ["", "&at=101"]) assert.deepEqual(await list(`&limit=2${hint}`), ["ae", 5], "the next page starts with the next shown one");
  assert.deepEqual(await list("&limit=2&offset=3"), ["f", null]);
  assert.deepEqual(await list("&limit=1&offset=1"), ["e", 5]);
  assert.deepEqual(await list("&limit=1&offset=3"), ["f", null], "no page of hidden ones alone");
  assert.deepEqual(await list("&limit=1&offset=6"), ["", null]);
  assert.deepEqual(await list(""), ["aef", null]);
});
