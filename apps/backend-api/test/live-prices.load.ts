/**
 * Load check for Home's live prices on the direct socket: each tab follows 20 coins' display prices, and in this
 * worst case every coin moves on every 1 s read, so every tab gets one `prices` frame a second.
 * Not part of the suite. Run: `bun test/live-prices.load.ts <sockets> [seconds] [batch]`.
 * The server runs in a child process, so its CPU and RSS are its own. Latency is from the read to the tab, same host.
 *
 * Optional environment, for sizing one hints process:
 * - `LOAD_POOL_HZ`: each tab also follows 2 of 32 pools, and every pool gets this many lifecycle hints a second.
 * - `LOAD_LANE_HZ` and `LOAD_LANE_BYTES`: every tab also gets one shared Home lane frame of this size this many
 *   times a second, sent like the relay's sink: the same text to each socket, closed once 64 KiB is queued.
 * - `LOAD_SLOW`: this many extra tabs connect over a 1,460-byte MSS and then never read, to fill the per-socket
 *   send queue and the kernel buffer behind it.
 *   Linux only: it loads libc through `bun:ffi`.
 * - `LOAD_CPU_QUOTA` and `LOAD_MEMORY_MAX` (for example `50%` and `512M`): run the server in a systemd
 *   user scope with these limits, like a Render plan, and report the scope's peak memory, socket buffers included.
 */
import { dlopen, FFIType, ptr } from "bun:ffi";
import { readFileSync } from "node:fs";
import type { ServerWebSocket } from "bun";
import { ingressTrust } from "@blast/core/lib/web-security/ingress.ts";
import { mintLiveTicket } from "@blast/core/modules/launchpad-contract/live-ticket.ts";
import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { MarketStreamRelay } from "@blast/server/modules/launchpad-market/stream-relay.ts";
import type { RelaySocket } from "@blast/server/modules/launchpad-market/stream-relay.ts";
import { createLiveSocket, type LiveSocketData } from "../src/transport/live-socket.ts";

const SECRET = "s".repeat(48);
const ORIGIN = "https://blast.fun";
const FINGERPRINT = "a".repeat(64);
const PER_TAB = MARKET_STREAM_BUDGET.maxPriceCoinsPerClient;
// Every Home tab sees about the same first page: 40 coins across the tabs, 20 per tab.
const COINS = Array.from(
  { length: 40 },
  (_, i) => `0x${(i + 1).toString(16).padStart(64, "0")}::coin::COIN`,
);
const POOLS = Array.from(
  { length: 32 },
  (_, i) => `blast_curve:0x${(i + 1).toString(16).padStart(64, "0")}`,
);
const POOL_HZ = Number(process.env.LOAD_POOL_HZ ?? 0);
const SLOW = Number(process.env.LOAD_SLOW ?? 0);
const SLOW_MSS = 1_460;
// Loaded only for stuck tabs, so other runs work without glibc.
const openLibc = () =>
  dlopen("libc.so.6", {
    socket: { args: [FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    setsockopt: {
      args: [FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr, FFIType.u32],
      returns: FFIType.i32,
    },
    connect: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    write: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
    read: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
    close: { args: [FFIType.i32], returns: FFIType.i32 },
  }).symbols;
let libcSymbols: ReturnType<typeof openLibc> | undefined;
const libc = () => (libcSymbols ??= openLibc());
const LANE_HZ = Number(process.env.LOAD_LANE_HZ ?? 0);
const LANE_BYTES = Number(process.env.LOAD_LANE_BYTES ?? 16_384);
const SCOPE = "blast-hints-load";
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
const query = (index: number) => {
  const coins = Array.from({ length: PER_TAB }, (_, i) => COINS[(index + i) % COINS.length]!);
  const pools = POOL_HZ ? [POOLS[index % POOLS.length]!, POOLS[(index + 1) % POOLS.length]!] : [];
  return [
    "activity=true",
    ...coins.map((coin) => `price_coin=${coin}`),
    ...pools.map((pool) => `pool=${pool}`),
  ].join("&");
};
const forwardedFor = (index: number) =>
  `10.${(index >> 16) & 255}.${(index >> 8) & 255}.${index & 255}`;

if (process.argv[2] === "server") {
  let upstream: RelaySocket | undefined;
  let checkpoint = 10;
  const relay = new MarketStreamRelay(
    () => {
      upstream = { onmessage: null, onclose: null, onerror: null, send() {}, close() {} };
      return upstream;
    },
    { network: "mainnet", deployment: FINGERPRINT },
    async (coins) => {
      const now = Date.now();
      return {
        checkpoint: ++checkpoint,
        prices: coins.map((coin_type) => ({ coin_type, usd_price: `${now}`, as_of_ms: now })),
      };
    },
    Number(process.argv[3]),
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
    // Every Redis step admits: the ticket burn and per-address caps are not what this measures.
    redis: { execute: async () => 1 },
  });
  const open = new Set<ServerWebSocket<LiveSocketData>>();
  let slowClosed = 0;
  const server = Bun.serve<LiveSocketData>({
    port: 0,
    hostname: "127.0.0.1",
    websocket: {
      ...live.websocket,
      open(ws) {
        open.add(ws);
        live.websocket.open?.(ws);
      },
      close(ws, code, reason) {
        open.delete(ws);
        live.websocket.close?.(ws, code, reason);
      },
    },
    fetch(request, native) {
      if (new URL(request.url).pathname === "/v1/socket") {
        return live.upgrade(request, native, native.requestIP(request)?.address ?? null);
      }
      if (new URL(request.url).pathname === "/hello") {
        const receive = (frame: unknown) =>
          upstream?.onmessage?.({ data: JSON.stringify(frame) } as never);
        receive({ type: "hello", protocol: 1, provenance: provenance(1) });
        receive({ type: "pong" });
        // The upstream heartbeat: without pongs the relay drops a silent upstream.
        setInterval(() => receive({ type: "pong" }), 1_000);
        if (POOL_HZ) {
          for (const pool of POOLS) {
            receive({ type: "snapshot", topic: `pool:${pool}`, ...envelope(checkpoint) });
          }
          setInterval(() => {
            for (const pool of POOLS) {
              receive({ type: "lifecycle", pool_key: pool, ...envelope(++checkpoint) });
            }
          }, 1_000 / POOL_HZ);
        }
        if (LANE_HZ) {
          const pad = "x".repeat(Math.max(0, LANE_BYTES - 64));
          setInterval(() => {
            // One text per tick for every tab, as a shared lane frame would be.
            const frame = `event: lane\ndata: {"t":${Date.now()},"pad":"${pad}"}\n\n`;
            for (const ws of open) {
              if (
                ws.send(frame) === 0 ||
                ws.getBufferedAmount() > MARKET_STREAM_BUDGET.queueBytesPerClient
              ) {
                slowClosed++;
                open.delete(ws);
                if (process.env.LOAD_TERMINATE) {
                  ws.terminate();
                } else {
                  ws.close(4_008, "slow");
                }
              }
            }
          }, 1_000 / LANE_HZ);
        }
      }
      return Response.json({
        rss: process.memoryUsage().rss,
        cpu: process.cpuUsage(),
        slowClosed,
        ...live.stats(),
      });
    },
  });
  console.log(server.port);
} else {
  const sockets = Number(process.argv[2] ?? 1_000);
  const seconds = Number(process.argv[3] ?? 20);
  const batch = Number(process.argv[4] ?? 50);
  const limits = [
    process.env.LOAD_CPU_QUOTA && `CPUQuota=${process.env.LOAD_CPU_QUOTA}`,
    process.env.LOAD_MEMORY_MAX && `MemoryMax=${process.env.LOAD_MEMORY_MAX}`,
  ].filter((limit): limit is string => Boolean(limit));
  const server = ["bun", import.meta.path, "server", String(sockets + SLOW + 1)];
  const child = Bun.spawn(
    limits.length
      ? [
          "systemd-run",
          "--user",
          "--scope",
          "--quiet",
          `--unit=${SCOPE}-${process.pid}`,
          ...limits.flatMap((limit) => ["-p", limit]),
          ...server,
        ]
      : server,
    { stdout: "pipe", stderr: "inherit" },
  );
  const cgroup = () => {
    if (!limits.length) {
      return undefined;
    }
    const path = `/sys/fs/cgroup/user.slice/user-${process.getuid!()}.slice/user@${process.getuid!()}.service/app.slice/${SCOPE}-${process.pid}.scope`;
    const read = (file: string) => readFileSync(`${path}/${file}`, "utf8");
    try {
      return {
        peak_mib: Math.round(Number(read("memory.peak")) / 2 ** 20),
        current_mib: Math.round(Number(read("memory.current")) / 2 ** 20),
        sock_mib: Math.round(Number(/^sock (\d+)/m.exec(read("memory.stat"))?.[1] ?? 0) / 2 ** 20),
        oom_kills: Number(/^oom_kill (\d+)/m.exec(read("memory.events"))?.[1] ?? 0),
      };
    } catch {
      return "scope gone";
    }
  };
  const port = Number(
    new TextDecoder().decode((await child.stdout.getReader().read()).value).trim(),
  );
  const stats = async (path = "/stats") => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`).catch(() => undefined);
    if (!response) {
      // Under LOAD_MEMORY_MAX a dead server is usually the scope's OOM killer: SIGKILL.
      await Promise.race([child.exited, Bun.sleep(1_000)]);
      console.error(
        `server gone (${child.signalCode ?? child.exitCode ?? "no exit yet"})`,
        cgroup(),
      );
      process.exit(1);
    }
    return response.json() as Promise<{
      rss: number;
      cpu: { user: number; system: number };
      sockets: number;
      slowClosed: number;
    }>;
  };
  let frames = 0;
  let received = 0;
  let lanes = 0;
  let measuring = false;
  // A tab that stops reading: a raw socket whose MSS is clamped to an internet path's 1,460 bytes before connect
  // (loopback's 64 KiB segments would inflate the server's send buffer), its upgrade written by hand, then never read.
  const slow = (index: number) => {
    const fd = libc().socket(2, 1, 0);
    const address = new Uint8Array(16);
    new DataView(address.buffer).setUint16(0, 2, true);
    new DataView(address.buffer).setUint16(2, port, false);
    address.set([127, 0, 0, 1], 4);
    const upgrade = Buffer.from(
      [
        `GET /v1/socket?${query(index)} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64")}`,
        "Sec-WebSocket-Version: 13",
        `Sec-WebSocket-Protocol: blast-live.v1, blast-ticket.${mintLiveTicket(SECRET, ORIGIN).ticket}`,
        `Origin: ${ORIGIN}`,
        `X-Forwarded-For: ${forwardedFor(index)}`,
        "",
        "",
      ].join("\r\n"),
    );
    const reply = new Uint8Array(512);
    if (
      fd < 0 ||
      libc().setsockopt(fd, 6, 2, ptr(new Int32Array([SLOW_MSS])), 4) !== 0 ||
      libc().connect(fd, ptr(address), 16) !== 0 ||
      Number(libc().write(fd, ptr(upgrade), upgrade.length)) !== upgrade.length ||
      Number(libc().read(fd, ptr(reply), reply.length)) <= 0 ||
      !Buffer.from(reply).toString("latin1").startsWith("HTTP/1.1 101")
    ) {
      throw new Error(`slow socket ${index} refused`);
    }
    return fd;
  };
  const lag: number[] = [];
  const open = (index: number) =>
    new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/socket?${query(index)}`, {
        headers: { Origin: ORIGIN, "X-Forwarded-For": forwardedFor(index) },
        protocols: ["blast-live.v1", `blast-ticket.${mintLiveTicket(SECRET, ORIGIN).ticket}`],
      } as unknown as string[]);
      ws.onmessage = (event) => {
        if (!measuring) {
          return;
        }
        received++;
        if (LANE_HZ) {
          const text = String(event.data);
          if (text.startsWith("event: lane\n")) {
            lanes++;
            if (lanes % 50 === 0) {
              lag.push(Date.now() - Number(/"t":(\d+)/.exec(text.slice(0, 64))?.[1]));
            }
            return;
          }
        }
        // The socket carries the stream's event framing: `event: prices` then `data: <json>`.
        const text = String(event.data);
        if (!text.startsWith("event: prices\n")) {
          return;
        }
        const frame = JSON.parse(text.slice(text.indexOf("data: ") + 6)) as {
          prices: { as_of_ms: number }[];
        };
        const first = frame.prices[0];
        if (!first) {
          return;
        }
        frames++;
        if (frames % 10 === 0) {
          lag.push(Date.now() - first.as_of_ms);
        }
      };
      ws.onopen = () => resolve(ws);
      ws.onerror = () => reject(new Error(`socket ${index} failed`));
    });
  const clients: WebSocket[] = [];
  // A failed open or a timeout must not leave the server process behind.
  process.on("exit", () => child.kill());
  process.on("SIGTERM", () => process.exit(143));
  for (let i = 0; i < sockets; i += batch) {
    clients.push(
      ...(await Promise.all(
        Array.from({ length: Math.min(batch, sockets - i) }, (_, j) => open(i + j)),
      )),
    );
  }
  const slowSockets = Array.from({ length: SLOW }, (_, i) => slow(sockets + i));
  console.error(
    `opened ${clients.length} + ${slowSockets.length} slow in ${Math.round(performance.now())} ms`,
  );
  await stats("/hello");
  await Bun.sleep(3_000);
  const before = await stats();
  const started = performance.now();
  measuring = true;
  await Bun.sleep(seconds * 1_000);
  measuring = false;
  const after = await stats();
  const elapsed = (performance.now() - started) / 1_000;
  lag.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      sockets,
      open: after.sockets,
      slow: SLOW,
      pool_hz: POOL_HZ,
      frames_per_s: Math.round(frames / elapsed),
      lane_hz: LANE_HZ,
      lane_bytes: LANE_BYTES,
      lane_frames_per_socket_per_s: Math.round((lanes / elapsed / sockets) * 100) / 100,
      slow_closed: after.slowClosed,
      all_frames_per_socket_per_s: Math.round((received / elapsed / sockets) * 100) / 100,
      frames_per_socket_per_s: Math.round((frames / elapsed / sockets) * 100) / 100,
      server_cpu_pct:
        Math.round(
          ((after.cpu.user + after.cpu.system - before.cpu.user - before.cpu.system) /
            1e6 /
            elapsed) *
            1000,
        ) / 10,
      rss_mib: Math.round(after.rss / 2 ** 20),
      cgroup: cgroup(),
      lag_ms: {
        p50: lag[Math.floor(lag.length / 2)],
        p95: lag[Math.floor(lag.length * 0.95)],
        max: lag.at(-1),
      },
    }),
  );
  for (const ws of clients) {
    ws.close();
  }
  for (const fd of slowSockets) {
    libc().close(fd);
  }
  child.kill();
}
