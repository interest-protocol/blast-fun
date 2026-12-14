/**
 * Load check for the shared Home lane feed: what each tab receives and what the relay spends.
 * Not part of the suite. Run: `bun test/home-lanes.load.ts <sockets> [seconds]`.
 * The server (relay plus live socket, in a child process so its CPU and RSS are its own) holds three
 * lanes of 20 coins with long types; every coin's `coin_stats` changes every 100 ms, the worst case.
 * A quarter of the tabs are phones on one lane; the rest follow all three.
 */
import { ingressTrust } from "@blast/core/lib/web-security/ingress.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { mintLiveTicket } from "@blast/core/modules/launchpad-contract/live-ticket.ts";
import {
  APP_HOME_COLUMNS,
  type AppHomeColumn,
} from "@blast/core/modules/social/contracts/app-home.ts";
import {
  applyHomeLaneFrame,
  EMPTY_HOME_LANE,
  type HomeLaneCoin,
  type HomeLaneFrame,
  type HomeLaneState,
  type HomeLanesSnapshot,
} from "@blast/core/modules/social/contracts/home-lanes.ts";
import type { HomeLaneFeed } from "@blast/server/modules/launchpad-market/home-lanes.ts";
import { MarketStreamRelay } from "@blast/server/modules/launchpad-market/stream-relay.ts";
import type { RelaySocket } from "@blast/server/modules/launchpad-market/stream-relay.ts";
import { createLiveSocket, type LiveSocketData } from "../src/transport/live-socket.ts";

const SECRET = "s".repeat(48);
const ORIGIN = "https://blast.fun";
const FINGERPRINT = "a".repeat(64);
const hex = (n: number) => n.toString(16).padStart(64, "0");
const COINS = 60;
const coinType = (n: number) =>
  `0x${hex(n + 1)}::extremely_long_module_name_for_load::EXTREMELY_LONG_COIN_TYPE_NAME_${n}`;
const poolOf = (n: number) => `blast_curve:0x${hex(n + 1_000)}`;
const provenance = (checkpoint: number) => ({
  network: "mainnet",
  deployment_fingerprint: FINGERPRINT,
  checkpoint,
  timestamp_ms: checkpoint * 1_000,
  observed_ms: checkpoint * 1_000,
  lag_ms: 0,
});
const envelope = (checkpoint: number) => ({
  checkpoint,
  timestamp_ms: checkpoint * 1_000,
  cursor: `${checkpoint}:0:0:0`,
  provenance: provenance(checkpoint),
});
const flows = (seed: number) =>
  Object.fromEntries(
    ["5m", "1h", "6h", "24h"].map((w, i) => [w, [`${1_000 + seed * 7 + i}.25`, 100 + seed + i]]),
  );

function membership(): HomeLanesSnapshot {
  const lane = (from: number) => {
    const coins: HomeLaneCoin[] = Array.from({ length: 20 }, (_, i) => ({
      i,
      coin: coinType(from + i),
      sym: `LONGTICKER${from + i}`.slice(0, 32),
      name: `A long coin name for the load check number ${from + i}`.slice(0, 64),
      icon: `https://images.example-cdn.test/coins/icon-${hex(from + i).slice(0, 40)}.png`,
      dec: 9,
      x: "live",
      venue: "blast_curve",
      tr: true,
      born: 1_700_000_000_000 + from + i,
      pool: poolOf(from + i),
      q: 0,
      cl: "live",
      s: {
        k: 0,
        t: 1_700_000_000_000,
        l: "live",
        m: "123456.78",
        c: 1234,
        h: 321,
        p: 2_500,
        w: flows(from + i) as HomeLaneCoin["s"]["w"],
      },
    }));
    const ids = coins.map((coin) => coin.i);
    return {
      coins,
      order: { "5m": ids, "1h": ids.toReversed(), "6h": ids, "24h": ids.toReversed() },
    };
  };
  return {
    kind: "home_lanes",
    revision: 1,
    clock_ms: 1_700_000_000_000,
    lanes: { new: lane(0), graduating: lane(20), graduated: lane(40) },
  };
}

if (process.argv[2] === "server") {
  // The main stream and Home pools have independent reader sockets.
  const pools = new Map<string, RelaySocket>();
  const receive = (socket: RelaySocket, frame: unknown) =>
    socket.onmessage?.({ data: JSON.stringify(frame) } as never);
  const feed = {
    subscribe: (listener: (snapshot: HomeLanesSnapshot) => void) => listener(membership()),
    stop() {},
  } as unknown as HomeLaneFeed;
  const relay = new MarketStreamRelay(
    () => {
      const upstream: RelaySocket = {
        onmessage: null,
        onclose: null,
        onerror: null,
        close() {
          for (const [topic, owner] of pools) {
            if (owner === upstream) {
              pools.delete(topic);
            }
          }
        },
        // Answers the heartbeat and each pool subscribe (with its snapshot), as the indexer does.
        send(text: string) {
          const message = JSON.parse(text) as { op: string; topics?: string[] };
          if (message.op === "ping") {
            queueMicrotask(() =>
              receive(upstream, { type: "pong", market_checkpoint: checkpoint }),
            );
          }
          if (message.op === "unsubscribe") {
            for (const topic of message.topics ?? []) {
              if (pools.get(topic) === upstream) {
                pools.delete(topic);
              }
            }
          }
          if (message.op === "subscribe") {
            for (const topic of message.topics ?? []) {
              if (topic.startsWith("pool:")) {
                pools.set(topic, upstream);
                queueMicrotask(() =>
                  receive(upstream, { type: "snapshot", topic, ...envelope(checkpoint) }),
                );
              }
            }
          }
        },
      };
      queueMicrotask(() =>
        receive(upstream, { type: "hello", protocol: 1, provenance: provenance(1) }),
      );
      return upstream;
    },
    { network: "mainnet", deployment: FINGERPRINT },
    undefined,
    10_000,
    feed,
  );
  const live = createLiveSocket({
    host: "127.0.0.1",
    siteOrigin: ORIGIN,
    gatewaySecret: SECRET,
    namespace: "load",
    ingress: ingressTrust({
      BLAST_BACKEND_INGRESS_MODE: "trusted-proxy",
      BLAST_BACKEND_TRUSTED_PROXY_CIDRS: "127.0.0.0/24",
    }),
    relay,
    homeLanes: true,
    redis: { execute: async () => 1 },
  });
  let checkpoint = 1_700_000_010;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let cpu = process.cpuUsage();
  let wall = performance.now();
  const server = Bun.serve<LiveSocketData>({
    port: 0,
    hostname: "127.0.0.1",
    websocket: live.websocket,
    fetch(request, native) {
      const path = new URL(request.url).pathname;
      if (path === "/v1/socket") {
        return live.upgrade(request, native, native.requestIP(request)?.address ?? null);
      }
      if (path === "/start") {
        cpu = process.cpuUsage();
        wall = performance.now();
        // Every lane coin's numbers change every 100 ms.
        ticker = setInterval(() => {
          checkpoint++;
          for (let n = 0; n < COINS; n++) {
            const owner = pools.get(`pool:${poolOf(n)}`);
            if (!owner) {
              continue;
            }
            receive(owner, {
              type: "coin_stats",
              coin: coinType(n),
              pool_key: poolOf(n),
              checkpoint,
              timestamp_ms: checkpoint * 1_000,
              cursor: `${checkpoint}:0:${n}:0`,
              provenance: provenance(checkpoint),
              market: {
                market_cap_usd: `${100_000 + checkpoint * 13 + n}.5678`,
                change_24h_bps: String(checkpoint % 900),
              },
              holders: 300 + checkpoint,
              progress_bps: 2_500 + (checkpoint % 1_000),
              windows: Object.fromEntries(
                ["5m", "1h", "6h", "24h"].map((w, i) => [
                  w,
                  {
                    volume_usd: `${checkpoint * 3 + i}.12`,
                    change_bps: String(i + (checkpoint % 50)),
                  },
                ]),
              ),
            });
          }
        }, 100);
      }
      if (path === "/stop") {
        clearInterval(ticker);
      }
      const used = process.cpuUsage(cpu);
      return Response.json({
        rss: process.memoryUsage().rss,
        heap: process.memoryUsage().heapUsed,
        cpu_pct:
          Math.round(((used.user + used.system) / 1_000 / (performance.now() - wall)) * 1_000) / 10,
        ...live.stats(),
      });
    },
  });
  console.log(server.port);
} else {
  const sockets = Number(process.argv[2] ?? 500);
  const seconds = Number(process.argv[3] ?? 20);
  const child = Bun.spawn(["bun", import.meta.path, "server"], {
    stdout: "pipe",
    stderr: "inherit",
  });
  const port = Number(
    new TextDecoder().decode((await child.stdout.getReader().read()).value).trim(),
  );
  const stats = async (path: string) =>
    (await fetch(`http://127.0.0.1:${port}${path}`)).json() as Promise<{
      rss: number;
      heap: number;
      cpu_pct: number;
      sockets: number;
    }>;
  const before = await stats("/stats");
  type Tab = {
    ws: WebSocket;
    phone: boolean;
    lanes: readonly AppHomeColumn[];
    frames: number;
    bytes: number;
    largest: number;
    /** Each lane as the browser would apply it, lanes whose frames broke the sequence, and lanes that sent a delta while measured. */
    state: Map<string, HomeLaneState>;
    checked: Set<string>;
    broken: Set<string>;
    deltas: Set<string>;
  };

  function checkSequences(tab: Tab, text: string) {
    const { lane_seq } = JSON.parse(text.split("data: ")[1]!) as {
      lane_seq?: Record<string, number>;
    };
    for (const lane of tab.lanes) {
      const seq = lane_seq?.[lane];
      if (seq === undefined) {
        continue;
      }
      tab.checked.add(lane);
      if (seq !== tab.state.get(lane)?.view?.seq) {
        tab.broken.add(lane);
      }
    }
  }

  const tabs: Tab[] = [];
  const open = (index: number) =>
    new Promise<void>((resolve, reject) => {
      const ip = `10.${(index >> 16) & 255}.${(index >> 8) & 255}.${index & 255}`;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/socket?activity=true`, {
        headers: { Origin: ORIGIN, "X-Forwarded-For": ip },
        protocols: ["blast-live.v1", `blast-ticket.${mintLiveTicket(SECRET, ORIGIN).ticket}`],
      } as unknown as string[]);
      const phone = index % 4 === 0;
      const tab: Tab = {
        ws,
        phone,
        lanes: phone ? [APP_HOME_COLUMNS[index % 3]!] : APP_HOME_COLUMNS,
        frames: 0,
        bytes: 0,
        largest: 0,
        state: new Map(),
        checked: new Set(),
        broken: new Set(),
        deltas: new Set(),
      };
      tabs.push(tab);
      ws.onmessage = ({ data }) => {
        const text = String(data);
        const lanes = text.split("event: home_lane\n").length - 1;
        if (lanes) {
          for (const part of text.split("event: home_lane\n").slice(1)) {
            const frame = JSON.parse(
              part.slice(part.indexOf("data: ") + 6).split("\n")[0]!,
            ) as HomeLaneFrame;
            // Applied as the browser does: every part in order, same sequence and count, then deltas.
            const next = applyHomeLaneFrame(tab.state.get(frame.lane) ?? EMPTY_HOME_LANE, frame);
            if (!next) {
              tab.broken.add(frame.lane);
            } else {
              tab.state.set(frame.lane, next);
              if (!frame.part) {
                tab.deltas.add(frame.lane);
              }
            }
          }
          tab.frames += lanes;
          tab.bytes += text.length;
          tab.largest = Math.max(tab.largest, text.length);
        } else if (text.startsWith("event: heartbeat\n")) {
          checkSequences(tab, text);
        } else if (text.includes('"type":"hello"')) {
          ws.send(
            JSON.stringify({
              op: "set",
              seq: 1,
              pools: [],
              price_coins: [],
              presale: null,
              home_lanes: tab.lanes,
            }),
          );
        }
      };
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error(`socket ${index} failed`));
    });
  for (let i = 0; i < sockets; i += 50) {
    await Promise.all(Array.from({ length: Math.min(50, sockets - i) }, (_, j) => open(i + j)));
  }
  await Bun.sleep(2_000);
  const joined = tabs.filter((tab) => tab.frames > 0).length;
  for (const tab of tabs) {
    Object.assign(tab, { frames: 0, bytes: 0 });
    tab.deltas.clear();
    tab.checked.clear();
  }
  await stats("/start");
  await Bun.sleep(seconds * 1_000);
  const during = await stats("/stats");
  await stats("/stop");
  // A run where a tab's lane did not arrive whole and in order, or sent no live delta, measures idle
  // sockets: refuse it.
  const missing = tabs.flatMap((tab, index) =>
    tab.lanes.flatMap((lane) => {
      const snapshot = !!tab.state.get(lane)?.view && !tab.broken.has(lane);
      const checked =
        seconds * 1000 < MARKET_STREAM_BUDGET.heartbeatTimeoutMs || tab.checked.has(lane);
      return snapshot && checked && tab.deltas.has(lane)
        ? []
        : [{ tab: index, lane, snapshot, checked, delta: tab.deltas.has(lane) }];
    }),
  );
  const updating = tabs.filter((tab) => tab.lanes.every((lane) => tab.deltas.has(lane))).length;
  if (missing.length || during.sockets < sockets) {
    console.error(
      JSON.stringify({
        error: "not every tab's lanes arrived whole and updated",
        sockets,
        joined,
        open: during.sockets,
        updating,
        missing: missing.slice(0, 50),
        missing_count: missing.length,
      }),
    );
    for (const tab of tabs) {
      tab.ws.close();
    }
    child.kill();
    process.exit(1);
  }
  const per = (phone: boolean) => {
    const group = tabs.filter((tab) => tab.phone === phone);
    const frames = group.reduce((sum, tab) => sum + tab.frames, 0) / group.length / seconds;
    const bytes = group.reduce((sum, tab) => sum + tab.bytes, 0) / group.length / seconds;
    return {
      frames_per_s: Math.round(frames * 10) / 10,
      kib_per_s: Math.round((bytes / 1024) * 10) / 10,
    };
  };
  console.log(
    JSON.stringify({
      sockets,
      joined,
      open: during.sockets,
      updating,
      verified_sequences: tabs.reduce((count, tab) => count + tab.checked.size, 0),
      desktop: per(false),
      phone: per(true),
      largest_frame_bytes: Math.max(...tabs.map((tab) => tab.largest)),
      relay_cpu_pct_of_one_core: during.cpu_pct,
      rss_mib: Math.round(during.rss / 2 ** 20),
      rss_per_socket_kib: Math.round(((during.rss - before.rss) / sockets / 1024) * 10) / 10,
    }),
  );
  for (const tab of tabs) {
    tab.ws.close();
  }
  child.kill();
}
