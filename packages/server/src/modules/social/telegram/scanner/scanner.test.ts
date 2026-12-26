import assert from "node:assert/strict";
import test from "node:test";
import { telegramTransport } from "../bot-transport.ts";
import { scannerConfig } from "./index.ts";
import { scannerHandler } from "./handler.ts";
import { scannerCard } from "./card.ts";
import { referenceIn } from "./references.ts";
import { vestingCard } from "./vesting.ts";
import type { ScannerMarket } from "./market.ts";

const address = "0x" + "e".repeat(64);
const type = address + "::coin::NOVA";
const link = "https://blast.fun/coin/" + encodeURIComponent(type);
const tag = "@BlastFunScannerBot";
const now = Date.parse("2026-12-15T12:00Z");
const stats = {
  change_bps: 123,
  buys: 14,
  sells: 7,
  buyers: 10,
  sellers: 4,
  bought_usd: "10",
  sold_usd: "15",
  unpriced_buys: 0,
  unpriced_sells: 0,
};
const coin = {
  type,
  symbol: "NOVA",
  name: "<b>Nova @fake</b>",
  launched: String(now - 1),
  curve: null,
  holders: "130",
  market: {
    clock_ms: now,
    price_usd: "0.000024",
    market_cap_usd: "150000",
    liquidity_usd: "23000",
    decimals: 9,
    windows: { "5m": stats, "1h": stats, "24h": stats },
  },
} as unknown as ScannerMarket;
const page = {
  schedules: [
    {
      schedule_id: address,
      coin_type: type,
      status: "active",
      total: "50000000000000000",
      released: "0",
      terms: {
        kind: "linear",
        start_ms: "1795455000074",
        periods: "180",
        period_ms: "86400000",
        cliff_ms: "2592000000",
      },
    },
  ],
  next: null,
} as unknown as Parameters<typeof vestingCard>[1];
function setup() {
  let time = now;
  const reads: string[] = [],
    vesting: string[] = [],
    sent: string[] = [];
  const handle = scannerHandler(
    new Set([-100]),
    tag.slice(1),
    async (key) => {
      reads.push(key);
      return key === type ? coin : null;
    },
    async (key) => {
      vesting.push(key.type);
      return page;
    },
    async (chat, id, card) => {
      assert.equal(chat, -100);
      assert.equal(id, 12);
      sent.push(card.text);
    },
    () => time,
  );
  return {
    reads,
    sent,
    vesting,
    post: async (text: string, extra: object = {}) => {
      await handle({
        message: {
          chat: { id: -100, type: "supergroup", is_forum: true },
          from: { id: 9, is_bot: false },
          message_id: 12,
          date: time / 1000,
          text,
          ...extra,
        },
      });
      time += 4000;
    },
  };
}

test("only explicit scanner requests in allowlisted General reach the database", async () => {
  const { post, reads, sent } = setup();
  for (const input of [
    link,
    type,
    "/vesting " + link,
    "vesting " + link,
    "@OtherBot " + link,
    tag + "x " + link,
    "look " + tag + " " + link,
  ])
    await post(input);
  for (const extra of [
    { is_topic_message: true, message_thread_id: 44 },
    { chat: { type: "private", id: 9 } },
    { chat: { type: "supergroup", id: -99, is_forum: true } },
    { chat: { type: "supergroup", id: -100 } },
    { date: 1 },
    { via_bot: {} },
    { sender_chat: {} },
    { from: { id: 2, is_bot: true } },
  ])
    await post(tag + " " + link, extra);
  assert.deepEqual(reads, []);
  assert.deepEqual(sent, []);
  await post(tag + " " + link);
  await post(tag + " " + link);
  await post(tag.toLowerCase() + " vesting", {
    reply_to_message: { caption: link },
    message_thread_id: 12,
  });
  assert.deepEqual(reads, [type]);
  assert.equal(sent.length, 2);
  assert.match(sent[0]!, /14 buys.*7 sells/);
  assert.match(sent[1]!, /≈8,333,333/);
  assert.match(sent[1]!, /23 Dec 2026.*17:30 UTC/);
});
test("tagged commands, quoted links and help route independently", async () => {
  const { post, reads, sent, vesting } = setup();
  await post("/help" + tag);
  await post(tag, {
    reply_to_message: {
      text: "here",
      entities: [{ type: "text_link", url: link }],
    },
  });
  await post("/vesting" + tag + " " + type);
  assert.match(sent[0]!, /coin link/);
  assert.match(sent[1]!, /130 holders/);
  assert.match(sent[2]!, /Locked <b>50,000,000/);
  assert.deepEqual(reads, [type]);
  assert.deepEqual(vesting, [type]);
});
test("only recognized links become canonical keys and generated links", () => {
  assert.equal(referenceIn("(" + link + "?a=b).", []), type);
  assert.equal(referenceIn("dexscreener.com/sui/" + address, []), address);
  assert.equal(
    referenceIn("https://suiscan.xyz/mainnet/coin/" + type + "/holders", []),
    type,
  );
  for (const input of [
    "https://evil.com/coin/" + type,
    link.replace("blast.fun", "blast.fun.evil"),
    link.replace("blast.fun", "x@blast.fun"),
    "https://blast.fun/coin/%xx",
  ])
    assert.equal(referenceIn(input, []), null);
  const card = scannerCard(coin);
  assert.match(card.text, /Graduated/);
  assert.doesNotMatch(card.text, /@fake|<b>Nova|<1m/);
  assert.equal(card.buttons[0]![0]!.url, link);
  assert.equal(
    vestingCard(coin, page, BigInt(now)).buttons[0]![0]!.url,
    "https://blast.fun/vesting/" + address,
  );
});
test("vesting distinguishes claimable amounts, inactive and incomplete pages", () => {
  const at = 1795455000074n + 30n * 86400000n;
  assert.match(
    vestingCard(coin, page, at).text,
    /Claimable ≈8,333,333.*Claimed 0/,
  );
  assert.match(vestingCard(coin, page, at).text, /≈277,777/);
  assert.match(
    vestingCard(coin, { schedules: [], next: null }, at).text,
    /No standalone/,
  );
  assert.doesNotMatch(
    vestingCard(coin, { ...page, next: address }, at).text,
    /Locked|Next unlock/,
  );
});
test("separate bot, dedicated chat list and active trading surface required", () => {
  const env = {
    BLAST_SCANNER_BOT_TOKEN: "123:" + "e".repeat(35),
    BLAST_SCANNER_CHAT_IDS: "-100,-200",
    BLAST_SCANNER_BOT_USERNAME: tag.slice(1),
    BLAST_TRADING_ENABLED: "true",
  };
  assert.equal(scannerConfig(env)?.chats.size, 2);
  for (const extra of [
    { BLAST_TELEGRAM_CLIENT_ID: "123" },
    { BLAST_SCANNER_CHAT_IDS: "9" },
    { BLAST_TRADING_ENABLED: "false" },
    { BLAST_SCANNER_CHAT_IDS: "" },
  ])
    assert.equal(scannerConfig({ ...env, ...extra }), null);
});
test("group transport replies to the original post, without fallback if deleted", async () => {
  let body;
  const bot = telegramTransport(
    "fake",
    new AbortController().signal,
    async (_, init) => {
      body = JSON.parse(String(init?.body));
      return Response.json({ ok: true, result: true });
    },
  );
  const card = scannerCard(coin);
  await bot.sendGroupCard(-100, 12, card);
  assert.deepEqual(body, {
    chat_id: -100,
    reply_parameters: { message_id: 12, allow_sending_without_reply: false },
    text: card.text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: card.buttons },
  });
});

test("presale escrow stays separate from standalone contracts and covered swaps replace tracked counts", () => {
  const graduated = {
    ...coin,
    presaleEscrow: "75000000000000000",
    dex: {
      volume: { usd: "5000", usd_complete: true },
      swaps: { sides: { buys: 34, sells: 15 } },
    },
  } as unknown as ScannerMarket;
  assert.match(
    vestingCard(
      graduated,
      { schedules: [], next: null, extraEscrow: "75000000000000000" },
      BigInt(now),
    ).text,
    /Presale escrow · 75,000,000 unclaimed/,
  );
  assert.match(
    vestingCard(graduated, { ...page, extraEscrow: "0" }, BigInt(now)).text,
    /1 active schedule/,
  );
  assert.doesNotMatch(
    vestingCard(graduated, { ...page, extraEscrow: "0" }, BigInt(now)).text,
    /Presale escrow/,
  );
  assert.match(
    scannerCard(graduated).text,
    /24h volume .5K[\s\S]*34 buys.*15 sells/,
  );
});
test("continuous cliffs and zero-atom early periods still show meaningful next unlocks", () => {
  const schedule = page.schedules[0]!;
  const start = BigInt("1795455000074");
  const terms = {
    kind: "linear" as const,
    start_ms: String(start),
    period_ms: "1",
    cliff_ms: "10000",
    periods: "20000",
  };
  const render = (period_ms: string, total: string) =>
    vestingCard(
      coin,
      {
        schedules: [{ ...schedule, total, terms: { ...terms, period_ms } }],
        next: null,
      },
      start,
    ).text;
  assert.match(render("1", "20000000000"), /Next step.*10</);
  assert.match(render("1000", "1"), /Locked.*0.000000001/);
});

test("a slow Telegram send reserves the duplicate cooldown immediately", async () => {
  let time = now;
  let sent = 0;
  const sending = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const handle = scannerHandler(
    new Set([-100]),
    tag.slice(1),
    async () => coin,
    async () => page,
    async () => {
      sent++;
      sending.resolve();
      await finish.promise;
    },
    () => time,
  );
  const post = () =>
    handle({
      message: {
        message_id: 12,
        chat: { id: -100, type: "supergroup", is_forum: true },
        from: { id: 9, is_bot: false },
        date: time / 1000,
        text: tag + " " + link,
      },
    });
  const first = post();
  await sending.promise;
  time += 4000;
  const second = post();
  await new Promise((resolve) => setImmediate(resolve));
  finish.resolve();
  await Promise.all([first, second]);
  assert.equal(sent, 1);
});

test("stale schedule data only shows independently available presale escrow", async () => {
  const { scannerVesting } = await import("./vesting.ts");
  const c = { ...coin, presaleEscrow: "75000000000000000" };
  const stale = await scannerVesting(
    { read: async () => ({ rows: [{ at: "1" }] }) } as unknown as Parameters<
      typeof scannerVesting
    >[0],
    c,
  );
  const card = vestingCard(c, stale, BigInt(now));
  assert.match(card.text, /75,000,000 unclaimed/);
  assert.match(card.text, /temporarily unavailable/);
  assert.doesNotMatch(card.text, /Claimable|Next unlock/);
});
test("a one atom continuous schedule shows its only unlock", () => {
  const schedule = page.schedules[0]!;
  const terms = {
    kind: "linear" as const,
    start_ms: String(now),
    period_ms: "1",
    cliff_ms: "0",
    periods: "2592000000",
  };
  const card = vestingCard(
    coin,
    { schedules: [{ ...schedule, total: "1", terms }], next: null },
    BigInt(now),
  );
  assert.match(card.text, /14 Jan 2027/);
});

test("General admins can tag the scanner as the forum, including on a coin reply", async () => {
  const anonymous = {
    from: { id: 1087968824, is_bot: true },
    sender_chat: { id: -100, type: "supergroup" },
    reply_to_message: { text: type },
    message_thread_id: 17,
  };
  const { post, reads, sent } = setup();
  for (const extra of [
    { sender_chat: { id: -200, type: "supergroup" } },
    { sender_chat: { id: -100, type: "channel" } },
    { is_automatic_forward: true },
    { is_topic_message: true, message_thread_id: 22 },
    { sender_chat: undefined },
  ])
    await post(tag + " " + type, { ...anonymous, ...extra });
  await post(type, anonymous);
  assert.deepEqual(reads, []);
  await post(tag + " " + type, anonymous);
  await post(tag + " vesting", { ...anonymous, from: undefined });
  assert.deepEqual(reads, [type]);
  assert.match(sent[0]!, /14 buys/);
  assert.match(sent[1]!, /Next unlock/);
});

test("relative launch age, verified team and developer signals stay legible without a wall clock", () => {
  for (const [minutes, age] of [
    [0, "just now"],
    [15, "15 minutes ago"],
    [60, "1 hour ago"],
    [1440, "1 day ago"],
    [10080, "1 week ago"],
  ] as const) {
    const card = scannerCard(
      { ...coin, verified: true, launched: String(now - minutes * 60000) },
      { quantum: true, bought: true, sold: false, holding: "0.5%" },
    );
    assert.ok(card.text.includes(age));
    assert.match(card.text, /Verified[\s\S]*Post-Quantum[\s\S]*Holds 0.5%/);
    assert.match(card.text, /Bought <b>Yes.*Sold <b>No/);
    assert.doesNotMatch(card.text, /Launcher sold/);
    assert.doesNotMatch(card.text, /UTC/);
  }
  assert.match(scannerCard(coin).text, /Bought <b>Unknown.*Sold <b>Unknown/);
  const passedOn = scannerCard(coin, { quantum: false, bought: false, sold: false, launcherSold: true, holding: "0.5%" });
  assert.match(passedOn.text, /Sold <b>No<\/b>\n🔴 <b>Launcher sold<\/b>/, "passing the fee cap on never hides the launcher's sale");
});

test("animation is one threaded reply with its caption, chart and Buy buttons", async () => {
  const card = { ...scannerCard(coin), animation: Buffer.from("GIF89a") };
  const calls: string[] = [];
  let form: FormData | undefined;
  const bot = telegramTransport(
    "fake",
    new AbortController().signal,
    async (url, init) => {
      calls.push(String(url).split("/").at(-1)!);
      if (init?.body instanceof FormData) form = init.body;
      return Response.json({ ok: true, result: true });
    },
  );
  await bot.sendGroupCard(-100, 12, card);
  assert.deepEqual(calls, ["sendAnimation"]);
  assert.ok(form);
  assert.equal(form.get("caption"), card.text);
  assert.equal(form.get("chat_id"), "-100");
  assert.equal(form.get("parse_mode"), "HTML");
  assert.deepEqual(JSON.parse(String(form.get("reply_parameters"))), {
    message_id: 12,
    allow_sending_without_reply: false,
  });
  assert.deepEqual(JSON.parse(String(form.get("reply_markup"))), {
    inline_keyboard: card.buttons,
  });
  const file = form.get("animation");
  assert.ok(file instanceof Blob);
  assert.equal(file.type, "image/gif");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), card.animation);
});

test("fallback only after explicit media refusal, never on a possible delivery or flood limit", async () => {
  const card = {
    ...scannerCard(coin, undefined, undefined, true),
    animation: Buffer.from("GIF89a"),
    fallbackText: scannerCard(coin).text,
  };
  assert.doesNotMatch(card.text, /Price/);
  for (const status of [400, 403, 429, 502, 0]) {
    const calls: string[] = [];
    const bot = telegramTransport(
      "fake",
      new AbortController().signal,
      async (url, init) => {
        calls.push(String(url).split("/").at(-1)!);
        if (calls.length > 1) {
          const message = JSON.parse(String(init?.body));
          assert.equal(message.text, card.fallbackText);
          assert.match(message.text, /Price.*Cap[\s\S]*holders/);
          return Response.json({ ok: true, result: true });
        }
        if (!status) throw new Error("ambiguous");
        return Response.json({ ok: false }, { status });
      },
    );
    const reply = bot.sendGroupCard(-100, 12, card);
    if (status === 400 || status === 403) {
      await reply;
      assert.deepEqual(calls, ["sendAnimation", "sendMessage"]);
    } else {
      await assert.rejects(reply);
      assert.deepEqual(calls, ["sendAnimation"]);
    }
  }
});

test("real chart encodes a looping GIF, refuses fabricated or invalid histories and works without a logo", async () => {
  const { renderChart } = await import("./chart.ts");
  const { default: sharp } = await import("sharp");
  assert.equal(await renderChart(coin, [[now, "1"]], null), undefined);
  assert.equal(
    await renderChart(
      coin,
      [
        [now, "1"],
        [now, "2"],
      ],
      null,
    ),
    undefined,
  );
  assert.equal(
    await renderChart(
      coin,
      [
        [now - 1, "0"],
        [now, "1"],
      ],
      null,
    ),
    undefined,
  );
  const gif = await renderChart(
    coin,
    [
      [now - 3600000, "1"],
      [now - 20000, "1.5"],
      [now, "0.95"],
    ],
    null,
  );
  assert.ok(gif && gif.length < 1024 * 1024);
  const data = await sharp(gif).metadata();
  assert.equal(data.format, "gif");
  assert.equal(data.loop, 0);
  assert.equal(data.pages, 24);
  const first = await sharp(gif).raw().toBuffer();
  const middle = await sharp(gif, { page: 12 }).raw().toBuffer();
  assert.notDeepEqual(first, middle);
});

test("unresolved dev trades preserve known sides but never imply a negative", async () => {
  const { scannerSignals } = await import("./signals.ts");
  const db = {
    read: async (sql: string, params: unknown[]) => {
      assert.equal(params[2], 312);
      assert.match(sql, /trade_unresolved/);
      return {
        rows: [
          {
            quantum: true,
            bought: true,
            sold: false,
            unresolved: true,
            balance: "1",
          },
        ],
      };
    },
  } as unknown as Parameters<typeof scannerSignals>[0];
  const data = await scannerSignals(db, { ...coin, marketCheckpoint: 312 });
  assert.equal(data?.bought, true);
  assert.equal(data?.sold, null);
});

test("a faster help request cannot displace an accepted market animation", async () => {
  let time = now;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const sent: number[] = [];
  const handle = scannerHandler(
    new Set([-100]),
    tag.slice(1),
    async () => coin,
    async () => page,
    async (_, id) => {
      sent.push(id);
    },
    () => time,
    async (c) => {
      started.resolve();
      await release.promise;
      return scannerCard(c);
    },
  );
  const post = (id: number, text: string) =>
    handle({
      message: {
        message_id: id,
        chat: { id: -100, type: "supergroup", is_forum: true },
        from: { id, is_bot: false },
        date: time / 1000,
        text,
      },
    });
  const first = post(12, tag + " " + link);
  await started.promise;
  time += 2000;
  await post(13, tag + " help");
  release.resolve();
  await first;
  assert.deepEqual(sent, [12]);
  time += 4000;
  await post(14, tag + " help");
  assert.deepEqual(sent, [12, 14]);
});

test("graduated fee totals add only claimed curve and vault amounts, preserving both units", async () => {
  const { claimedByCreator } = await import("./fees.ts");
  const c = {
    ...coin,
    launchId: address,
    market: {
      ...coin.market,
      quote: { type: "SUI", decimals: 9, symbol: "SUI" },
    },
    curve: { lifecycle: "migrated" },
  } as ScannerMarket;
  const rewards = {
    coin: type,
    launchId: address,
    quote: "SUI",
    creator: { meme: { claimed: 0n }, quote: { claimed: 163757224247n } },
    vault: {
      creator: {
        meme: { claimed: 3659768149202016n },
        quote: { claimed: 308612200907n },
      },
    },
  } as unknown as Parameters<typeof claimedByCreator>[1];
  const claims = claimedByCreator(c, rewards);
  assert.deepEqual(claims, { meme: 3659768149202016n, quote: 472369425154n });
  assert.equal(claimedByCreator(c, { ...rewards, vault: null }), undefined);
  assert.equal(claimedByCreator(c, { ...rewards, coin: "other" }), undefined);
  const card = scannerCard(
    c,
    {
      quantum: false,
      bought: true,
      sold: true,
      holding: "1%",
      previous: 7,
      graduated: 2,
    },
    claims,
    true,
  );
  assert.match(card.text, /7 prior launches · 2 graduated/);
  assert.match(card.text, /472 SUI \+ 3.66M NOVA/);
  assert.ok(card.text.length < 1024);
});

test("prior launches use the Launch New sender, exclude later coins and reuse history across scans", async () => {
  const { scannerSignals } = await import("./signals.ts");
  const { TEST_SUI_COIN_TYPES } = await import(
    "@blast/core/modules/social/contracts/create.ts"
  );
  let histories = 0;
  let publications = 4;
  let supply = "100";
  const db = {
    read: async (sql: string, values: unknown[]) => {
      assert.deepEqual(values.at(-1), TEST_SUI_COIN_TYPES);
      assert.match(sql, /lower\(left\(p\.quote_type, 66\)\).* <> ALL/);
      if (values.length > 1)
        return {
          rows: [
            {
              dev: "owner",
              quantum: true,
              previous: 2,
              graduated: 1,
              balance: "25",
              supply,
              publications,
              bought: true,
              sold: false,
            },
          ],
        };
      histories++;
      return {
        rows: [
          {
            signer: "worker",
            coin_type: "publisher",
            created: "20",
            graduated: true,
          },
          {
            signer: "owner",
            coin_type: "prior",
            created: "20",
            graduated: true,
          },
          ...(publications > 4
            ? [
                {
                  signer: "owner",
                  coin_type: "another",
                  created: "21",
                  graduated: false,
                },
              ]
            : []),
          { signer: "owner", coin_type: type, created: "20", graduated: true },
          {
            signer: "owner",
            coin_type: "later",
            created: String(now),
            graduated: false,
          },
        ],
      };
    },
  } as unknown as Parameters<typeof scannerSignals>[0];
  const active = {
    ...coin,
    market: {
      ...coin.market,
      supply: { ...coin.market.supply!, total: "200" },
    },
  };
  const data = await scannerSignals(db, active);
  assert.equal(data?.holding, "25%");
  assert.equal(data?.previous, 3);
  assert.equal(data?.graduated, 2);
  assert.equal(
    (await scannerSignals(db, { ...active, holders: null }))?.holding,
    null,
  );
  assert.equal(histories, 1);
  publications++;
  supply = "50";
  const updated = await scannerSignals(db, active);
  assert.equal(updated?.holding, "50%");
  assert.equal(updated?.previous, 4);
  assert.equal(histories, 2);
});
