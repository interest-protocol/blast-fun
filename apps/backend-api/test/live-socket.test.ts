import assert from "node:assert/strict";
import test from "node:test";
import {
  COIN_SWAP_TAPE_LIMIT,
  MARKET_STREAM_BUDGET,
  marketCoinTapeFrameSchema,
} from "@blast/core/modules/launchpad-contract/market-stream.ts";
import {
  LIVE_APP_ORIGIN,
  mintLiveTicket,
} from "@blast/core/modules/launchpad-contract/live-ticket.ts";
import {
  installCoinCatalog,
  suiPoolQuote,
  trackedPoolCoins,
} from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS } from "../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { HomeRankFeed } from "@blast/server/modules/launchpad-market/home-rank-feed.ts";
import {
  homeRankSnapshotKey,
  type HomeRankSnapshot,
} from "@blast/core/modules/social/contracts/home-rank.ts";
import type { HintSink } from "@blast/server/lib/hint-subscription.ts";
import {
  MarketStreamRelay,
  trackedCuePools,
  trackedSwapCoins,
} from "@blast/server/modules/launchpad-market/stream-relay.ts";
import type { RelaySocket } from "@blast/server/modules/launchpad-market/stream-relay.ts";
import type { MarketSet } from "@blast/server/modules/launchpad-market/stream-relay.ts";
import {
  createLiveSocket,
  LIVE_CLOSE,
  LIVE_SOCKET,
  type LiveRelay,
  type LiveSocketData,
} from "../src/transport/live-socket.ts";

const SECRET = "s".repeat(48);
const ORIGIN = "https://blast.fun";
const pool = (index: number) => `blast_curve:0x${index.toString(16).padStart(64, "0")}`;
const coin = (index: number) => `0x${index.toString(16).padStart(64, "0")}::coin::COIN`;

type Sub = {
  url: string;
  sink: HintSink;
  resume?: ReadonlyMap<string, string>;
  homeRank?: HomeRankFeed;
  stopped: boolean;
  sets: MarketSet[];
  /** The topics the last `set` allowed; none when it named no limit. */
  only?: ReadonlySet<string>;
};

/** One Redis that every instance shares: burned tickets and the per-IP sets. */
const store = () => ({
  burned: new Set<string>(),
  ipSets: new Map<string, Set<string>>(),
  failedRemovals: 0,
  /** While true, Redis removes what it is told and the answer is lost. */
  loseAnswers: false,
  /** While true, Redis answers nothing. */
  down: false,
  /** While set, the admit script waits for it: the socket is still in admission. */
  admitting: undefined as Promise<void> | undefined,
  /** While set, each admit script answers only when the test calls its resolver, in any order. */
  claims: undefined as (() => void)[] | undefined,
});

const DEV = { siteOrigin: "https://dev.blast.fun", namespace: "dev" };

function harness(
  relay?: LiveRelay,
  redisDown = false,
  shared = store(),
  extraSites = [DEV],
  drainMs?: number,
  homeRank?: HomeRankFeed,
  homeRankSiteOrigins?: readonly string[],
  now?: () => number,
) {
  const { burned, ipSets } = shared;
  const ipSet = (key: string) => ipSets.get(key) ?? ipSets.set(key, new Set()).get(key)!;
  const subs: Sub[] = [];
  const room = { fits: true };
  const fake: LiveRelay = relay ?? {
    admits: () => true,
    fits: () => room.fits,
    subscribe(request, sink, options) {
      const sub: Sub = { url: request.url, sink, ...options, stopped: false, sets: [] };
      subs.push(sub);
      sink.send(new TextEncoder().encode('event: status\ndata: {"state":"connecting"}\n\n'));
      return {
        stop: () => {
          sub.stopped = true;
        },
        set: (next, only) => {
          sub.sets.push(next);
          sub.only = only;
        },
      };
    },
  };
  const live = createLiveSocket({
    host: "127.0.0.1",
    siteOrigin: ORIGIN,
    gatewaySecret: SECRET,
    namespace: "test",
    extraSites,
    homeRank,
    homeRankSiteOrigins,
    ingress: { mode: "direct" },
    relay: fake,
    drainMs,
    now,
    redis: {
      async execute(args: string[]) {
        if (redisDown || shared.down) {
          throw new Error("down");
        }
        if (args[0] === "ZREM") {
          if (shared.failedRemovals > 0) {
            shared.failedRemovals--;
            throw new Error("deadline");
          }
          for (const id of args.slice(2)) {
            ipSet(args[1]!).delete(id);
          }
          if (shared.loseAnswers) {
            throw new Error("deadline");
          }
          return 1;
        }
        // EVALSHA admitScript: KEYS ticket, then pairs of sockets and opens; ARGV ttl, id, life, then a cap for each.
        assert.equal(args[0], "EVALSHA");
        await shared.admitting;
        const keys = args.slice(3, 3 + Number(args[2]));
        const [, id, , ...caps] = args.slice(3 + keys.length);
        const [ticketKey, socketsKey, opensKey, ...network] = keys;
        const site = ticketKey!.split(":")[0]!;
        assert.match(ticketKey!, /^(test|dev|staging):live-ticket:/);
        assert.equal(socketsKey!, `${site}:live-ip:sockets:${socketsKey!.split(":").at(-1)}`);
        assert.equal(opensKey!, `${site}:live-ip:opens:${opensKey!.split(":").at(-1)}`);
        for (const key of network) {
          assert.match(key, /^test:live-app-network:(sockets|opens):/);
        }
        const counted = keys.slice(1).map(ipSet);
        let result = 1;
        if (counted.some((ids, place) => ids.size >= Number(caps[place]))) {
          result = 2;
        } else if (burned.has(ticketKey!)) {
          result = 0;
        } else {
          burned.add(ticketKey!);
          for (const ids of counted) {
            ids.add(id!);
          }
        }
        const claims = shared.claims;
        if (claims) {
          await new Promise<void>((resolve) => claims.push(resolve));
        }
        return result;
      },
    },
  });
  const server = Bun.serve<LiveSocketData>({
    port: 0,
    hostname: "127.0.0.1",
    websocket: live.websocket,
    fetch(request, native) {
      return (
        live.upgrade(request, native, native.requestIP(request)?.address ?? null) ??
        new Response(null)
      );
    },
  });
  const url = (query: string) => `ws://127.0.0.1:${server.port}/v1/socket?${query}`;
  const open = (
    query: string,
    ticket = mintLiveTicket(SECRET, ORIGIN).ticket,
    origin: string | null = ORIGIN,
  ) => {
    const ws = new WebSocket(url(query), {
      headers: origin === null ? {} : { Origin: origin },
      protocols: ["blast-live.v1", `blast-ticket.${ticket}`],
    } as unknown as string[]);
    const messages: string[] = [];
    ws.onmessage = (message) => messages.push(String(message.data));
    const closed = new Promise<{ code: number; reason: string }>((resolve) => {
      ws.onclose = (event) => resolve({ code: event.code, reason: event.reason });
    });
    const opened = new Promise<boolean>((resolve) => {
      ws.onopen = () => resolve(true);
      ws.onerror = () => resolve(false);
    });
    return { ws, messages, closed, opened };
  };
  return { live, server, subs, open, url, burned, room };
}

type Client = ReturnType<ReturnType<typeof harness>["open"]>;
type Answer = {
  seq: number;
  ok: boolean;
  reason?: string;
  retry_ms?: number;
  held: {
    pools: string[];
    price_coins: string[];
    presale: string | null;
    discovery?: true;
    home_rank?: true;
    trade_cues?: true;
    swap_coin?: string;
  };
};

const sendSet = (
  client: Client,
  seq: number,
  pools: string[],
  priceCoins: string[] = [],
  presale: string | null = null,
  extra: Record<string, unknown> = {},
) =>
  client.ws.send(
    JSON.stringify({ op: "set", seq, pools, price_coins: priceCoins, presale, ...extra }),
  );
const answers = (client: Client): Answer[] =>
  client.messages
    .filter((message) => message.startsWith("event: set\n"))
    .map((message) => JSON.parse(message.slice("event: set\ndata: ".length)));
/** Sends one `set` and waits for its answer. */
const set = async (
  client: Client,
  seq: number,
  pools: string[],
  priceCoins: string[] = [],
  extra: Record<string, unknown> = {},
) => {
  const before = answers(client).length;
  sendSet(client, seq, pools, priceCoins, null, extra);
  await until(() => answers(client).length > before);
  const answer = answers(client).at(-1)!;
  assert.equal(answer.seq, seq);
  return answer;
};
const admitted = (client: Client) => until(() => client.messages.length > 0);

test("Discover joins and leaves on the same admitted socket and validates its initial query", async () => {
  const { server, open, subs } = harness();
  try {
    const client = open("activity=true");
    await admitted(client);
    for (const [seq, discovery] of [
      [1, true],
      [2, false],
    ] as const) {
      client.ws.send(
        JSON.stringify({ op: "set", seq, pools: [], price_coins: [], presale: null, discovery }),
      );
      await until(() => answers(client).length === seq);
      assert.equal(answers(client)[seq - 1]?.held.discovery, discovery || undefined);
      assert.equal(subs[0]?.sets.at(-1)?.discovery, discovery || undefined);
    }
    assert.equal(subs.length, 1);
    client.ws.close();
    const initial = open("discovery=true");
    await admitted(initial);
    assert.equal(new URL(subs[1]!.url).searchParams.get("discovery"), "true");
    initial.ws.close();
    const invalid = open("activity=true&discovery=maybe");
    assert.equal((await invalid.closed).code, LIVE_CLOSE.query);
  } finally {
    server.stop(true);
  }
});

test("the configured dev origin can request rank while the primary site stays unsubscribed", async () => {
  const feed = new HomeRankFeed(
    {
      async execute() {
        return "";
      },
    },
    "test",
  );
  const { server, open, subs } = harness(undefined, false, store(), [DEV], 0, feed, [
    DEV.siteOrigin,
  ]);
  try {
    const primary = open("activity=true&home_rank=true");
    await admitted(primary);
    const dev = open(
      "activity=true&home_rank=true",
      mintLiveTicket(SECRET, DEV.siteOrigin).ticket,
      DEV.siteOrigin,
    );
    await admitted(dev);
    assert.equal(subs[0]?.homeRank, undefined);
    assert.equal(new URL(subs[0]!.url).searchParams.get("home_rank"), null);
    assert.equal(subs[1]?.homeRank, feed);
    assert.equal(new URL(subs[1]!.url).searchParams.get("home_rank"), "true");
  } finally {
    server.stop(true);
  }
});

test("Home rank negotiates only on selected sites and replays from one shared cache read", async () => {
  const fingerprint = "a".repeat(64);
  const upstream: RelaySocket = {
    onmessage: null,
    onerror: null,
    onclose: null,
    send() {},
    close() {},
  };
  const relay = new MarketStreamRelay(() => upstream, {
    network: "mainnet",
    deployment: fingerprint,
  });
  const snapshot: HomeRankSnapshot = {
    kind: "home_discover_24h",
    revision: 8,
    clock_ms: 10,
    dex_clock_ms: null,
    market_checkpoint: 4,
    presale_checkpoint: 0,
    rows: [],
    total: 0,
  };
  let cacheReads = 0;
  let answerRead: ((wire: string) => void) | undefined;
  const feed = new HomeRankFeed(
    {
      async execute(args) {
        assert.deepEqual(args, ["GETRANGE", homeRankSnapshotKey("test"), "0", "16384"]);
        if (++cacheReads === 1) {
          return JSON.stringify(snapshot);
        }
        return new Promise<string>((resolve) => {
          answerRead = resolve;
        });
      },
    },
    "test",
    5,
  );
  const nextRead = async (wire: string) => {
    await until(() => Boolean(answerRead));
    answerRead!(wire);
    answerRead = undefined;
  };
  const staging = { siteOrigin: "https://staging.blast.fun", namespace: "staging" };
  const { server, open } = harness(relay, false, store(), [DEV, staging], 0, feed, [
    ORIGIN,
    staging.siteOrigin,
  ]);
  const hasRank = (client: Client) =>
    client.messages.some((frame) => frame.startsWith("event: home_rank\n"));
  const rankSet = (client: Client, seq: number, enabled: boolean) =>
    client.ws.send(
      JSON.stringify({
        op: "set",
        seq,
        pools: [],
        price_coins: [],
        presale: null,
        home_rank: enabled,
      }),
    );
  try {
    const primary = open("activity=true");
    const initial = open("activity=true&home_rank=true");
    const dev = open(
      "activity=true&home_rank=true",
      mintLiveTicket(SECRET, DEV.siteOrigin).ticket,
      DEV.siteOrigin,
    );
    const selectedExtra = open(
      "activity=true&home_rank=true",
      mintLiveTicket(SECRET, staging.siteOrigin).ticket,
      staging.siteOrigin,
    );
    await Promise.all([primary, initial, dev, selectedExtra].map(admitted));
    upstream.onmessage?.({
      data: JSON.stringify({
        type: "hello",
        protocol: 1,
        provenance: {
          network: "mainnet",
          deployment_fingerprint: fingerprint,
          checkpoint: 1,
          timestamp_ms: 10,
          observed_ms: 10,
          lag_ms: 0,
        },
      }),
    } as never);
    await until(() =>
      [primary, dev].every((client) =>
        client.messages.some((block) => block.includes('"type":"hello"')),
      ),
    );
    assert.ok(primary.messages.some((block) => block.includes('"home_rank":true')));
    assert.ok(!dev.messages.some((block) => block.includes('"home_rank":true')));
    await until(() => hasRank(initial) && hasRank(selectedExtra));
    assert.ok(selectedExtra.messages.some((block) => block.includes('"home_rank":true')));
    assert.ok(
      initial.messages.findIndex((block) => block.includes('"type":"hello"')) <
        initial.messages.findIndex((block) => block.startsWith("event: home_rank")),
    );
    assert.ok(!hasRank(primary));
    rankSet(primary, 1, true);
    rankSet(dev, 1, true);
    await until(() => hasRank(primary) && answers(dev).length === 1);
    assert.equal(answers(primary)[0]?.held.home_rank, true);
    assert.equal(answers(dev)[0]?.held.home_rank, undefined);
    assert.ok(!hasRank(dev));
    assert.ok(
      primary.messages.findIndex((block) => block.startsWith("event: set")) <
        primary.messages.findIndex((block) => block.startsWith("event: home_rank")),
    );
    rankSet(primary, 2, false);
    await until(() => answers(primary).length === 2);
    assert.equal(answers(primary)[1]?.held.home_rank, undefined);
    assert.ok(cacheReads <= 2, "all subscribers shared the first completed read");
    const lost = (client: Client) =>
      client.messages.filter((block) => block.startsWith("event: home_rank_unavailable\n")).length;
    await nextRead("");
    await until(() => lost(initial) === 1);
    const late = open("activity=true&home_rank=true");
    await admitted(late);
    assert.equal(hasRank(late), false);
    await nextRead(JSON.stringify({ ...snapshot, revision: 9 }));
    await until(
      () => hasRank(late) && initial.messages.some((block) => block.includes('"revision":9')),
    );
    assert.equal(lost(initial), 1);
    assert.equal(lost(primary), 0, "unsubscribed tabs do not receive rank loss");
    assert.equal(lost(dev), 0, "a different site does not receive rank loss");
    assert.equal(lost(late), 0, "late tabs have no stale page to discard");
    late.ws.close();
    const invalid = open("activity=true&home_rank=true&home_rank=true");
    assert.equal((await invalid.closed).code, LIVE_CLOSE.query);
    const malformed = open("activity=true");
    await admitted(malformed);
    malformed.ws.send(
      JSON.stringify({
        op: "set",
        seq: 1,
        pools: [],
        price_coins: [],
        presale: null,
        home_rank: 1,
      }),
    );
    assert.equal((await malformed.closed).code, LIVE_CLOSE.message);
  } finally {
    feed.stop();
    server.stop(true);
  }
});

test("a price watcher can enable and leave trade cues on its existing socket", async () => {
  const { server, open, subs } = harness();
  try {
    const priceCoins = [coin(1)];
    const client = open(`activity=true&price_coin=${priceCoins[0]}`);
    await admitted(client);
    for (const [seq, tradeCues] of [
      [1, true],
      [2, false],
    ] as const) {
      client.ws.send(
        JSON.stringify({
          op: "set",
          seq,
          pools: [],
          price_coins: priceCoins,
          presale: null,
          trade_cues: tradeCues,
        }),
      );
      await until(() => answers(client).length === seq);
      assert.deepEqual(answers(client)[seq - 1]?.held, {
        pools: [],
        price_coins: priceCoins,
        presale: null,
        ...(tradeCues ? { trade_cues: true } : {}),
      });
      assert.equal(subs[0]?.sets.at(-1)?.tradeCues, tradeCues || undefined);
    }
    assert.equal(subs.length, 1);
    client.ws.close();
  } finally {
    server.stop(true);
  }
});

/** Waits for `check`; 5 s, because the churn property runs 25 sockets at once on a shared host. */
const until = async (check: () => boolean, ms = 5_000) => {
  for (const end = Date.now() + ms; !check() && Date.now() < end; ) {
    await Bun.sleep(1);
  }
  assert.ok(check());
};

test("a ticketed socket gets SSE blocks, answers pings, and never echoes its ticket", async () => {
  const { server, subs, open } = harness();
  try {
    const ticket = mintLiveTicket(SECRET, ORIGIN).ticket;
    const client = open(`pool=${pool(1)}&resume=${pool(1)}~11:0:0:0`, ticket);
    assert.equal(await client.opened, true);
    assert.equal(client.ws.protocol, "blast-live.v1");
    await until(() => client.messages.length === 1);
    assert.equal(client.messages[0], 'event: status\ndata: {"state":"connecting"}\n\n');
    assert.equal(
      new URL(subs[0]!.url).searchParams.has("resume"),
      false,
      "the relay sees the plain market query",
    );
    assert.deepEqual([...subs[0]!.resume!], [[pool(1), "11:0:0:0"]]);
    client.ws.send(JSON.stringify({ op: "ping", t: 123 }));
    await until(() => client.messages.length === 2);
    assert.match(client.messages[1]!, /^event: pong\ndata: \{"t":123,"server_ms":\d+\}\n\n$/);
    client.ws.send(JSON.stringify({ op: "ping", t: 124 }));
    assert.equal((await client.closed).code, LIVE_CLOSE.message, "more than one ping a second");
    await until(() => subs[0]!.stopped);

    const reused = open(`pool=${pool(1)}`, ticket);
    const refusal = await reused.closed;
    assert.equal(refusal.code, LIVE_CLOSE.ticket, "single use");
    assert.equal(
      reused.messages.at(-1),
      `event: close\ndata: {"code":${LIVE_CLOSE.ticket}}\n\n`,
      "the last frame names the code",
    );
    assert.equal(refusal.reason.includes(ticket.slice(0, 16)), false);
  } finally {
    server.stop(true);
  }
});

test("admission refuses in order: origin before upgrade, then ticket, query, per-IP and Redis", async () => {
  const { server, open, url } = harness();
  try {
    assert.equal(await open(`pool=${pool(1)}`, undefined, "https://evil.test").opened, false);
    const plain = await fetch(url(`pool=${pool(1)}`).replace("ws:", "http:"), {
      headers: { Origin: ORIGIN, "Sec-WebSocket-Protocol": "blast-live.v1" },
    });
    assert.equal(plain.status, 426);
    assert.equal((await open(`pool=${pool(1)}`, "junk").closed).code, LIVE_CLOSE.ticket);
    assert.equal((await open(`pool=${pool(1)}&cursor=1:0:0:0`).closed).code, LIVE_CLOSE.query);
    assert.equal(
      (await open(`pool=${pool(1)}&resume=${pool(2)}~1:0:0:0`).closed).code,
      LIVE_CLOSE.query,
      "resume must name a subscribed pool",
    );
    // Fill the address's distinct pools with full sockets, then ask for one more pool.
    const perSocket = MARKET_STREAM_BUDGET.maxPoolsPerClient;
    const sockets = [];
    for (let first = 1; first <= LIVE_SOCKET.perIp.pools; first += perSocket) {
      const count = Math.min(perSocket, LIVE_SOCKET.perIp.pools - first + 1);
      sockets.push(
        open(Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&")),
      );
    }
    for (const socket of sockets) {
      assert.equal(await socket.opened, true);
    }
    assert.equal(
      (await open(`pool=${pool(LIVE_SOCKET.perIp.pools + 1)}`).closed).code,
      LIVE_CLOSE.perIp,
      "one distinct pool past the address's share",
    );
    const shared = open(
      `pool=${pool(1)}&${Array.from({ length: 20 }, (_, i) => `price_coin=${coin(i + 1)}`).join("&")}`,
    );
    assert.equal(await shared.opened, true);
    await Bun.sleep(20);
    const coins = open(
      `pool=${pool(1)}&${Array.from({ length: 20 }, (_, i) => `price_coin=${coin(i + 21)}`).join("&")}`,
    );
    await Bun.sleep(20);
    const tooMany = open(`pool=${pool(1)}&price_coin=${coin(99)}`);
    assert.equal((await tooMany.closed).code, LIVE_CLOSE.perIp, "the 41st distinct coin");
    for (const socket of [...sockets, shared, coins]) {
      socket.ws.close();
    }
  } finally {
    server.stop(true);
  }
  const down = harness(undefined, true);
  try {
    assert.equal(
      (await down.open(`pool=${pool(1)}`).closed).code,
      LIVE_CLOSE.busy,
      "Redis down fails closed",
    );
  } finally {
    down.server.stop(true);
  }
});

test("a full relay refuses with 4503 and drain closes sockets with 1012", async () => {
  const full = harness({
    admits: () => false,
    fits: () => false,
    subscribe: () => assert.fail("refused before subscribing"),
  });
  try {
    assert.equal((await full.open(`pool=${pool(1)}`).closed).code, LIVE_CLOSE.busy);
  } finally {
    full.server.stop(true);
  }
  const { live, server, subs, open } = harness();
  try {
    const client = open(`pool=${pool(1)}`);
    assert.equal(await client.opened, true);
    await until(() => subs.length === 1);
    await live.drain();
    assert.equal((await client.closed).code, LIVE_CLOSE.drain);
    assert.equal(subs[0]!.stopped, true);
    assert.equal(live.stats().sockets, 0);
  } finally {
    server.stop(true);
  }
});

test("the real relay serves a socket subscriber through an upstream frame", async () => {
  const upstream: RelaySocket & { sent: string[] } = {
    sent: [],
    onmessage: null,
    onclose: null,
    onerror: null,
    send(value) {
      this.sent.push(value);
    },
    close() {},
  };
  const relay = new MarketStreamRelay(() => upstream, {
    network: "mainnet",
    deployment: "a".repeat(64),
  });
  const { server, open } = harness(relay);
  try {
    const client = open("activity=true");
    assert.equal(await client.opened, true);
    await until(() => client.messages.some((message) => message.includes('"connecting"')));
  } finally {
    server.stop(true);
  }
});

test("per-IP socket and open counts are shared by every instance", async () => {
  const shared = store();
  const a = harness(undefined, false, shared);
  const b = harness(undefined, false, shared);
  try {
    const held = [];
    for (let i = 0; i < 8; i++) {
      const client = (i % 2 ? b : a).open(`pool=${pool(1)}`);
      assert.equal(await client.opened, true);
      held.push(client);
    }
    await Bun.sleep(20);
    assert.equal(
      (await a.open(`pool=${pool(1)}`).closed).code,
      LIVE_CLOSE.perIp,
      "the ninth socket from one address, on either instance",
    );
    // The first removal fails, as on a Redis stall: the retry still frees the slot.
    shared.failedRemovals = 1;
    held.pop()!.ws.close();
    await Bun.sleep(50);
    assert.ok(
      [...shared.ipSets.values()].some((set) => set.size === 8),
      "the failed removal",
    );
    await until(() => [...shared.ipSets.values()].some((set) => set.size === 7), 3_000);
    const again = a.open(`pool=${pool(1)}`);
    assert.equal(await again.opened, true);
    await Bun.sleep(20);
    assert.equal(again.ws.readyState, WebSocket.OPEN, "a closed socket frees its shared slot");
    for (const client of [...held, again]) {
      client.ws.close();
    }
  } finally {
    a.server.stop(true);
    b.server.stop(true);
  }
});

test("an extra site opens with its own ticket origin and namespace; others stay refused", async () => {
  const devTicket = () => mintLiveTicket(SECRET, DEV.siteOrigin).ticket;
  const unset = harness(undefined, false, store(), []);
  try {
    assert.equal(
      await unset.open(`pool=${pool(1)}`, devTicket(), DEV.siteOrigin).opened,
      false,
      "unset: only the primary origin upgrades",
    );
  } finally {
    unset.server.stop(true);
  }
  const { server, open, burned } = harness();
  try {
    const dev = open(`pool=${pool(1)}`, devTicket(), DEV.siteOrigin);
    assert.equal(await dev.opened, true);
    await until(() => [...burned].some((key) => key.startsWith("dev:live-ticket:")));
    assert.equal(
      (await open(`pool=${pool(1)}`, mintLiveTicket(SECRET, ORIGIN).ticket, DEV.siteOrigin).closed)
        .code,
      LIVE_CLOSE.ticket,
      "a primary ticket is not valid on the dev origin",
    );
    assert.equal(
      (await open(`pool=${pool(1)}`, devTicket(), ORIGIN).closed).code,
      LIVE_CLOSE.ticket,
      "a dev ticket is not valid on the primary origin",
    );
    assert.equal(await open(`pool=${pool(1)}`, devTicket(), "https://evil.test").opened, false);
    const primary = open(`pool=${pool(2)}`);
    assert.equal(await primary.opened, true);
    await until(() => [...burned].some((key) => key.startsWith("test:live-ticket:")));
    dev.ws.close();
    primary.ws.close();
  } finally {
    server.stop(true);
  }
});

test("a set on the real relay is answered before the added pool's catch-up, then streams", async () => {
  const fingerprint = "a".repeat(64);
  const provenance = (checkpoint: number) => ({
    network: "mainnet",
    deployment_fingerprint: fingerprint,
    checkpoint,
    timestamp_ms: checkpoint * 1_000,
    observed_ms: checkpoint * 1_000,
    lag_ms: 0,
  });
  const envelope = (checkpoint: number, cursor: string) => ({
    checkpoint,
    timestamp_ms: checkpoint * 1_000,
    cursor,
    provenance: provenance(checkpoint),
  });
  const upstream: RelaySocket & { sent: string[]; receive(frame: object): void } = {
    sent: [],
    onmessage: null,
    onclose: null,
    onerror: null,
    send(value) {
      this.sent.push(value);
    },
    close() {},
    receive(frame) {
      this.onmessage?.({ data: JSON.stringify(frame) } as never);
    },
  };
  const relay = new MarketStreamRelay(() => upstream, {
    network: "mainnet",
    deployment: fingerprint,
  });
  const holder = relay.subscribe(new Request(`https://live.internal/s?pool=${pool(2)}`), {
    send: () => true,
    close() {},
  });
  assert.ok(!(holder instanceof Response));
  const { server, open } = harness(relay);
  try {
    const client = open(`activity=true&pool=${pool(1)}`);
    assert.equal(await client.opened, true);
    await until(() => client.messages.some((message) => message.includes('"connecting"')));
    upstream.receive({ type: "hello", protocol: 1, provenance: provenance(1) });
    upstream.receive({ type: "pong" });
    upstream.receive({ type: "snapshot", topic: `pool:${pool(2)}`, ...envelope(10, "10:0:0:0") });
    await until(() => client.messages.some((message) => message.includes('"set":true')));
    const answer = await set(client, 7, [pool(1), pool(2)]);
    assert.deepEqual(answer, {
      seq: 7,
      ok: true,
      held: { pools: [pool(1), pool(2)], price_coins: [], presale: null },
    });
    await until(() =>
      client.messages.some((message) => message.includes(`"pool_key":"${pool(2)}"`)),
    );
    const order = client.messages.findIndex((message) => message.startsWith("event: set"));
    const live = client.messages.findIndex(
      (message) => message.includes('"state":"live"') && message.includes(pool(2)),
    );
    assert.ok(order >= 0 && order < live, "the answer comes before the pool's fence");
    upstream.receive({ type: "lifecycle", pool_key: pool(2), ...envelope(11, "11:0:1:0") });
    await until(() => client.messages.some((message) => message.startsWith("id: 11:0:1:0")));
    assert.equal(client.ws.readyState, WebSocket.OPEN);
    client.ws.close();
  } finally {
    holder.stop();
    server.stop(true);
  }
});

test("Home and detail share a fenced coin stream and chart frames continue", async () => {
  const market = trackedPoolCoins().find(({ poolKey }) => poolKey.startsWith("bluefin:"));
  assert.ok(market);
  const topic = `coin_swaps:${market.coinType}`;
  const fingerprint = "b".repeat(64);
  const provenance = (checkpoint: number) => ({
    network: "mainnet",
    deployment_fingerprint: fingerprint,
    checkpoint,
    timestamp_ms: checkpoint * 1_000,
    observed_ms: checkpoint * 1_000,
    lag_ms: 0,
  });
  const envelope = (checkpoint: number, cursor: string) => ({
    checkpoint,
    timestamp_ms: checkpoint * 1_000,
    cursor,
    provenance: provenance(checkpoint),
  });
  const operations: { op: string; topics?: string[]; request_id?: number }[] = [];
  const upstream: RelaySocket = {
    onmessage: null,
    onclose: null,
    onerror: null,
    send(value) {
      operations.push(JSON.parse(value));
    },
    close() {},
  };
  const receive = (frame: object) => upstream.onmessage?.({ data: JSON.stringify(frame) } as never);
  const relay = new MarketStreamRelay(() => upstream, {
    network: "mainnet",
    deployment: fingerprint,
  });
  const { server, open } = harness(relay);
  const watching = (client: Client, seq: number, enabled: boolean) => {
    client.ws.send(
      JSON.stringify({
        op: "set",
        seq,
        pools: [],
        price_coins: enabled ? [market.coinType] : [],
        presale: null,
        trade_cues: enabled,
      }),
    );
    return until(() => answers(client).some((answer) => answer.seq === seq && answer.ok));
  };
  const watchTape = (client: Client, seq: number, swapCoin: string | null) => {
    client.ws.send(
      JSON.stringify({
        op: "set",
        seq,
        pools: [],
        price_coins: [],
        presale: null,
        swap_coin: swapCoin,
      }),
    );
    return until(() => answers(client).some((answer) => answer.seq === seq && answer.ok));
  };
  const subscriptions = () =>
    operations.filter(({ op, topics }) => op === "subscribe" && topics?.includes(topic));
  const coinSnapshot = (request_id: number | undefined, checkpoint: number, swaps: object[] = []) =>
    receive({
      type: "snapshot",
      topic,
      request_id,
      ...envelope(checkpoint, swaps.length ? `${checkpoint}:1:0:1` : `${checkpoint}:0:0:0`),
      applied_checkpoint: checkpoint,
      coverage: { from_checkpoint: 1, through_checkpoint: checkpoint },
      swaps,
    });
  const swaps = (checkpoint: number, event: number, replayed = false) => {
    const swap = {
      cursor: `${checkpoint}:1:${event}:0`,
      timestamp_ms: checkpoint * 1_000,
      coin_type: market.coinType,
      venue: "bluefin",
      pool_id: market.poolKey.slice("bluefin:".length),
      digest: "11111111111111111111111111111111",
      sender: `0x${"a".repeat(64)}`,
      side: "buy",
      base_amount: "100",
      quote_type: suiPoolQuote().coinType,
      quote_amount: "99100000",
      usd_value: null,
    };
    receive({
      type: "coin_swap",
      ...envelope(checkpoint, `${checkpoint}:1:${event}:1`),
      replayed,
      swap,
    });
    return swap;
  };
  const poolTrade = (checkpoint: number, event: number, coin_swap_source?: string) => {
    const cursor = `${checkpoint}:1:${event}:0`;
    receive({
      type: "trade",
      ...envelope(checkpoint, cursor),
      coin_swap_source,
      candle: null,
      summary: null,
      trade: {
        ...envelope(checkpoint, cursor),
        pool_key: market.poolKey,
        kind: "swap",
        coin: market.coinType,
        quote: suiPoolQuote().coinType,
        price: "1",
        quote_amount: "99100000",
        meme_amount: "100",
        volume_usd: "12",
        side: "buy",
        ...(coin_swap_source === "alternate" ? { coin_swap_alternate: true } : {}),
      },
    });
  };
  const tape = (client: Client) =>
    client.messages
      .filter((message) => message.startsWith("event: coin_tape\n"))
      .map((message) => {
        assert.ok(Buffer.byteLength(message) <= MARKET_STREAM_BUDGET.maxChunkBytes);
        return marketCoinTapeFrameSchema.parse(
          JSON.parse(message.slice("event: coin_tape\ndata: ".length)),
        );
      });
  const cues = (client: Client) =>
    client.messages
      .filter((message) => message.startsWith("event: trade_cue\n"))
      .map((message) => JSON.parse(message.slice("event: trade_cue\ndata: ".length)));
  try {
    const chart = open(`pool=${market.poolKey}`);
    const first = open("activity=true");
    const second = open("activity=true");
    const detail = open("activity=true");
    const later = open("activity=true");
    await Promise.all([
      admitted(chart),
      admitted(first),
      admitted(second),
      admitted(detail),
      admitted(later),
    ]);
    receive({
      type: "hello",
      protocol: 1,
      coin_swaps: true,
      coin_swap_coverage: true,
      provenance: provenance(10),
    });
    receive({ type: "pong" });
    receive({ type: "snapshot", topic: `pool:${market.poolKey}`, ...envelope(10, "10:0:0:0") });
    await watching(first, 1, true);
    assert.equal(subscriptions().length, 1);
    await watching(first, 2, false);
    await watching(second, 1, true);
    await watching(first, 3, true);
    await watchTape(detail, 1, market.coinType);
    const [old, current] = subscriptions();
    assert.equal(
      subscriptions().length,
      2,
      "both visible tabs share the active upstream subscription",
    );
    assert.ok(old?.request_id && current?.request_id);
    assert.notEqual(old.request_id, current.request_id);

    coinSnapshot(old.request_id, 10);
    poolTrade(11, 0, "canonical");
    const preFence = swaps(11, 0);
    receive({ type: "error", topics: [topic], request_id: old.request_id });
    receive({
      type: "snapshot_unavailable",
      topic,
      request_id: old.request_id,
      reason: "unavailable",
    });
    const quote = `${suiPoolQuote().coinType}<${"a".repeat(940)}>`;
    const recent = [
      preFence,
      ...Array.from({ length: COIN_SWAP_TAPE_LIMIT - 1 }, (_, index) => ({
        ...preFence,
        cursor: `10:1:${COIN_SWAP_TAPE_LIMIT - index}:0`,
        timestamp_ms: 10_000,
        quote_type: quote,
        quote_amount: "9".repeat(128),
        base_amount: "9".repeat(128),
        usd_value: "9".repeat(128),
      })),
    ];
    coinSnapshot(current.request_id, 11, recent);
    swaps(12, 0, true);
    poolTrade(13, 0, "canonical");
    swaps(13, 0);
    poolTrade(13, 1, "alternate");
    poolTrade(13, 2, "canonical");
    swaps(13, 2);
    swaps(13, 2);
    await watchTape(later, 1, market.coinType);
    // All reports have the same digest. The new writer's alternate is ignored, but an
    // untagged legacy fill from a rolled-back writer still produces a cue.
    poolTrade(14, 0);
    await until(() => cues(first).length >= 3 && cues(second).length >= 3);
    await until(
      () => chart.messages.filter((message) => message.includes("event: market")).length === 5,
    );
    for (const client of [first, second]) {
      assert.deepEqual(
        cues(client).map(({ cursor, source, usd }) => [cursor, source, usd]),
        [
          ["13:1:0:0", "coin_swap", null],
          ["13:1:2:0", "coin_swap", null],
          ["14:1:0:0", undefined, "12"],
        ],
      );
      assert.equal(cues(client)[0]?.quote_type, suiPoolQuote().coinType);
    }
    assert.equal(
      cues(chart).length,
      0,
      "the coin activity does not replace the chart's pool frames",
    );
    assert.ok(
      chart.messages.some((message) => message.includes('"coin_swap_alternate":true')),
      "the alternate still reaches the chart with its original cursor",
    );
    await until(() => tape(detail).length === 6 && tape(later).length === 4);
    for (const home of [first, second, chart]) {
      assert.deepEqual(tape(home), []);
    }
    assert.deepEqual(cues(detail), []);
    assert.deepEqual(
      tape(detail).flatMap((frame) => (frame.kind === "snapshot" ? frame.swaps : [])),
      recent,
    );
    assert.deepEqual(
      tape(detail)
        .filter((frame) => frame.kind === "snapshot")
        .map(({ part, last }) => [part, last]),
      [
        [0, false],
        [1, false],
        [2, false],
        [3, true],
      ],
    );
    assert.deepEqual(
      tape(detail).flatMap((frame) => (frame.kind === "swap" ? [frame.swap.cursor] : [])),
      ["13:1:0:0", "13:1:2:0"],
    );
    assert.deepEqual(
      tape(later)
        .flatMap((frame) => (frame.kind === "snapshot" ? frame.swaps.slice(0, 6) : []))
        .slice(0, 3)
        .map(({ cursor }) => cursor),
      ["13:1:2:0", "13:1:0:0", "11:1:0:0"],
    );
    assert.deepEqual(
      tape(later)
        .filter((frame) => frame.kind === "snapshot")
        .map(({ checkpoint, complete_checkpoint }) => [checkpoint, complete_checkpoint]),
      [
        [13, 11],
        [13, 11],
        [13, 11],
        [13, 11],
      ],
      "a late join can see the live tail without claiming its whole checkpoint",
    );
    assert.equal(
      subscriptions().length,
      2,
      "both detail tabs use the same upstream coin topic as Home",
    );
    await watchTape(detail, 2, null);
    swaps(15, 0);
    await until(() =>
      tape(later).some((frame) => frame.kind === "swap" && frame.swap.cursor === "15:1:0:0"),
    );
    assert.equal(tape(detail).length, 6, "leaving a detail drops its coin tape");
    receive({ type: "pong", market_checkpoint: 16, coin_swap_coverage: null });
    await until(() => tape(later).at(-1)?.kind === "unavailable");
    assert.equal(
      later.ws.readyState,
      WebSocket.OPEN,
      "a writer that no longer reports swaps does not disrupt the chart socket",
    );
  } finally {
    server.stop(true);
  }
});

test("an open whose pools stopped fitting while Redis answered closes busy and holds nothing", async () => {
  const shared = store();
  let admit!: () => void;
  shared.admitting = new Promise((resolve) => {
    admit = resolve;
  });
  const { live, server, subs, open, room } = harness(undefined, false, shared);
  try {
    const client = open(`pool=${pool(1)}&price_coin=${coin(1)}`);
    // Room at the first check; the tables fill while Redis answers.
    await until(() => live.stats().addresses === 1);
    room.fits = false;
    admit();
    assert.equal((await client.closed).code, LIVE_CLOSE.busy);
    assert.equal(subs.length, 0, "never subscribed");
    await until(() => live.stats().addresses === 0 && live.stats().sockets === 0);
  } finally {
    server.stop(true);
  }
});

test("a set past the per-IP pools is refused after its removals; a full process says busy", async () => {
  const { live, server, subs, open, room } = harness();
  try {
    // Admitted one at a time, so subs[i] is client i. Two sockets hold all but two of the address's
    // distinct pools, leaving two of the minute's added pools for the swaps below.
    const half = LIVE_SOCKET.perIp.pools / 2;
    const pools = (from: number, length = half) =>
      Array.from({ length }, (_, i) => `pool=${pool(from + i)}`).join("&");
    const one = open(pools(1));
    await admitted(one);
    const two = open(pools(half + 1, half - 2));
    await admitted(two);
    const three = open(`activity=true&price_coin=${coin(1)}`);
    await admitted(three);
    const past = LIVE_SOCKET.perIp.pools + 1;
    const refused = await set(three, 1, [pool(past), pool(past + 1), pool(past + 2)]);
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "per_ip");
    assert.equal(refused.retry_ms, 60_000);
    assert.deepEqual(
      refused.held,
      { pools: [], price_coins: [], presale: null },
      "the coin removal applied",
    );
    assert.deepEqual(subs[2]!.sets, [{ pools: [], priceCoins: [], presale: null }]);
    assert.equal(one.ws.readyState, WebSocket.OPEN);
    assert.equal(subs[0]!.sets.length, 0, "other sockets keep their pools");

    // A swap at the per-IP cap is fine: removals come first.
    assert.equal((await set(two, 1, [pool(half + 1), pool(past)])).ok, true);
    assert.deepEqual(subs[1]!.sets.at(-1), {
      pools: [pool(half + 1), pool(past)],
      priceCoins: [],
      presale: null,
    });

    room.fits = false;
    const busy = await set(two, 2, [pool(half + 1), pool(past + 1)]);
    assert.deepEqual(
      { ok: busy.ok, reason: busy.reason, retry_ms: busy.retry_ms, held: busy.held.pools },
      { ok: false, reason: "busy", retry_ms: 5_000, held: [pool(half + 1)] },
    );
    for (const client of [one, two, three]) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0 && live.stats().sockets === 0);
  } finally {
    server.stop(true);
  }
});

test("one address adds at most 144 pools a minute; one socket sends at most 10 sets a minute, then one refusal", async () => {
  const { live, server, open } = harness();
  try {
    const [one, two, three] = [open("activity=true"), open("activity=true"), open("activity=true")];
    for (const client of [one, two, three]) {
      await admitted(client);
    }
    for (let i = 1; i <= LIVE_SOCKET.setsPerMinute; i++) {
      assert.equal((await set(one, i, [pool(10 + 2 * i), pool(11 + 2 * i)])).ok, true);
    }
    const rate = await set(one, 11, []);
    assert.equal(rate.reason, "rate");
    assert.ok(rate.retry_ms! > 0 && rate.retry_ms! <= 60_000);
    assert.equal(rate.held.pools.length, 2, "a rate refusal changes nothing");
    sendSet(one, 12, []);
    assert.equal((await one.closed).code, LIVE_CLOSE.message, "a second set over the rate closes");
    // 20 so far; five full sets make it 140.
    for (let i = 1; i <= 5; i++) {
      assert.equal((await set(two, i, rowsOf(100 * i, 24))).ok, true);
    }
    assert.equal((await set(three, 1, rowsOf(600, 4))).ok, true, "the 144th added pool");
    const churn = await set(three, 2, [pool(699)]);
    assert.equal(churn.reason, "churn", "the 145th");
    assert.ok(churn.retry_ms! > 0 && churn.retry_ms! <= 60_000);
    assert.deepEqual(churn.held.pools, [], "its removal applied");
    for (const client of [one, two, three]) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
    const again = open("activity=true");
    await admitted(again);
    assert.equal(
      (await set(again, 1, [pool(400)])).reason,
      "churn",
      "closing every socket does not reset the window",
    );
    again.ws.close();
    await until(() => live.stats().addresses === 0);

    const trackedCoin = trackedPoolCoins()[0]!.coinType;
    const watcher = open(`activity=true&price_coin=${trackedCoin}`);
    await admitted(watcher);
    watcher.ws.send(
      JSON.stringify({
        op: "set",
        seq: 1,
        pools: [],
        price_coins: [trackedCoin],
        presale: null,
        trade_cues: true,
      }),
    );
    await until(() => answers(watcher).length === 1);
    const cueChurn = answers(watcher)[0]!;
    assert.equal(cueChurn.reason, "churn", "a tracked cue join also costs an upstream snapshot");
    assert.deepEqual(cueChurn.held, { pools: [], price_coins: [trackedCoin], presale: null });
    watcher.ws.close();
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

test("a first minute on Home, Trending, Home again and eight coin pages in a second tab is never refused", async () => {
  const { live, server, open } = harness();
  const coins = trackedPoolCoins().map(({ coinType }) => coinType);
  const [launches, trending] = [coins.slice(0, 6), coins.slice(6, 12)];
  try {
    const [home, pages] = [open("activity=true"), open("activity=true")];
    await admitted(home);
    await admitted(pages);
    const boards = [
      [rowsOf(1, 16), launches],
      [rowsOf(101, 3), trending],
      [rowsOf(1, 16), launches],
    ] as const;
    for (const [i, [rows, shown]] of boards.entries()) {
      const answer = await set(home, i + 1, rows, shown, { trade_cues: true });
      assert.deepEqual([answer.ok, answer.held.pools], [true, rows], `board ${i + 1}`);
    }
    for (let page = 1; page <= 8; page++) {
      const curveAndVenue = [pool(200 + page), pool(300 + page)];
      const coin = coins.at(-page)!;
      const answer = await set(pages, page, curveAndVenue, [coin], { swap_coin: coin });
      assert.deepEqual([answer.ok, answer.held.pools], [true, curveAndVenue], `coin page ${page}`);
    }
    await closeAndWait(live, home);
    await closeAndWait(live, pages);
  } finally {
    server.stop(true);
  }
});

test("an open's pools share the churn budget; pools the address already holds cost nothing", async () => {
  const { live, server, open } = harness();
  const url = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&");
  try {
    await spendAllBut({ live, open }, 48);
    const first = open(url(1, 24));
    await admitted(first);
    const sameRows = open(url(1, 24));
    await admitted(sameRows);
    const fresh = open(url(101, 24));
    await admitted(fresh);
    fresh.ws.close();
    await until(() => live.stats().sockets === 2);
    assert.equal(
      (await open(url(201, 1)).closed).code,
      LIVE_CLOSE.perIp,
      "one new pool past the minute's budget, with room in the address's share",
    );
    for (const client of [first, sameRows]) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
    assert.equal(
      (await open(url(301, 1)).closed).code,
      LIVE_CLOSE.perIp,
      "closing every socket does not reset the window",
    );
  } finally {
    server.stop(true);
  }
});

test("a reconnect never pays churn or hits a resume cap: set 24, drop twice, and the third open still streams", async () => {
  const { live, server, open } = harness();
  const url = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&");
  const rows = Array.from({ length: 24 }, (_, i) => pool(1 + i));
  try {
    // Other tabs spend the rest of the minute's budget, so any charge on a reconnect would refuse it.
    await spendAllBut({ live, open }, 48);
    const other = open(url(101, 24));
    await admitted(other);
    let tab = open("activity=true");
    await admitted(tab);
    assert.equal((await set(tab, 1, rows)).ok, true, "the budget is spent");
    for (let drop = 1; drop <= 2; drop++) {
      tab.ws.close();
      await until(() => live.stats().sockets === 1);
      // Like the hub, the reconnect resumes every pool that saw a trade.
      tab = open(`${url(1, 24)}&${rows.map((row) => `resume=${row}~${drop}:0:0:0`).join("&")}`);
      await admitted(tab);
      assert.equal(tab.ws.readyState, WebSocket.OPEN, `reconnect ${drop} streams`);
    }
    for (const client of [other, tab]) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

test("a refused open costs no churn", async () => {
  const { live, server, open } = harness();
  const url = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&");
  try {
    await spendAllBut({ live, open }, 48);
    for (const first of [1, 25]) {
      assert.equal((await open(url(first, 24), "junk").closed).code, LIVE_CLOSE.ticket);
    }
    const clients = [open(url(49, 24)), open(url(73, 24))];
    for (const client of clients) {
      await admitted(client);
      assert.equal(client.ws.readyState, WebSocket.OPEN);
    }
    for (const client of clients) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

test("two opens at the edge of the churn budget do not both pass while Redis answers", async () => {
  const shared = store();
  const { live, server, open } = harness(undefined, false, shared);
  const url = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&");
  try {
    // 8 left this minute and 16 pools held, so the address's pool share has room for both opens.
    await spendAllBut({ live, open }, 48);
    const tab = open("activity=true");
    await admitted(tab);
    const rows = (first: number, count: number) =>
      Array.from({ length: count }, (_, i) => pool(first + i));
    assert.equal((await set(tab, 1, rows(1, 24))).ok, true);
    assert.equal((await set(tab, 2, rows(101, 16))).ok, true);
    let admit!: () => void;
    shared.admitting = new Promise((resolve) => {
      admit = resolve;
    });
    // Each open alone fits in the 8 left, both together do not.
    const first = open(url(201, 8));
    await until(() => live.stats().sockets === 2);
    const second = open(url(301, 8));
    assert.equal((await second.closed).code, LIVE_CLOSE.perIp, "the first open's 8 are reserved");
    admit();
    shared.admitting = undefined;
    await admitted(first);
    assert.equal(first.ws.readyState, WebSocket.OPEN);
    for (const client of [tab, first]) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

test("parallel opens of the same new pools reserve them once, and all stream", async () => {
  const shared = store();
  const { live, server, open } = harness(undefined, false, shared);
  const url = Array.from({ length: 24 }, (_, i) => `pool=${pool(1 + i)}`).join("&");
  try {
    let admit!: () => void;
    shared.admitting = new Promise((resolve) => {
      admit = resolve;
    });
    // Three Home tabs with the same rows, all waiting on Redis at once.
    const tabs: Client[] = [];
    for (let i = 1; i <= 3; i++) {
      tabs.push(open(url));
      await until(() => live.stats().sockets === i);
    }
    admit();
    shared.admitting = undefined;
    for (const tab of tabs) {
      await admitted(tab);
      assert.equal(tab.ws.readyState, WebSocket.OPEN);
    }
    for (const tab of tabs) {
      tab.ws.close();
    }
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

test("a pool paid for first, then three parallel opens of the same new rows: all stream", async () => {
  const shared = store();
  const { live, server, open } = harness(undefined, false, shared);
  const url = Array.from({ length: 24 }, (_, i) => `pool=${pool(1 + i)}`).join("&");
  try {
    const first = open(`pool=${pool(100)}`);
    await admitted(first);
    let admit!: () => void;
    shared.admitting = new Promise((resolve) => {
      admit = resolve;
    });
    const tabs: Client[] = [];
    for (let i = 1; i <= 3; i++) {
      tabs.push(open(url));
      await until(() => live.stats().sockets === 1 + i);
    }
    admit();
    shared.admitting = undefined;
    for (const tab of tabs) {
      await admitted(tab);
      assert.match(
        tab.messages[0]!,
        /^event: status/,
        "streamed rows are paid once, not again as pending",
      );
    }
    assert.equal(live.stats().pending, 0);
    for (const client of [first, ...tabs]) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

const rowsUrl = (first: number, count: number) =>
  Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&");
const rowsOf = (first: number, count: number) =>
  Array.from({ length: count }, (_, i) => pool(first + i));
/** Pays for new pools until the address has `left` in its minute, on a tab that leaves again. */
const spendAllBut = async (
  { live, open }: Pick<ReturnType<typeof harness>, "live" | "open">,
  left: number,
) => {
  const tab = open("activity=true");
  await admitted(tab);
  const total = LIVE_SOCKET.perIp.addedPoolsPerMinute - left;
  for (let paid = 0, seq = 1; paid < total; paid += 24, seq++) {
    const count = Math.min(24, total - paid);
    assert.equal((await set(tab, seq, rowsOf(10_001 + paid, count))).ok, true);
  }
  await closeAndWait(live, tab);
};

/** A churn clock the test moves by hand. */
const fakeClock = () => {
  const clock = { at: 1_000_000_000, now: () => clock.at };
  return clock;
};
const closeAndWait = async (live: { stats(): { sockets: number } }, client: Client) => {
  const sockets = live.stats().sockets;
  client.ws.close();
  await until(() => live.stats().sockets === sockets - 1);
};

test("a socket cycling one pool pays again once its paid stamp is a minute old", async () => {
  const clock = fakeClock();
  const { live, server, open } = harness(
    undefined,
    false,
    store(),
    [DEV],
    undefined,
    undefined,
    undefined,
    clock.now,
  );
  const P = `pool=${pool(1)}`;
  try {
    let tab = open(P);
    await admitted(tab);
    clock.at += 10_000;
    await closeAndWait(live, tab);
    // Free rejoins inside the minute after the paid close; their closes write no stamp.
    for (const at of [11_000, 60_000]) {
      clock.at = 1_000_000_000 + at;
      tab = open(P);
      await admitted(tab);
      assert.match(tab.messages[0]!, /^event: status/);
      clock.at += 15_000;
      await closeAndWait(live, tab);
    }
    // At 76 s the paid stamp from 10 s is gone: spend the budget, then the rejoin must pay and is refused.
    clock.at = 1_000_000_000 + 76_000;
    await spendAllBut({ live, open }, 48);
    const spender = open(rowsUrl(101, 24));
    await admitted(spender);
    assert.equal((await set(spender, 1, rowsOf(201, 24))).ok, true, "the budget is spent");
    const again = open(P);
    await admitted(again);
    assert.match(
      again.messages[0]!,
      new RegExp(`^event: close\ndata: {"code":${LIVE_CLOSE.perIp}}`),
      "a free rejoin never renews the stamp",
    );
    await closeAndWait(live, spender);
  } finally {
    server.stop(true);
  }
});

test("a set gets no let-go window: flipping between two rows pays every re-add", async () => {
  const { live, server, open } = harness();
  try {
    await spendAllBut({ live, open }, 48);
    const tab = open(rowsUrl(1, 24));
    await admitted(tab);
    assert.equal((await set(tab, 1, rowsOf(101, 24))).ok, true, "the budget is spent");
    const flip = await set(tab, 2, rowsOf(1, 24));
    assert.equal(flip.reason, "churn", "the re-add pays, past the budget");
    await closeAndWait(live, tab);
  } finally {
    server.stop(true);
  }
});

test("reconnects inside the minute after a paid close are free; the next one after it pays", async () => {
  const clock = fakeClock();
  const { live, server, open } = harness(
    undefined,
    false,
    store(),
    [DEV],
    undefined,
    undefined,
    undefined,
    clock.now,
  );
  try {
    await spendAllBut({ live, open }, 48);
    let tab = open(rowsUrl(1, 24));
    await admitted(tab);
    clock.at += 5_000;
    await closeAndWait(live, tab);
    for (let reconnect = 1; reconnect <= 3; reconnect++) {
      clock.at += 10_000;
      tab = open(rowsUrl(1, 24));
      await admitted(tab);
      assert.match(tab.messages[0]!, /^event: status/, `reconnect ${reconnect} streams`);
      clock.at += 5_000;
      await closeAndWait(live, tab);
    }
    // Still inside that minute: the budget left is 24, so the reconnects paid nothing.
    const other = open(rowsUrl(101, 24));
    await admitted(other);
    assert.match(other.messages[0]!, /^event: status/);
    // 66 s after the paid close: the rows pay again, and fit because the first payment expired.
    clock.at = 1_000_000_000 + 71_000;
    await spendAllBut({ live, open }, 48);
    tab = open(rowsUrl(1, 24));
    await admitted(tab);
    assert.match(tab.messages[0]!, /^event: status/, "charged, not refused");
    assert.equal((await set(other, 1, rowsOf(201, 1))).reason, "churn", "the budget is full again");
    await closeAndWait(live, tab);
    await closeAndWait(live, other);
  } finally {
    server.stop(true);
  }
});

test("a set re-adding cue pools and a tape a sibling socket streams pays nothing for them", async () => {
  const { live, server, open } = harness();
  const trackedCoin = trackedPoolCoins()[0]!.coinType;
  const tape = trackedPoolCoins().find((indexed) => indexed.coinType !== trackedCoin)!.coinType;
  const watch = (client: Client, seq: number, pools: string[] = []) => {
    client.ws.send(
      JSON.stringify({
        op: "set",
        seq,
        pools,
        price_coins: [trackedCoin],
        presale: null,
        trade_cues: true,
        swap_coin: tape,
      }),
    );
    return until(() => answers(client).length === seq).then(() => answers(client)[seq - 1]!);
  };
  try {
    await spendAllBut({ live, open }, 48);
    const first = open(`activity=true&price_coin=${trackedCoin}`);
    await admitted(first);
    assert.equal((await watch(first, 1)).ok, true);
    // Its cue pools and both tapes are paid; spend the rest of the budget on rows.
    const topics =
      trackedCuePools([trackedCoin], true).length +
      trackedSwapCoins([trackedCoin], { tradeCues: true, swapCoin: tape }).length;
    const rows = open(rowsUrl(1, 24));
    await admitted(rows);
    const more = open(rowsUrl(101, 24 - topics));
    await admitted(more);
    const second = open(`activity=true&price_coin=${trackedCoin}`);
    await admitted(second);
    assert.equal((await watch(second, 1)).ok, true, "the sibling streams every cue pool and tape");
    assert.equal(
      (await watch(second, 2, [pool(400)])).reason,
      "churn",
      "a topic no socket holds still pays",
    );
    for (const client of [first, rows, more, second]) {
      await closeAndWait(live, client);
    }
  } finally {
    server.stop(true);
  }
});

test("a paid cue pool gets the reconnect minute when its socket closes", async () => {
  const clock = fakeClock();
  const { live, server, open } = harness(
    undefined,
    false,
    store(),
    [DEV],
    undefined,
    undefined,
    undefined,
    clock.now,
  );
  const trackedCoin = trackedPoolCoins()[0]!.coinType;
  const cuePools = trackedCuePools([trackedCoin], true);
  const topics = cuePools.length + trackedSwapCoins([trackedCoin], { tradeCues: true }).length;
  try {
    await spendAllBut({ live, open }, 48);
    const watcher = open(`activity=true&price_coin=${trackedCoin}`);
    await admitted(watcher);
    assert.equal(
      (await set(watcher, 1, [], [trackedCoin], { trade_cues: true })).ok,
      true,
      "the cue pools and tape are paid",
    );
    const rows = open(rowsUrl(1, 24));
    await admitted(rows);
    const more = open(rowsUrl(101, 24 - topics));
    await admitted(more);
    clock.at += 5_000;
    await closeAndWait(live, watcher);
    // The budget is spent: the cue pools reopen as rows only because the paid close let them go.
    clock.at += 10_000;
    const back = open(cuePools.map((key) => `pool=${key}`).join("&"));
    await admitted(back);
    assert.match(back.messages[0]!, /^event: status/, "a reconnect inside the minute is free");
    for (const client of [back, rows, more]) {
      await closeAndWait(live, client);
    }
  } finally {
    server.stop(true);
  }
});

test("an open closed while Redis answers frees its churn reservation at once", async () => {
  const shared = store();
  const { live, server, open } = harness(undefined, false, shared);
  try {
    await spendAllBut({ live, open }, 48);
    const paid = open(rowsUrl(1, 24));
    await admitted(paid);
    shared.claims = [];
    const waiting = open(rowsUrl(101, 24));
    await until(() => shared.claims!.length === 1);
    waiting.ws.close();
    await until(() => live.stats().sockets === 1);
    const next = open(rowsUrl(201, 24));
    await until(() => shared.claims!.length === 2 || next.messages.length > 0);
    assert.equal(next.messages.length, 0, "the closed open's 24 are no longer reserved");
    shared.claims[1]!();
    await admitted(next);
    assert.match(next.messages[0]!, /^event: status/);
    shared.claims[0]!();
    await closeAndWait(live, next);
    await closeAndWait(live, paid);
    await until(() => live.stats().pending === 0 && live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

/** Seeded random numbers, so a failing run can be replayed. */
const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
const union = (...sets: Iterable<string>[]) => new Set(sets.flatMap((items) => [...items]));
type Tab = {
  client: Client;
  pools: string[];
  /** The coin whose trade cues the socket follows: its cue pools and tape are topics too. */
  cue?: string;
  /** What the open would have paid for when it reached Redis: its reservation while it waits. */
  reserved: string[];
  paid: Set<string>;
  sets: number[];
};
/** The code the server's last frame names before it closes the socket. */
const shutCode = (tab: Tab): number | undefined => {
  const frame = tab.client.messages.find((message) => message.startsWith("event: close\n"));
  return frame && JSON.parse(frame.slice("event: close\ndata: ".length)).code;
};
const MINUTE = 60_000;
const CUE_COINS = trackedPoolCoins()
  .slice(0, 3)
  .map(({ coinType }) => coinType);
/** Rows and cue pools: what a paid stamp covers. */
const creditOf = (tab: Pick<Tab, "pools" | "cue">) =>
  union(tab.pools, tab.cue ? trackedCuePools([tab.cue], true) : []);
/** Every upstream topic the socket holds: rows, cue pools and tapes. */
const topicsOf = (tab: Pick<Tab, "pools" | "cue">) =>
  union(
    creditOf(tab),
    tab.cue
      ? trackedSwapCoins([tab.cue], { tradeCues: true }).map((coin) => `coin_swaps:${coin}`)
      : [],
  );

/**
 * One address on its own instance and Redis, driven at random on a fake clock over several minutes,
 * checked against a plain model of the rule:
 * - nobody pays for a topic (row, cue pool or tape) a streaming socket of the address holds now;
 * - an open also does not pay for a pool a paying socket let go of within the last minute; a socket
 *   lets go of a row or cue pool once it holds it as neither;
 * - a `set` pays for every other added pool, re-adds included;
 * - a request is refused when payments this minute, plus the distinct pools it and the opens
 *   waiting on Redis would still pay for (each open counting what it reserved), pass the budget.
 * All but 48 of the first minute's budget is spent before the first step, so runs reach its end.
 */
class ChurnRun {
  readonly random: () => number;
  readonly clock = fakeClock();
  readonly shared = store();
  readonly claims: (() => void)[] = [];
  readonly harness: ReturnType<typeof harness>;
  /** When the address paid for each pool, one entry per payment. */
  readonly payments: number[] = [];
  /** When a socket that paid for a pool let it go. */
  readonly stamps = new Map<string, number>();
  /** Opens waiting on Redis, in the order their claims queued. */
  readonly waiting: Tab[] = [];
  readonly streaming: Tab[] = [];
  readonly closedPools: string[][] = [];

  constructor(
    readonly seed: number,
    readonly run: number,
  ) {
    this.random = mulberry32(seed + run);
    this.harness = harness(
      undefined,
      false,
      this.shared,
      [DEV],
      undefined,
      undefined,
      undefined,
      this.clock.now,
    );
  }

  where(step: string) {
    return `seed ${this.seed} run ${this.run}: ${step}`;
  }
  pick<T>(items: readonly T[]) {
    return items[Math.floor(this.random() * items.length)]!;
  }
  choosePools() {
    const wanted = new Set<string>();
    const size = 1 + Math.floor(this.random() * 24);
    while (wanted.size < size) {
      wanted.add(pool(1 + Math.floor(this.random() * 60)));
    }
    return [...wanted];
  }
  /** Topics no streaming socket holds: what a `set` pays for. */
  unheld(pools: Iterable<string>) {
    const held = union(...this.streaming.map(topicsOf));
    return [...pools].filter((id) => !held.has(id));
  }
  /** What an open pays for: unheld, and not let go of by a paying socket within the minute. */
  openJoins(pools: Iterable<string>) {
    const since = this.clock.at - MINUTE;
    return this.unheld(pools).filter((id) => (this.stamps.get(id) ?? since) <= since);
  }
  overBudget(joins: readonly string[]) {
    const paid = this.payments.filter((at) => at > this.clock.at - MINUTE).length;
    const pending = this.openJoins(union(...this.waiting.map((tab) => tab.reserved)));
    return paid + union(pending, joins).size > LIVE_SOCKET.perIp.addedPoolsPerMinute;
  }
  crowded(wanted: readonly string[]) {
    const held = union(...[...this.waiting, ...this.streaming].map((tab) => tab.pools));
    return union(held, wanted).size > LIVE_SOCKET.perIp.pools;
  }
  pay(tab: Tab, joins: readonly string[]) {
    this.payments.push(...joins.map(() => this.clock.at));
    const credit = creditOf(tab);
    for (const id of joins) {
      if (credit.has(id)) {
        tab.paid.add(id);
      }
    }
  }
  letGo(tab: Tab, pools: Iterable<string>) {
    for (const id of pools) {
      if (tab.paid.delete(id)) {
        this.stamps.set(id, this.clock.at);
      }
    }
  }

  async open() {
    const reconnect = this.closedPools.length > 0 && this.random() < 0.4;
    const pools = reconnect ? this.pick(this.closedPools) : this.choosePools();
    // Redis's per-IP socket and open caps are not under test.
    for (const ids of this.shared.ipSets.values()) {
      ids.clear();
    }
    const tab: Tab = {
      client: this.harness.open(pools.map((id) => `pool=${id}`).join("&")),
      pools,
      reserved: this.openJoins(pools),
      paid: new Set(),
      sets: [],
    };
    const refused = this.crowded(pools) || this.overBudget(tab.reserved);
    const before = this.claims.length;
    await until(() => shutCode(tab) !== undefined || this.claims.length > before);
    assert.equal(shutCode(tab), refused ? LIVE_CLOSE.perIp : undefined, this.where("open"));
    if (!refused) {
      this.waiting.push(tab);
    }
  }
  /** Redis answers the open at `index`; it streams unless the recheck finds the budget gone. */
  async answer(index: number) {
    const tab = this.waiting.splice(index, 1)[0]!;
    const joins = this.openJoins(tab.pools);
    const refused = this.overBudget(joins);
    this.claims.splice(index, 1)[0]!();
    const streams = () =>
      tab.client.messages.some((message) => message.startsWith("event: status"));
    await until(() => shutCode(tab) !== undefined || streams());
    assert.equal(shutCode(tab), refused ? LIVE_CLOSE.perIp : undefined, this.where("claim"));
    if (!refused) {
      this.pay(tab, joins);
      this.streaming.push(tab);
    }
  }
  async close() {
    const tab = this.streaming.splice(Math.floor(this.random() * this.streaming.length), 1)[0]!;
    const sockets = this.harness.live.stats().sockets;
    tab.client.ws.close();
    await until(() => this.harness.live.stats().sockets === sockets - 1);
    const credit = [...creditOf(tab)];
    this.letGo(tab, credit);
    if (credit.length) {
      // Reopened as rows, cue pools included, up to an open's 24.
      this.closedPools.push(credit.slice(0, 24));
    }
  }
  /** A `set` drops what it no longer wants first, so the socket keeps only that if it is refused. */
  async set(tab: Tab) {
    const next =
      this.random() < 0.3 && this.closedPools.length
        ? this.pick(this.closedPools)
        : this.choosePools();
    const cue = this.random() < 0.4 ? this.pick(CUE_COINS) : undefined;
    tab.sets.push(this.clock.at);
    const kept = {
      pools: tab.pools.filter((id) => next.includes(id)),
      ...(cue && cue === tab.cue ? { cue } : {}),
    };
    const keptCredit = creditOf(kept);
    this.letGo(
      tab,
      [...creditOf(tab)].filter((id) => !keptCredit.has(id)),
    );
    tab.pools = kept.pools;
    tab.cue = kept.cue;
    const added = next.filter((id) => !tab.pools.includes(id));
    const keptTopics = topicsOf(kept);
    const joins = this.unheld(
      [...topicsOf({ pools: next, cue })].filter((id) => !keptTopics.has(id)),
    );
    let reason: string | undefined;
    if (this.crowded(added)) {
      reason = "per_ip";
    } else if (this.overBudget(joins)) {
      reason = "churn";
    }
    const answer = await set(
      tab.client,
      tab.sets.length,
      next,
      cue ? [cue] : [],
      cue ? { trade_cues: true } : {},
    );
    assert.equal(answer.reason, reason, this.where("set"));
    if (answer.ok) {
      tab.pools = next;
      tab.cue = cue;
      this.pay(tab, joins);
    }
  }
  async step() {
    const roll = this.random();
    const since = this.clock.at - MINUTE;
    const settable = this.streaming.filter(
      (tab) => tab.sets.filter((at) => at > since).length < LIVE_SOCKET.setsPerMinute,
    );
    if (roll < 0.1) {
      this.clock.at += Math.floor(this.random() * 40_000);
    } else if (roll < 0.45 || (!this.waiting.length && !this.streaming.length)) {
      await this.open();
    } else if (roll < 0.65 && this.waiting.length) {
      await this.answer(Math.floor(this.random() * this.waiting.length));
    } else if (roll < 0.8 && this.streaming.length) {
      await this.close();
    } else if (settable.length) {
      await this.set(this.pick(settable));
    }
    if (!this.waiting.length) {
      assert.equal(this.harness.live.stats().pending, 0, this.where("pending once all settled"));
    }
  }
  async play(steps: number) {
    try {
      const spent = LIVE_SOCKET.perIp.addedPoolsPerMinute - 48;
      await spendAllBut(this.harness, 48);
      this.payments.push(...Array.from({ length: spent }, () => this.clock.at));
      this.shared.claims = this.claims;
      for (let step = 0; step < steps; step++) {
        await this.step();
      }
      while (this.waiting.length) {
        await this.answer(0);
      }
      assert.equal(this.harness.live.stats().pending, 0, this.where("pending at the end"));
    } finally {
      this.harness.server.stop(true);
    }
  }
}

test(
  "churn property: random opens, Redis answers, closes, reconnects, sets and clock moves follow the rule",
  { timeout: 60_000 },
  async () => {
    // Replay a failure with LIVE_CHURN_SEED and LIVE_CHURN_RUNS; run n draws from seed + n.
    const seed = Number(process.env.LIVE_CHURN_SEED ?? 20261202);
    const runs = Number(process.env.LIVE_CHURN_RUNS ?? 300);
    // Runs share nothing, so 25 overlap at a time.
    for (let first = 0; first < runs; first += 25) {
      await Promise.all(
        Array.from({ length: Math.min(25, runs - first) }, (_, i) =>
          new ChurnRun(seed, first + i).play(32),
        ),
      );
    }
  },
);

test("a relay that refuses the subscribe costs no churn", async () => {
  const relay = { refuse: true };
  const { live, server, open } = harness({
    admits: () => true,
    fits: () => true,
    subscribe(_request, sink) {
      if (relay.refuse) {
        return new Response(null, { status: 503 });
      }
      sink.send(new TextEncoder().encode('event: status\ndata: {"state":"connecting"}\n\n'));
      return { stop: () => {}, set: () => {} };
    },
  });
  const url = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&");
  try {
    relay.refuse = false;
    await spendAllBut({ live, open }, 48);
    relay.refuse = true;
    for (const first of [1, 25]) {
      assert.equal((await open(url(first, 24)).closed).code, LIVE_CLOSE.busy);
    }
    relay.refuse = false;
    const clients = [open(url(49, 24)), open(url(73, 24))];
    for (const client of clients) {
      await admitted(client);
      assert.equal(client.ws.readyState, WebSocket.OPEN, "the whole budget is left");
    }
    for (const client of clients) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

test("after the relay closes a socket, its reconnect is free", async () => {
  const { live, server, open, subs } = harness();
  const url = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => `pool=${pool(first + i)}`).join("&");
  try {
    await spendAllBut({ live, open }, 48);
    const other = open(url(101, 24));
    await admitted(other);
    const tab = open(url(1, 24));
    await admitted(tab);
    // The budget is spent; the relay ends the tab's stream (slow, or its own stop).
    subs.at(-1)!.sink.close();
    assert.equal((await tab.closed).code, LIVE_CLOSE.done);
    const again = open(url(1, 24));
    await admitted(again);
    assert.equal(
      again.ws.readyState,
      WebSocket.OPEN,
      "its pools were let go, so the reconnect is free",
    );
    for (const client of [other, again]) {
      client.ws.close();
    }
    await until(() => live.stats().addresses === 0);
  } finally {
    server.stop(true);
  }
});

test("a set during admission closes 1008 and leaves no tables; while draining it is busy", async () => {
  const shared = store();
  let admit!: () => void;
  shared.admitting = new Promise((resolve) => {
    admit = resolve;
  });
  const { live, server, open } = harness(undefined, false, shared, [DEV], 2_000);
  const random = Math.random;
  try {
    const early = open(`pool=${pool(1)}`);
    assert.equal(await early.opened, true);
    sendSet(early, 1, [pool(1), pool(2)]);
    assert.equal((await early.closed).code, LIVE_CLOSE.message);
    admit();
    shared.admitting = undefined;
    await until(() => live.stats().addresses === 0 && live.stats().sockets === 0);
    await until(() =>
      [...shared.ipSets].every(([key, ids]) => !key.includes(":sockets:") || ids.size === 0),
    );

    const client = open(`pool=${pool(1)}`);
    await admitted(client);
    Math.random = () => 0.99;
    const draining = live.drain();
    const answer = await set(client, 2, [pool(1), pool(2)]);
    assert.deepEqual(
      { ok: answer.ok, reason: answer.reason, retry_ms: answer.retry_ms },
      { ok: false, reason: "busy", retry_ms: 5_000 },
    );
    assert.equal((await client.closed).code, LIVE_CLOSE.drain);
    await draining;
  } finally {
    Math.random = random;
    server.stop(true);
  }
});

test("a set naming a coin this server does not list yet streams the rest, and takes the coin once it is listed", async () => {
  const { live, server, open, subs } = harness();
  const added = LISTED_COIN_ROWS.find((row) => row.symbol === "LEAF")!;
  try {
    const client = open("activity=true");
    await admitted(client);
    installCoinCatalog(LISTED_COIN_ROWS.filter((row) => row !== added));
    const refused = await set(client, 1, [pool(1)], [], { swap_coin: added.coin_type });
    assert.deepEqual([refused.ok, refused.reason, refused.retry_ms], [false, "coin", 60_000]);
    assert.deepEqual([refused.held.pools, refused.held.swap_coin], [[pool(1)], undefined]);
    await until(() => subs[0]!.sets.length === 1);
    assert.deepEqual([subs[0]!.sets[0]!.pools, subs[0]!.sets[0]!.swapCoin], [[pool(1)], undefined]);
    installCoinCatalog(LISTED_COIN_ROWS);
    const taken = await set(client, 2, [pool(1)], [], { swap_coin: added.coin_type });
    assert.deepEqual([taken.ok, taken.held.swap_coin], [true, added.coin_type]);
    await closeAndWait(live, client);
  } finally {
    installCoinCatalog(LISTED_COIN_ROWS);
    server.stop(true);
  }
});

const LEAF = LISTED_COIN_ROWS.find((row) => row.symbol === "LEAF")!;
const watchLeaf = (client: Client, seq: number, pools: string[] = []) =>
  set(client, seq, pools, [LEAF.coin_type], { trade_cues: true });
const leafTopics = () => [
  ...trackedCuePools([LEAF.coin_type], true),
  `coin_swaps:${LEAF.coin_type}`,
];

test("a coin listed after its tab asked for it pays for its topics, and a refusal starts none and keeps its price", async () => {
  const { live, server, open, subs } = harness();
  try {
    installCoinCatalog(LISTED_COIN_ROWS.filter((row) => row !== LEAF));
    const tab = open("activity=true");
    await admitted(tab);
    assert.equal((await watchLeaf(tab, 1, [pool(1)])).ok, true);
    installCoinCatalog(LISTED_COIN_ROWS);
    await spendAllBut({ live, open }, leafTopics().length);
    // It also leaves its row, so the relay hears of a change before the check.
    const refused = await watchLeaf(tab, 2);
    assert.deepEqual([refused.reason, refused.held.price_coins], ["churn", [LEAF.coin_type]]);
    assert.deepEqual(subs[0]!.sets.at(-1)!.priceCoins, [LEAF.coin_type]);
    assert.deepEqual([...subs[0]!.only!], [], "none of its topics may start");
    await closeAndWait(live, tab);
  } finally {
    installCoinCatalog(LISTED_COIN_ROWS);
    server.stop(true);
  }
});

test("a coin listed after its tabs asked for it starts once, and the second tab joins it free", async () => {
  const { live, server, open } = harness();
  try {
    installCoinCatalog(LISTED_COIN_ROWS.filter((row) => row !== LEAF));
    const [first, second] = [open("activity=true"), open("activity=true")];
    for (const client of [first, second]) {
      await admitted(client);
    }
    for (const client of [first, second]) {
      assert.equal((await watchLeaf(client, 1)).ok, true);
    }
    installCoinCatalog(LISTED_COIN_ROWS);
    await spendAllBut({ live, open }, leafTopics().length);
    for (const client of [first, second]) {
      assert.equal((await watchLeaf(client, 2)).ok, true);
    }
    assert.equal((await watchLeaf(first, 3, [pool(1)])).reason, "churn", "the minute is spent");
    for (const client of [first, second]) {
      await closeAndWait(live, client);
    }
  } finally {
    installCoinCatalog(LISTED_COIN_ROWS);
    server.stop(true);
  }
});

test("a coin that gets another pool pays for that pool alone", async () => {
  const { live, server, open } = harness();
  try {
    const tab = open("activity=true");
    await admitted(tab);
    assert.equal((await watchLeaf(tab, 1)).ok, true);
    await spendAllBut({ live, open }, leafTopics().length + 1);
    const second = {
      ...LEAF.pools[0]!,
      key: LEAF.pools[0]!.key.replace(/0x.*/, `0x${"7".repeat(64)}`),
      role: "tape" as const,
    };
    installCoinCatalog(
      LISTED_COIN_ROWS.map((row) =>
        row === LEAF ? { ...row, pools: [...row.pools, second] } : row,
      ),
    );
    assert.equal((await watchLeaf(tab, 2)).ok, true, "one place was left");
    assert.equal((await watchLeaf(tab, 3, [pool(1)])).reason, "churn");
    await closeAndWait(live, tab);
  } finally {
    installCoinCatalog(LISTED_COIN_ROWS);
    server.stop(true);
  }
});

test("a coin that leaves the list frees its topics before the relay is asked for room", async () => {
  const { live, server, open, subs, room } = harness();
  try {
    const tab = open("activity=true");
    await admitted(tab);
    assert.equal((await watchLeaf(tab, 1, [pool(1)])).ok, true);
    installCoinCatalog(LISTED_COIN_ROWS.filter((row) => row !== LEAF));
    room.fits = false;
    assert.equal((await watchLeaf(tab, 2, [pool(1), pool(2)])).reason, "busy");
    assert.deepEqual([...subs[0]!.only!], [pool(1)]);
    await closeAndWait(live, tab);
  } finally {
    installCoinCatalog(LISTED_COIN_ROWS);
    server.stop(true);
  }
});

test("bad set frames close 1008", async () => {
  const { server, open } = harness();
  try {
    const frames = [
      { op: "set", seq: 1, pools: [], price_coins: [], presale: null, extra: 1 },
      { op: "set", seq: 1, pools: [], price_coins: [], presale: null, trade_cues: 1 },
      { op: "set", seq: 1, pools: ["not-a-pool"], price_coins: [], presale: null },
      {
        op: "set",
        seq: 1,
        pools: Array.from({ length: MARKET_STREAM_BUDGET.maxPoolsPerClient + 1 }, (_, i) =>
          pool(i + 1),
        ),
        price_coins: [],
        presale: null,
      },
      { op: "set", seq: 1, pools: [pool(1), pool(1)], price_coins: [], presale: null },
      { op: "set", seq: 1, pools: [], price_coins: [], presale: "nope" },
      { op: "set", seq: 1.5, pools: [], price_coins: [], presale: null },
      { op: "set", seq: 1, pools: [], price_coins: [] },
      { op: "set", seq: 1, pools: [`${pool(1)}&pool=${pool(2)}`], price_coins: [], presale: null },
      { op: "set", seq: 1, pools: [[pool(1)]], price_coins: [], presale: null },
      { op: "set", seq: 1, pools: [], price_coins: [], presale: null, home_lanes: ["new", "new"] },
      { op: "set", seq: 1, pools: [], price_coins: [], presale: null, home_lanes: ["hot"] },
      { op: "set", seq: 1, pools: [], price_coins: [], presale: null, home_lanes: "new" },
      { op: "set", seq: 1, pools: [], price_coins: [], presale: null, swap_coin: "not-a-coin" },
    ];
    for (const frame of frames) {
      const client = open(`pool=${pool(1)}`);
      await admitted(client);
      client.ws.send(JSON.stringify(frame));
      assert.equal((await client.closed).code, LIVE_CLOSE.message, JSON.stringify(frame));
    }
  } finally {
    server.stop(true);
  }
});

test("a binary frame or an unknown op closes 1008", async () => {
  const { server, open } = harness();
  try {
    for (const frame of [new Uint8Array([123, 125]), JSON.stringify({ op: "subscribe", t: 1 })]) {
      const client = open(`pool=${pool(1)}`);
      await admitted(client);
      client.ws.send(frame);
      assert.equal((await client.closed).code, LIVE_CLOSE.message, String(frame));
    }
  } finally {
    server.stop(true);
  }
});

const person = (letter: string) => letter.repeat(22);
const appTicket = (who: string) =>
  mintLiveTicket(SECRET, LIVE_APP_ORIGIN, Date.now(), person(who)).ticket;

test("the iPhone app comes in without an Origin, with its own ticket only", async () => {
  const { server, open, subs } = harness();
  try {
    const app = open(`pool=${pool(1)}`, appTicket("a"), null);
    await admitted(app);
    assert.equal(subs.length, 1);
    app.ws.close();
    for (const [ticket, origin] of [
      [mintLiveTicket(SECRET, ORIGIN, Date.now(), person("a")).ticket, null],
      [mintLiveTicket(SECRET, LIVE_APP_ORIGIN).ticket, null],
      [appTicket("a"), ORIGIN],
    ] as const) {
      assert.equal((await open(`pool=${pool(1)}`, ticket, origin).closed).code, LIVE_CLOSE.ticket);
    }
    assert.equal(await open(`pool=${pool(1)}`, appTicket("a"), "null").opened, false);
  } finally {
    server.stop(true);
  }
});

test("phones behind one address each have their own limits, under one for the address", async () => {
  const shared = store();
  const { server, open } = harness(undefined, false, shared);
  try {
    const mine = Array.from({ length: LIVE_SOCKET.perIp.sockets }, () =>
      open("activity=true", appTicket("a"), null),
    );
    await Promise.all(mine.map(admitted));
    assert.equal((await open("activity=true", appTicket("a"), null).closed).code, LIVE_CLOSE.perIp);
    const other = open("activity=true", appTicket("b"), null);
    await admitted(other);
    const tab = open("activity=true");
    await admitted(tab);
    const network = [...shared.ipSets].find(([key]) =>
      key.includes("live-app-network:sockets"),
    )![1];
    assert.equal(network.size, LIVE_SOCKET.perIp.sockets + 1);
    other.ws.close();
    await until(() => network.size === LIVE_SOCKET.perIp.sockets);
    for (let id = network.size; id < LIVE_SOCKET.appNetwork.sockets; id += 1) {
      network.add(String(id));
    }
    assert.equal((await open("activity=true", appTicket("c"), null).closed).code, LIVE_CLOSE.perIp);
  } finally {
    server.stop(true);
  }
});

test("apps that can't come in while Redis is away don't cost a closed one its slot back", async () => {
  const shared = store();
  const { server, open } = harness(undefined, false, shared);
  try {
    const mine = open("activity=true", appTicket("a"), null);
    await admitted(mine);
    shared.down = true;
    mine.ws.close();
    await mine.closed;
    for (let index = 0; index < 600; index += 50) {
      const tries = Array.from({ length: 50 }, (_, place) => {
        const who = String(index + place).padStart(22, "0");
        return open(
          "activity=true",
          mintLiveTicket(SECRET, LIVE_APP_ORIGIN, Date.now(), who).ticket,
          null,
        ).closed;
      });
      assert.ok((await Promise.all(tries)).every(({ code }) => code === LIVE_CLOSE.busy));
    }
    shared.down = false;
    const slots = () =>
      [...shared.ipSets].filter(([key]) => key.includes(":sockets:")).map(([, ids]) => ids.size);
    await until(() => slots().every((size) => size === 0), 6_000);
  } finally {
    server.stop(true);
  }
});

test("apps that leave before Redis answers don't cost a closed one its slot back", async () => {
  const shared = store();
  const { server, open } = harness(undefined, false, shared);
  try {
    const mine = open("activity=true", appTicket("a"), null);
    await admitted(mine);
    const answer = Promise.withResolvers<void>();
    shared.admitting = answer.promise;
    shared.failedRemovals = 1_000;
    mine.ws.close();
    await mine.closed;
    for (let index = 0; index < 600; index += 50) {
      const tries = Array.from({ length: 50 }, (_, place) => {
        const who = String(index + place).padStart(22, "0");
        return open(
          "activity=true",
          mintLiveTicket(SECRET, LIVE_APP_ORIGIN, Date.now(), who).ticket,
          null,
        );
      });
      await Promise.all(tries.map(({ opened }) => opened));
      for (const { ws } of tries) {
        ws.close();
      }
      await Promise.all(tries.map(({ closed }) => closed));
    }
    shared.failedRemovals = 0;
    answer.resolve();
    const slots = () =>
      [...shared.ipSets].filter(([key]) => key.includes(":sockets:")).map(([, ids]) => ids.size);
    await until(() => slots().every((size) => size === 0), 6_000);
  } finally {
    server.stop(true);
  }
});

test("removals whose answers are lost don't push out the ones that follow", async () => {
  const shared = store();
  const { server, open } = harness(undefined, false, shared);
  const crowd = async (round: number) => {
    const held: ReturnType<typeof open>[] = [];
    for (let index = 0; index < 250; index += 50) {
      const some = Array.from({ length: 50 }, (_, place) => {
        const who = String(round * 1_000 + index + place).padStart(22, "0");
        const { ticket } = mintLiveTicket(SECRET, LIVE_APP_ORIGIN, Date.now(), who);
        return open("activity=true", ticket, null);
      });
      await Promise.all(some.map(admitted));
      held.push(...some);
    }
    return held;
  };
  const leave = (held: Awaited<ReturnType<typeof crowd>>) =>
    Promise.all(
      held.map(({ ws, closed }) => {
        ws.close();
        return closed;
      }),
    );
  const slots = (table = ":sockets:") =>
    [...shared.ipSets].filter(([key]) => key.includes(table)).map(([, ids]) => ids.size);
  try {
    shared.loseAnswers = true;
    await leave(await crowd(1));
    await until(() => slots("app-network:sockets:").every((size) => size === 0));
    const next = await crowd(2);
    shared.loseAnswers = false;
    shared.failedRemovals = 1_000;
    await leave(next);
    await Bun.sleep(50);
    shared.failedRemovals = 0;
    await until(() => slots().every((size) => size === 0), 6_000);
  } finally {
    server.stop(true);
  }
});
