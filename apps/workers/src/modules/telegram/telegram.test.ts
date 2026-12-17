import assert from "node:assert/strict";
import test from "node:test";
import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-deployments-sdk";

import { current, priority, progress, project, type Post, type Row, type State } from "./events.ts";
import { message, choose } from "./message.ts";
import { send } from "./delivery.ts";
import { QSUI, accepts, buyVideo } from "./qsui.ts";
import { settings, telegramSecrets } from "./main.ts";

const launch = "0x" + "1".repeat(64);
const now = 1_800_000_000_000;
function buy(i: number, reserve: number): Row {
  return {
    launch, symbol: "ORBIT", event: "Bought", opening: false, side: "trade_buy",
    amount: "24000000000", quote: "SUI", decimals: 9, quoteType: "0x2::sui::SUI", usd: "12",
    ms: String(now + i * 100), source: `1:${i}:1:0`, reserve: String(reserve), target: "10000",
  };
}

test("60 and 90 once, no rounding to graduation, and a reversal cancels the headline", () => {
  const states = new Map<string, State>();
  const posts = project([5999, 6000, 5700, 6100, 9100, 9999, 10000].map((n, i) => buy(i, n)), states);
  assert.deepEqual(posts.map((p) => p.level), [undefined, 6000, undefined, undefined, 9000, undefined, 10000]);
  assert.match(message([posts[5]], now).text, /99.99%/);
  assert.match(message([posts[6]], now).text, /Migration pending/);
  assert.equal(current(posts[1], { peak: 6000, progress: 5999, graduated: false })?.kind, "trade");
  assert.equal(project([buy(0, 9400)], new Map())[0].level, 9000);
  assert.equal(progress("0","0"), undefined);
  assert.equal(progress(null, "123"), undefined);
  assert.equal(progress("5999999999999999999", "10000000000000000000"), 5999);
});

test("the $10 buy floor applies before rounding, in every quote, and to claims queued by older workers", () => {
  const state = { peak: 6000, progress: 6100, graduated: false };
  const [one] = project([{ ...buy(1, 200), usd: "10.000000" }], new Map());
  assert.equal(one.trade?.buyUsd, 10);
  const manifest = { ...buy(2, 200), quote: "MANIFEST", quoteType: "0x" + "c".repeat(64) + "::manifest::MANIFEST", amount: "99999999999999" };
  assert.equal(project([{ ...manifest, usd: "9.99" }], new Map()).length, 0);
  assert.equal(project([{ ...manifest, usd: "10.01" }], new Map())[0].trade?.unit, "MANIFEST");
  assert.equal(current(one, state)?.kind, "trade");
  for (const usd of [null, undefined, "NaN", "-12", "0", "0.0058229015", "1", "9.9999999999999999999"]) {
    const tiny = { ...buy(1, 200), usd };
    assert.deepEqual(project([tiny, { ...tiny, event: "OpeningRoundDelivered" }], new Map()), []);
    const old: Post = { ...one, trade: { ...one.trade!, usd } };
    assert.equal(current(old, state), undefined);
    const level = current({ ...old, kind: "level", level: 6000 }, state);
    assert.equal(level?.kind, "level");
    assert.equal(level?.trade, undefined);
    assert.equal(current({ ...old, kind: "level", level: 6000 }, { ...state, progress: 5000 }), undefined);
  }
});

test("sales update progress but never generate posts, milestones or recap totals", () => {
  const states = new Map<string, State>();
  const sale: Row = { ...buy(2, 5500), event: "Sold", side: "trade_sell", usd: "8500" };
  const [milestone] = project([buy(1, 6200)], states);
  assert.deepEqual(project([sale], states), []);
  assert.deepEqual(states.get(launch), { peak: 6200, progress: 5500, graduated: false });
  assert.equal(current(milestone, states.get(launch)!)?.kind, "trade");
  assert.equal(project([buy(3, 6300)], states)[0].kind, "trade");
  assert.deepEqual(project([{ ...sale, side: null, reserve: "9500" }], new Map()), []);
  const venue: Row = { ...sale, event: null, reserve: null, venue: "cetus" };
  assert.deepEqual(project([venue], new Map()), []);
  const posts = project([buy(1, 500), sale, venue, buy(4, 5700)], new Map());
  const recap = message(posts, now);
  assert.match(recap.text, /2 trades on Blast.*2 buys · 48 SUI/s);
  assert.doesNotMatch(recap.text, /sell|sold|🔴|🐋/i);
});

test("fold the first purchase, do not call the pot a buy, label fills and filter dust", () => {
  const first = buy(1, 200);
  const posts = project([
    { ...first, event: "LaunchCreated", side: null, opening: true, source: "1:1:0:0" },
    first, { ...buy(2, 6200), side: null },
    { ...buy(3, 0), event: "OpeningRoundDelivered", reserve: null },
    { ...buy(4, 8000), usd: "0.99" },
    { ...buy(5, 9300), usd: "0.99" },
  ], new Map());
  assert.deepEqual(posts.map((p) => p.kind), ["opening", "level", "trade", "level"]);
  assert.match(message([posts[0]], now).text, /Opening round\n\n🟢 First buy\n\n💵 Spent  <b>24 SUI/);
  assert.equal(posts[1].trade, undefined);
  assert.match(message([posts[2]], now).text, /Opening fill/);
  assert.equal(posts[3].trade, undefined);
  const dustFirst = project([
    { ...first, event: "LaunchCreated", side: null, source: "1:1:0:0" },
    { ...first, usd: "0.99" }, { ...first, source: "1:1:2:0" },
  ], new Map());
  assert.equal(dustFirst[0].trade, undefined);
  assert.equal(dustFirst[1].kind, "trade");
});

test("100 trades in ten seconds make one silent recap, never merging currencies or identical tickers", () => {
  const rows = Array.from({ length: 100 }, (_, i) => buy(i, 2300));
  const posts = project(rows, new Map());
  assert.deepEqual(choose(posts, now + 10_000, []), []);
  const batch = choose(posts, now + 30_000, []);
  assert.equal(batch.length, 100);
  const recap = message(batch, now + 30_000);
  assert.match(recap.text, /100 buys · 2,400 SUI/);
  assert.ok(recap.disable_notification);
  rows[0].quoteType = "another";
  rows[1].launch = "0x" + "2".repeat(64);
  const mixed = message(project(rows, new Map()), now + 180_000);
  assert.match(mixed.text, /Earlier/);
  assert.doesNotMatch(mixed.text, /99 buys ·/);
  const buttons = mixed.reply_markup.inline_keyboard;
  assert.equal(buttons.length, 2);
  assert.notEqual(buttons[0][0].text, buttons[1][0].text);
  assert.match(mixed.text, /0x2222…2222/);
  assert.deepEqual(choose(posts.slice(0, 1), now + 9000, [now, now + 2000, now + 4000]), []);
});

test("delayed single buys keep their full caption, timestamp and button", () => {
  const posts = project([buy(0, 1000)], new Map());
  const late = message(posts, now + 240_000);
  assert.match(late.text, /Earlier .* UTC.*Buy!.*Spent .*24 SUI.*\$12.00/s);
  assert.ok(late.disable_notification);
  assert.equal(late.reply_markup.inline_keyboard[0][0].url, `https://blast.fun/coin/${launch}`);
});

test("no token-controlled links, tags, mentions, untrusted units or invented progress", () => {
  const row: Row = { ...buy(0, 0), symbol: "t.me/phish", quote: "@foo", reserve: null };
  const rendered = message(project([row], new Map()), now);
  assert.doesNotMatch(rendered.text, /foo|phish|%|24/);
  assert.equal(rendered.reply_markup.inline_keyboard[0][0].url, `https://blast.fun/coin/${launch}`);
  assert.deepEqual(project([{ ...row, launch: "/evil" }], new Map()), []);
});

const destination = { token: `123456:${"x".repeat(35)}`, chat: "-10012345", thread: 9 };
test("disabled by default, dry run cannot send, live requires a mainnet binding and a group", () => {
  const env = {
    TELEGRAM_DATABASE_URL: "postgresql://tester@127.0.0.1/test", BLAST_DEPLOYMENT_TARGET: "local", BLAST_NETWORK: "mainnet",
    BLAST_DEPLOYMENT_FINGERPRINT: deploymentFingerprint(BLAST_DEPLOYMENTS.mainnet!),
    TELEGRAM_BOT_TOKEN: destination.token, TELEGRAM_CHAT_ID: destination.chat,
  };
  assert.equal(settings(env), undefined);
  assert.equal(settings({ ...env, TELEGRAM_MODE: "dry-run" })?.routes[0].destination, undefined);
  const live = { ...env, TELEGRAM_MODE: "live" };
  assert.equal(settings(live)?.routes[0].destination?.chat, destination.chat);
  const host = "dpg-test-a.virginia-postgres.render.com";
  const render = { ...live, BLAST_RENDER_POSTGRES_HOST: host, BLAST_RENDER_APP_DATABASE: "app",
    TELEGRAM_DATABASE_URL: `postgresql://worker@${host}:5432/app?sslmode=verify-full` };
  assert.equal(settings(render)?.url, render.TELEGRAM_DATABASE_URL);
  for (const change of [{ BLAST_RENDER_POSTGRES_HOST: undefined }, { BLAST_RENDER_APP_DATABASE: "other" },
    { BLAST_RENDER_POSTGRES_HOST: "dpg-other-a.virginia-postgres.render.com" },
    { TELEGRAM_DATABASE_URL: render.TELEGRAM_DATABASE_URL.replace("5432", "5433") },
    { TELEGRAM_DATABASE_URL: render.TELEGRAM_DATABASE_URL.replace("verify-full", "require") },
    { TELEGRAM_DATABASE_URL: render.TELEGRAM_DATABASE_URL + "&sslmode=verify-full" }]) {
    assert.throws(() => settings({ ...render, ...change }), /invalid_database/);
  }
  const both = { ...live, TELEGRAM_THREAD_ID: "9", TELEGRAM_GENERAL_CHAT_ID: "-1009876" };
  const routes = settings(both)!.routes;
  assert.deepEqual(routes.map((r) => r.config.feed), ["live", "general"]);
  assert.deepEqual(routes[0].destination, destination);
  assert.deepEqual(routes[1].destination, { chat: "-1009876", token: destination.token });
  assert.equal(routes[0].config.binding, settings({ ...live, TELEGRAM_THREAD_ID: "9" })!.routes[0].config.binding);
  assert.notEqual(routes[0].config.binding, routes[1].config.binding);
  assert.deepEqual(settings({ ...both, TELEGRAM_MODE: "dry-run" })?.routes.map(r => r.destination), [undefined]);
  const third = { ...both, TELEGRAM_COMMUNITY_CHAT_ID: "-1009988" };
  const three = settings(third)!.routes;
  assert.deepEqual(three.slice(0, 2), routes);
  const moved = settings({ ...third, TELEGRAM_GENERAL_THREAD_ID: "42" })!.routes;
  const only = { ...third, TELEGRAM_GENERAL_THREAD_ID: "42", TELEGRAM_PUBLIC_TOPIC_ONLY: "true" };
  assert.deepEqual(settings(only)!.routes, [moved[1]]);
  assert.throws(() => settings({ ...only, TELEGRAM_GENERAL_THREAD_ID: undefined }), /invalid_public_topic/);
  assert.throws(() => settings({ ...only, TELEGRAM_PUBLIC_TOPIC_ONLY: "typo" }), /invalid_public_topic/);
  assert.deepEqual(settings({ ...only, TELEGRAM_MODE: "dry-run" })!.routes.map(r => r.destination), [undefined]);
  assert.deepEqual(moved[0], three[0]);
  assert.deepEqual(moved[2], three[2]);
  assert.deepEqual(moved[1].destination, { chat: "-1009876", token: destination.token, thread: 42 });
  assert.notEqual(moved[1].config.binding, routes[1].config.binding);
  assert.throws(() => settings({ ...live, TELEGRAM_GENERAL_THREAD_ID: "42" }));
  for (const topic of ["", "0", "-1", "2.5", "1e2", "9007199254740992"]) {
    assert.throws(() => settings({ ...both, TELEGRAM_GENERAL_THREAD_ID: topic }));
  }
  assert.equal(three[2].config.feed, "community");
  assert.deepEqual(three[2].destination, { chat: "-1009988", token: destination.token });
  assert.throws(() => settings({ ...both, TELEGRAM_COMMUNITY_CHAT_ID: both.TELEGRAM_GENERAL_CHAT_ID }));
  assert.throws(() => settings({ ...both, TELEGRAM_COMMUNITY_CHAT_ID: destination.chat }));
  assert.equal(settings({ ...third, TELEGRAM_MODE: "dry-run" })!.routes.length, 1);
  for (const chat of [destination.chat, "", "123", "@group", "-123", "-100999999999999999999"]) {
    assert.throws(() => settings({ ...both, TELEGRAM_GENERAL_CHAT_ID: chat }));
  }
  assert.throws(() => settings({ ...live, TELEGRAM_CHAT_ID: "123" }));
  assert.throws(() => settings({ ...live, BLAST_NETWORK: "testnet" }));
  assert.throws(() => settings({ ...live, TELEGRAM_BOT_TOKEN: undefined }));
});

test("Bot API acknowledgment, retry, pause and ambiguous outcomes", async () => {
  const body = message(project([buy(0, 2)], new Map()), now);
  const attempt = (json: unknown, status: number) => send(destination, body, async (url, init) => {
    assert.equal(new URL(String(url)).host, "api.telegram.org");
    assert.equal(init?.redirect, "error");
    assert.deepEqual(JSON.parse(String(init?.body)), { ...body, chat_id: destination.chat, message_thread_id: 9 });
    return Response.json(json, { status });
  });
  assert.deepEqual(await attempt({ ok: true, result: { chat: { id: -10012345 }, message_id: 42 } }, 200), { status: "sent", id: 42 });
  assert.deepEqual(await attempt({ ok: false, parameters: { retry_after: 45 } }, 429), { status: "retry", wait: 45000 });
  assert.equal((await attempt({ ok: false }, 403)).status, "paused");
  assert.equal((await attempt({ ok: false }, 502)).status, "retry");
  assert.equal((await attempt({ ok: false }, 400)).status, "rejected");
  assert.equal((await attempt({ ok: true }, 200)).status, "uncertain");
  assert.deepEqual(await send(destination, body, async () => { throw new Error(destination.token); }), { status: "uncertain" });
});

test("a synthetic day of quiet periods and bursts accounts for every trade once", () => {
  const backlog: ReturnType<typeof project> = [];
  const states = new Map<string, State>();
  const sent = new Set<string>();
  const sends: number[] = [];
  let generated = 0;
  let next = now;
  const end = now + 86400_000;
  for (let ms = now; ms < end + 3600_000 && (ms < end || backlog.length > 0); ms += 2000) {
    if (ms < end && (ms - now) % 60000 === 0) {
      const count = (ms - now) % 3600_000 === 0 ? 100 : 1;
      const batch = Array.from({ length: count }, () => ({
        ...buy(++generated, 4200), ms: String(ms),
      }));
      backlog.push(...project(batch, states));
    }
    if (ms < next || !backlog.length) continue;
    const posts = choose(backlog, ms, sends.slice(-3));
    if (!posts.length) continue;
    assert.ok(message(posts, ms).text.length < 4096);
    for (const post of posts) {
      assert.ok(!sent.has(post.source));
      sent.add(post.source);
    }
    backlog.splice(0, posts.length);
    sends.push(ms);
    next = ms + 5000;
  }
  assert.deepEqual(backlog.map((post) => post.source), [], "undelivered trades after one hour");
  assert.equal(generated, 3816);
  assert.equal(sent.size, generated);
  assert.equal(sends.length, 1440);
});

test("coin cards use only normalized logos from the configured launch store", async () => {
  const { artwork } = await import("./artwork.ts");
  const { default: sharp } = await import("sharp");
  const host = "sample.public.blob.vercel-storage.com";
  const logo = `https://${host}/create-logos/${"e".repeat(64)}.webp`;
  const row = { ...buy(1, 9170), logo };
  const [post] = project([row], new Map(), host);
  assert.equal(project([row], new Map())[0].logo, undefined);
  const bytes = await sharp({ create: { width: 512, height: 512, channels: 3, background: "blue" } }).webp().toBuffer();
  const calls: string[] = [];
  const request: typeof fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.redirect, "error");
    return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/webp" } });
  };
  for (const invalid of [logo + "?x", logo.replace(host, "127.0.0.1"), logo.replace(host, "x." + host),
    logo.replace("create-logos", "other"), logo.replace(host, "other.public.blob.vercel-storage.com")]) {
    assert.equal(await artwork({ ...post, logo: invalid }, host, request), undefined);
  }
  assert.equal(await artwork({ ...post, kind: "trade" }, host, request), undefined);
  const banner = await artwork(post, host, request);
  assert.deepEqual(calls, [logo]);
  assert.ok(banner);
  const { width, height, format } = await sharp(banner).metadata();
  assert.deepEqual([width, height, format], [1120, 480, "png"]);
  assert.equal(await artwork(post, host, async () => new Response("<svg/>")), undefined);
});

test("photo preserves the topic, caption and buttons and only falls back on explicit refusal", async () => {
  const post = message(project([buy(1, 9170)], new Map()), now);
  assert.match(post.text, /🔥 <b><a [^>]+>\$ORBIT<\/a> crossed 90%<\/b>\n\n.*91.7%/);
  assert.ok(post.text.length < 1024);
  const calls: string[] = [];
  const photo = Buffer.from([1, 2]);
  const result = await send(destination, post, async (url, init) => {
    calls.push(new URL(String(url)).pathname.split("/").at(-1)!);
    if (init?.body instanceof FormData) {
      const body = init.body;
      assert.equal(body.get("caption"), post.text);
      assert.equal(body.get("message_thread_id"), "9");
      assert.equal(body.get("chat_id"), destination.chat);
      assert.equal(body.get("parse_mode"), "HTML");
      assert.equal(body.get("disable_notification"), "true");
      assert.deepEqual(JSON.parse(String(body.get("reply_markup"))), post.reply_markup);
      assert.equal((body.get("photo") as Blob).size, photo.length);
      return Response.json({ ok: false, description: "PHOTO_INVALID_DIMENSIONS" }, { status: 400 });
    }
    assert.equal(JSON.parse(String(init?.body)).text, post.text);
    return Response.json({ ok: true, result: { chat: { id: -10012345 }, message_id: 7 } });
  }, photo);
  assert.deepEqual(result, { status: "sent", id: 7 });
  assert.deepEqual(calls, ["sendPhoto", "sendMessage"]);
  let count = 0;
  assert.equal((await send(destination, post, async () => {
    count++;
    throw new Error("timeout");
  }, photo)).status, "uncertain");
  assert.equal(count, 1);
});

test("buy bursts scale with one confirmed USD value and fit a phone", () => {
  const cases = [[99, 1], [100, 4], [499, 4], [500, 8], [999, 8], [1000, 16], [4999, 16], [5000, 24], [99999999, 24]];
  for (const [usd, count] of cases) {
    const row = { ...buy(1, 200), usd: String(usd) };
    const body = message(project([row], new Map()), now);
    assert.equal(body.text.match(/🟢|🔥|🚀|🐋/gu)?.length, count);
    assert.ok(body.text.split("\n").every((line) => (line.match(/🟢|🔥|🚀|🐋/gu)?.length ?? 0) <= 8));
    assert.match(body.text, /Spent  <b>24 SUI/);
    assert.ok(body.disable_notification);
  }
  const large = { ...buy(1, 200), usd: "5000" };
  const fill = project([{ ...large, event: "OpeningRoundDelivered" }], new Map());
  assert.doesNotMatch(message(fill, now).text, /🐋|🚀|🔥|🟢🟢/);
  const opening = project([{ ...large, event: "LaunchCreated", side: null, source: "1:1:0:0" }, large], new Map());
  assert.match(message(opening, now).text, /🐋.*First buy/s);
  assert.ok(message(opening, now).text.length < 1024);
});

test("recaps celebrate one large buy, never many small purchases added together", () => {
  const small = Array.from({ length: 100 }, (_, i) => ({ ...buy(i, 1000), usd: "75" }));
  assert.doesNotMatch(message(project(small, new Map()), now).text, /🐋|🚀|🔥|🟢🟢/);
  const large = { ...buy(101, 1000), amount: "4500000000000", usd: "5000" };
  const recap = message(project([...small, large], new Map()), now);
  assert.match(recap.text, /101 buys · 6,900 SUI/);
  assert.match(recap.text, /🐋.*Large buy · <b>4,500 SUI/s);
  assert.equal(recap.text.match(/🐋/gu)?.length, 2);
  assert.ok(recap.text.length < 4096);
});

test("real event links, amounts and exact whale boundary survive projection, untrusted fields stay out", async () => {
  const { scene } = await import("./animation.ts");
  const row = { ...buy(1, 200), actor: launch, digest: "A".repeat(43), coinType: launch + "::orbit::ORBIT",
    coinAtoms: "1650000000000", coinDecimals: 6, venue: "cetus", usd: "4999.999999999999999", cap: "48500" };
  const [post] = project([row], new Map());
  assert.equal(scene(post), "buy");
  const text = message([post], now).text;
  assert.match(text, /1,650,000 ORBIT.*Market cap  <b>\$48.5K.*Cetus · ORBIT\/SUI/s);
  assert.match(text, /suivision.xyz\/account\/0x1{64}.*suivision.xyz\/txblock\/A{43}/s);
  assert.ok(text.includes(`<code>${row.coinType}</code>`));
  assert.ok(text.replace(/<[^>]*>/g, "").length <= 1024);
  const bad = { ...row, actor: "https://evil", digest: "<b>evil", coinType: "</code>evil",
    venue: "evil", cap: null, usd: "12", coinDecimals: null };
  assert.doesNotMatch(message(project([bad], new Map()), now).text, /evil|Market cap|Avg price|Got|suivision/);
});

test("ten active scenes, stable rare variants, no fill misidentified as a whale", async () => {
  const { readFile } = await import("node:fs/promises");
  const { scene } = await import("./animation.ts");
  const scenes = new Set<string>();
  const record = (post: Post) => {
    const name = scene(post);
    assert.ok(name);
    assert.equal(scene(structuredClone(post)), name);
    scenes.add(name);
  };
  const [buyPost] = project([buy(0, 0)], new Map());
  record(buyPost);
  record({ ...buyPost, kind: "launch" });
  record(project([burnSale()], new Map())[0]);
  for (const level of [6000, 9000, 10000]) record(project([buy(0, level)], new Map())[0]);
  assert.equal(scene(project([{ ...buy(0, 0), event: "OpeningRoundDelivered" }], new Map())[0]), undefined);
  for (let n = 0; n < 300; n++) {
    const [post] = project([{ ...buy(n, 100), usd: "5000.01" }], new Map());
    record(post);
    record({ ...post, kind: "graduated", trade: undefined });
  }
  assert.deepEqual([...scenes].sort(), ["boost", "burn", "buy", "dance", "gold", "graduated", "launch", "stretch", "target", "whale"]);
  for (const name of [...scenes, "burn-qsui"]) {
    const file = await readFile(new URL(`../../../../../packages/server/assets/telegram/${name}.mp4`, import.meta.url));
    assert.equal(file.toString("ascii", 4, 8), "ftyp");
    assert.ok(file.length < 2 * 1024 * 1024);
  }
});

test("event panels change with the symbol and curve, and never render invalid ticker markup", async () => {
  const { overlay } = await import("./overlay.ts");
  const [post] = project([buy(0, 9180)], new Map());
  const png = overlay(post, "stretch");
  assert.notDeepEqual(png, overlay({ ...post, progress: 9999 }, "stretch"));
  const grad = { ...post, kind: "graduated" as const, trade: undefined };
  assert.notDeepEqual(overlay(grad, "dance"), overlay({ ...grad, symbol: "$BLAST" }, "dance"));
  assert.deepEqual(overlay({ ...grad, symbol: "<script/>" }, "dance"), overlay({ ...grad, symbol: "bad" }, "dance"));
  assert.throws(() => overlay({ ...grad, symbol: "<script/>", launch: "bad" }, "dance"));
});

test("animation is a single silent upload with caption and buttons and no duplicate on timeout", async () => {
  const body = message(project([buy(1, 100)], new Map()), now);
  const media = { animation: Buffer.from([1, 2, 3]) };
  const calls: string[] = [];
  const result = await send(destination, body, async (url, init) => {
    calls.push(String(url).split("/").at(-1)!);
    if (init?.body instanceof FormData) {
      const file = init.body.get("animation") as Blob;
      assert.equal(file.type, "video/mp4");
      assert.equal(file.size, 3);
      assert.equal(init.body.get("caption"), body.text);
      assert.equal(init.body.get("disable_notification"), "true");
      assert.deepEqual(JSON.parse(String(init.body.get("reply_markup"))), body.reply_markup);
      return Response.json({ ok: false, description: "ANIMATION_INVALID" }, { status: 400 });
    }
    return Response.json({ ok: true, result: { chat: { id: -10012345 }, message_id: 14 } });
  }, media);
  assert.equal(result.status, "sent");
  assert.deepEqual(calls, ["sendAnimation", "sendMessage"]);
  const general = { token: destination.token, chat: "-1009876" };
  for (const attachment of [media, undefined]) {
    const sent = await send(general, body, async (_url, init) => {
      const payload = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(String(init?.body));
      assert.equal(payload.chat_id, general.chat);
      assert.equal("message_thread_id" in payload, false);
      return Response.json({ ok: true, result: { chat: { id: -1009876 }, message_id: 15 } });
    }, attachment);
    assert.equal(sent.status, "sent");
  }
  let count = 0;
  assert.equal((await send(destination, body, async () => {
    count++;
    throw new Error("timeout");
  }, media)).status, "uncertain");
  assert.equal(count, 1);
});

test("QSUI has a separate identity, topic, binding and non-sending preview", () => {
  const env = {
    TELEGRAM_DATABASE_URL: "postgresql://tester@127.0.0.1/test", BLAST_DEPLOYMENT_TARGET: "local", BLAST_NETWORK: "mainnet",
    BLAST_DEPLOYMENT_FINGERPRINT: deploymentFingerprint(BLAST_DEPLOYMENTS.mainnet!),
    TELEGRAM_MODE: "qsui-live", TELEGRAM_QSUI_BOT_TOKEN: destination.token, TELEGRAM_QSUI_CHAT_ID: destination.chat,
    TELEGRAM_QSUI_THREAD_ID: "9", TELEGRAM_CHAT_ID: "-100999", TELEGRAM_THREAD_ID: "123",
    TELEGRAM_GENERAL_CHAT_ID: "-100888", TELEGRAM_COMMUNITY_CHAT_ID: "-100777", TELEGRAM_PUBLIC_TOPIC_ONLY: "true",
  };
  const routes = settings(env)!.routes;
  assert.deepEqual(routes.map(r => r.destination), [destination]);
  assert.equal(routes[0].config.feed, "qsui-live");
  assert.ok(telegramSecrets(env).includes(destination.token));
  assert.ok(telegramSecrets(env).includes(destination.chat));
  const preview = settings({ ...env, TELEGRAM_MODE: "qsui-dry-run" })!.routes;
  assert.deepEqual(preview.map(r => r.destination), [undefined]);
  assert.equal(preview[0].config.feed, "qsui-dry-run");
  for (const change of [{ TELEGRAM_QSUI_THREAD_ID: undefined }, { TELEGRAM_QSUI_CHAT_ID: "-1006543" },
    { TELEGRAM_QSUI_BOT_TOKEN: "9:" + "y".repeat(35) }]) {
    const moved = settings({ ...env, ...change })!.routes[0];
    assert.notEqual(moved.config.binding, routes[0].config.binding);
    assert.notEqual(moved.destination?.thread, 123);
  }
  for (const change of [{ TELEGRAM_QSUI_CHAT_ID: undefined }, { TELEGRAM_QSUI_CHAT_ID: "123" },
    { TELEGRAM_QSUI_THREAD_ID: "1e2" }, { TELEGRAM_QSUI_BOT_TOKEN: undefined }, { TELEGRAM_MODE: "qsui" }]) {
    assert.throws(() => settings({ ...env, TELEGRAM_BOT_TOKEN: destination.token, ...change }));
  }
});

test("QSUI checks both IDs on buys and locks and brands only the project feed", async () => {
  const [post] = project([{ ...buy(1, 200), ...QSUI, symbol: "QSUI" }], new Map());
  assert.equal(accepts("qsui-live", post), true);
  const lifecycle = project([
    { ...buy(1, 6200), ...QSUI, symbol: "QSUI" },
    { ...buy(2, 10000), ...QSUI, symbol: "QSUI", event: "Migrated", side: null },
  ], new Map());
  assert.deepEqual(lifecycle.filter(p => accepts("qsui-live", p)).map(p => p.kind), ["level", "graduated"]);
  assert.ok(lifecycle.every(p => !accepts("qsui-live", { ...p, launch })));
  assert.equal(accepts("qsui-live", { ...post, kind: "vesting", trade: undefined }), true);
  for (const change of [{ launch }, { coinType: undefined }, { coinType: "ORBIT" }, { presale: true },
    { kind: "launch" as const }, { trade: { ...post.trade!, side: "fill" as const } }]) {
    assert.equal(accepts("qsui-dry-run", { ...post, ...change }), false);
  }
  for (const posts of [[post], [post, { ...post, source: "2:1:0:0" }]]) {
    assert.deepEqual(message(posts, now, "", true).reply_markup.inline_keyboard,
      [[{ text: "Buy $QSUI on Blast ↗", url: "https://blast.fun/coin/" + QSUI.launch }]]);
    assert.equal(message(posts, now).reply_markup.inline_keyboard[0][0].text, "Open $QSUI ↗");
  }
  for (const posts of [[post], [post, post], ...lifecycle.map(event => [event])]) {
    const promo = '<a href="https://blast.fun/">Visit Blast ↗</a>';
    const text = message(posts, now, "", true).text;
    assert.ok(text.endsWith(promo));
    assert.equal(text.split(promo).length, 2);
    assert.doesNotMatch(message(posts, now).text, /Visit Blast/);
  }
  const { overlay } = await import("./overlay.ts");
  for (const scene of ["buy", "whale", "gold"] as const) {
    assert.notDeepEqual(overlay(post, scene, undefined, true), overlay(post, scene));
  }
});

test("QSUI reuses its Telegram video for buys only, with the Blast caption and no duplicate on timeout", async () => {
  const [post] = project([{ ...buy(1, 200), ...QSUI, symbol: "QSUI" }], new Map());
  const video = "BAAC" + "x".repeat(36);
  const media = buyVideo(post, "qsui-live", video);
  assert.deepEqual(media, { video });
  assert.equal(buyVideo(post, "live", video), undefined);
  assert.equal(buyVideo(post, "qsui-dry-run", video), undefined);
  assert.equal(buyVideo({ ...post, launch }, "qsui-live", video), undefined);
  for (const kind of ["level", "graduated", "vesting"] as const) {
    assert.equal(buyVideo({ ...post, kind }, "qsui-live", video), undefined);
  }
  assert.equal(buyVideo(post, "qsui-live", "https://example.com/remote.mp4"), undefined);
  const body = message([post], now, "", true);
  assert.match(body.text, /USD estimates/);
  assert.doesNotMatch(message([post], now).text, /USD estimates/);
  const calls: string[] = [];
  const result = await send(destination, body, async (url, init) => {
    calls.push(String(url).split("/").at(-1)!);
    if (init?.body instanceof FormData) {
      assert.equal(init.body.get("video"), video);
      assert.equal(init.body.get("caption"), body.text);
      assert.deepEqual(JSON.parse(String(init.body.get("reply_markup"))), body.reply_markup);
      return Response.json({ ok: false, description: "Bad Request: wrong file identifier/HTTP URL specified" }, { status: 400 });
    }
    return Response.json({ ok: true, result: { chat: { id: -10012345 }, message_id: 16 } });
  }, media);
  assert.equal(result.status, "sent");
  assert.deepEqual(calls, ["sendVideo", "sendMessage"]);
  let count = 0;
  assert.equal((await send(destination, body, async () => {
    count++;
    throw new Error("timeout");
  }, media)).status, "uncertain");
  assert.equal(count, 1);
});

test("spinning QSUI coins reflect one purchase, stay bounded and leave other feeds unchanged", () => {
  const purchase = (usd: string) => project([{ ...buy(1, 200), ...QSUI, symbol: "QSUI", usd }], new Map())[0];
  const count = (text: string) => text.split('<tg-emoji emoji-id="5839189247877194853">🔵</tg-emoji>').length - 1;
  for (const [usd, expected] of [["10.79", 10], ["11", 11], ["39.85", 39], ["99", 40],
    ["100", 50], ["4999", 50], ["5000", 60], ["9999999", 60]] as const) {
    const post = purchase(usd);
    const { text } = message([post], now, "", true);
    assert.equal(count(text), expected);
    assert.ok(text.split("\n").every(row => count(row) <= 10));
    assert.ok(text.replace(/<[^>]*>/g, "").length <= 1024);
    assert.equal(count(message([post], now).text), 0);
  }
  const recap = message([purchase("17"), purchase("20")], now, "", true).text;
  assert.equal(count(recap), 20);
  assert.match(recap, /Largest buy/);
  const small = purchase("10.01");
  const bigger = purchase("10.99");
  small.trade!.amount = "1010000000";
  bigger.trade!.amount = "1990000000";
  for (const posts of [[small, bigger], [bigger, small]]) {
    assert.match(message(posts, now, "", true).text, /Largest buy · <b>1.99 SUI/);
  }
  const level = { ...purchase("10"), kind: "level" as const, level: 6000 };
  assert.equal(count(message([level], now, "", true).text), 10);
  assert.equal(count(message([{ ...level, trade: undefined }], now, "", true).text), 0);
});

// A sale that burned coins: 1.5M QSUI set aside by the contract with this sale.
function burnSale(over: Partial<Row> = {}): Row {
  return { ...buy(3, 5500), event: "Sold", side: "trade_sell", usd: "250", burn: "1500000000000000", coinDecimals: 9,
    cap: "48000", symbol: "QSUI", ...over };
}

test("only sales that burned coins post, framed as a burn and never as a sale", () => {
  const states = new Map<string, State>();
  const [post] = project([burnSale()], states);
  assert.equal(post.kind, "burn");
  assert.deepEqual(post.burn, { atoms: "1500000000000000", decimals: 9 });
  assert.equal(priority(post), 1);
  assert.deepEqual(choose([post, { ...post, source: "9:9:9:9" }], now, []), [post]);
  const { text, disable_notification } = message([post], now);
  assert.match(text, /Burned!/);
  assert.match(text, /1\.5M/);
  assert.doesNotMatch(text, /\$\d/);
  assert.doesNotMatch(text, /sell|sold|sale|🔴/i);
  assert.equal(disable_notification, true);
  // Coins without a burn, dust sales and malformed burns stay silent, as before.
  for (const change of [{ burn: "0" }, { burn: null }, { burn: undefined }, { burn: "-5" }, { burn: "1.5" },
    { usd: "0.5" }, { usd: null }, { coinDecimals: null }, { coinDecimals: 99 }, { event: null }]) {
    assert.deepEqual(project([burnSale(change)], new Map()), []);
  }
  // A burn still updates progress like any sale and never announces a milestone.
  assert.deepEqual(states.get(launch), { peak: 5500, progress: 5500, graduated: false });
});

test("burns reach both bots, expire with nothing to show and render as a looping card", async () => {
  const [post] = project([burnSale({ ...QSUI, symbol: "QSUI" })], new Map());
  assert.equal(accepts("qsui-live", post), true);
  assert.equal(accepts("qsui-live", { ...post, launch }), false);
  assert.equal(accepts("qsui-live", { ...post, presale: true }), false);
  assert.equal(accepts("live", { ...post, launch }), true);
  const qsui = message([post], now, "", true);
  assert.match(qsui.text, /\$QSUI<\/a> · Burned!/);
  assert.match(qsui.text, /Visit Blast/);
  assert.doesNotMatch(qsui.text, /sell|sold|sale/i);
  assert.equal(current(post, { peak: 0, progress: 5500, graduated: true })?.kind, "burn");
  const { scene } = await import("./animation.ts");
  const { overlay } = await import("./overlay.ts");
  assert.equal(scene(post), "burn");
  const bigger = { ...post, burn: { atoms: "2500000000000000", decimals: 9 } };
  assert.deepEqual([...overlay(post, "burn").subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.notDeepEqual(overlay(post, "burn"), overlay(bigger, "burn"));
  assert.notDeepEqual(overlay(post, "burn", undefined, true), overlay(post, "burn"));
});

test("a burn message shows the launch's running total once it exceeds this burn", async () => {
  const [post] = project([burnSale()], new Map());
  const later = { ...post, burn: { ...post.burn!, total: "7200000000000000" } };
  assert.match(message([later], now).text, /7\.2M[^\n]* burned in total/);
  // The first burn of a coin, a missing total and a bogus total add nothing.
  for (const total of [undefined, "1500000000000000", "100", "-1", "1.5"]) {
    assert.doesNotMatch(message([{ ...post, burn: { ...post.burn!, total } }], now).text, /in total/);
  }
  // The card keeps showing only this burn.
  const { overlay } = await import("./overlay.ts");
  assert.deepEqual(overlay(later, "burn"), overlay(post, "burn"));
});
