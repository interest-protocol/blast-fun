/**
 * Load check for a rush of presale buyers: what each one is told, and whether anyone else's trade is refused meanwhile.
 * Not part of the suite. From the repository's root, with Docker running and Bun on the path:
 *   bash scripts/with-disposable-postgres.sh bun --preload ./scripts/register-listed-coins.mjs apps/backend-api/test/presale-rush.load.ts [buyers] [seconds]
 * The page's own buy (`runCommit`), the transport, the sponsor and execute routes, the recorder and Postgres are the real ones.
 * Four API servers share the database. Sui, the gas pool and the wallets are stand-ins that take the times in `TAKES`,
 * which are assumptions and not measurements. Nothing leaves this computer.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { quotaNamespace } from "@blast/core/lib/web-security/redis-rate-limits.ts";
import { migrateDatabase } from "@blast/core/modules/database/migrations.ts";
import { createPool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { SOCIAL_WALLET_SESSION_COOKIE } from "@blast/core/modules/social/contracts/wallet-sign-in.ts";
import * as requestWork from "@blast/server/lib/request-work.ts";
import { createPresaleOutcomeRecorder } from "@blast/server/modules/presale/outcomes/recorder.ts";
import { PostgresPresaleOutcomeStore } from "@blast/server/modules/presale/outcomes/repository.ts";
import { settleUnansweredBuys } from "@blast/server/modules/social/commit/settle-unanswered-buys.ts";
import { createPresaleSponsorExecuteRoute } from "@blast/server/modules/sponsor/execute.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import {
  createPresalePlaces,
  presalePlacesOf,
} from "@blast/server/modules/sponsor/presale-places.ts";
import { PostgresSponsorReservations } from "@blast/server/modules/sponsor/reservations.ts";
import { createSponsorSignatureVerifier } from "@blast/server/modules/sponsor/signature.ts";
import { privateBackendRelay } from "@blast/server/private/relay.ts";
import { parseRelayConfig } from "@blast/server/private/relay-config.ts";
import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";

import {
  kindOf,
  PRESALE_ID,
  QUOTE,
  sdkCommit,
} from "../../../packages/core/test/fixtures/modules/sponsor/fixtures.ts";
import {
  fixtureChain,
  fixtureKit,
  harness,
  kindBytes,
  ORIGIN,
} from "../../../packages/server/test/fixtures/modules/sponsor/route-fixtures.ts";
import { createBackendHttp } from "../src/app/server.ts";

type Api = Readonly<{ getAccessToken: () => Promise<null>; fetch: typeof globalThis.fetch }>;
type Page = Readonly<{
  runCommit: (
    deps: Readonly<{
      api: Api;
      signer: Readonly<{
        fee: "sponsored";
        address: string;
        signTransaction: (bytes: Uint8Array) => Promise<string>;
      }>;
      client: () => ClientWithCoreApi;
      onPhase?: (phase: string) => void;
    }>,
    request: Readonly<{ presaleId: string; order: Readonly<{ payWith: "QUOTE"; amount: string }> }>,
  ) => Promise<Readonly<{ status: string; message?: string }>>;
  sendSponsored: (
    api: Api,
    reservationId: string,
    signature: string,
  ) => Promise<Readonly<{ status: string; executed?: string }>>;
}>;
// The page's own code, by its address: this workspace's type check can't read the website's styles.
const page = (file: string) =>
  import(new URL(`../../web/src/components/social/${file}`, import.meta.url).href) as Promise<Page>;
const { runCommit } = await page("commit/commit-flow.ts");
const { sendSponsored } = await page("sponsored-transaction.ts");

const BUYERS = Number(process.argv[2] ?? 1_000);
const WITHIN_MS = Number(process.argv[3] ?? 60) * 1_000;
/** Somebody else's trade that Blast pays for, this often, all through the rush. */
const TRADE_EVERY_MS = 500;
const SERVERS = 4;
const PLACES = presalePlacesOf(64, 12);
/** Assumed times in ms, each half to one and a half times as long. */
const TAKES = {
  read: 150,
  simulation: 250,
  build: 450,
  signature: 800,
  gasPool: 1_500,
  checkpoint: 700,
};

// Always the same rush: before and after a change meet the same buyers.
let seed = 7;
const random = () => {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
/** When somebody was at work for this buyer. The rest of the buyer's time went by in line. */
const works = new AsyncLocalStorage<[from: number, to: number][]>();

async function takes(what: keyof typeof TAKES) {
  const from = performance.now();
  await pause(TAKES[what] * (0.5 + random()));
  works.getStore()?.push([from, performance.now()]);
}

function inLine(from: number, to: number, work: readonly [from: number, to: number][]) {
  let waited = 0;
  let until = from;
  for (const [start, end] of work.toSorted((a, b) => a[0] - b[0])) {
    waited += Math.max(0, start - until);
    until = Math.max(until, end);
  }
  return waited + Math.max(0, to - until);
}

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("Run it through scripts/with-disposable-postgres.sh.");
}
const admin = createPool(databaseUrl, { max: 4 });
await migrateDatabase(admin);

const environment = {
  NEXT_PUBLIC_SITE_URL: ORIGIN,
  BLAST_BACKEND_API_ORIGIN: "https://backend.test",
  BLAST_REDIS_NAMESPACE: "local-presale-rush",
  BLAST_BACKEND_GATEWAY_SECRET: "synthetic-presale-rush-secret-0123456789",
};
const nonces = new Set<string>();
/** When each transaction landed on the stand-in for Sui, and when a node can show it. */
const landed = new Map<string, { sender: string; shownAt: number }>();
let sentTwice = 0;
/** The page listens for what other tabs write. Each buyer here has one. */
Object.assign(globalThis, { window: new EventTarget() });
const wallets = new Map<string, string>();
const refusals = new Map<string, number>();
const count = (what: Map<string, number>, key: string) => what.set(key, (what.get(key) ?? 0) + 1);

function server() {
  const pool = createPool(databaseUrl!, { max: 10 });
  const limiter = new PostgresRateLimitEnforcer({ pool, subjectPepper: "p".repeat(32) });
  const kit = fixtureKit(limiter, undefined, {
    live: async (cookie: string) => {
      const address = wallets.get(cookie);
      return address ? { address } : null;
    },
  });
  const { chain } = fixtureChain();
  const transactions = {
    async effects(digest: string) {
      await takes("read");
      return landed.has(digest) ? { digest, status: "success" as const, gasUsed: 1n } : null;
    },
  };
  const sponsor = harness(
    {
      kit,
      transactions,
      presalePreparations: createPresalePlaces(PLACES.preparations),
      clock: () => new Date(),
      reservations: new PostgresSponsorReservations(pool),
      chain: {
        ...chain,
        async presaleTypes(id) {
          await takes("read");
          return chain.presaleTypes(id);
        },
        async gasContext() {
          await takes("read");
          return chain.gasContext();
        },
        async simulate(bytes) {
          await takes("simulation");
          return chain.simulate(bytes);
        },
      },
    },
    { limiter },
  );
  const recorder = createPresaleOutcomeRecorder({
    store: new PostgresPresaleOutcomeStore(pool),
    async verify({ txDigest }) {
      await takes("read");
      const transaction = landed.get(txDigest);
      if (!transaction || transaction.shownAt > Date.now()) {
        return { status: "refused", reason: "not-checkpointed" };
      }
      return {
        status: "verified",
        senderWallet: transaction.sender,
        completion: {
          status: "completed",
          checkpoint: 1,
          txDigest,
          eventSeq: 0,
          completedAt: new Date().toISOString(),
        },
      };
    },
    embeddedWallet: async () => null,
  });
  const execute = createPresaleSponsorExecuteRoute({
    kit,
    executions: new PostgresSponsorExecutions(pool),
    pool: () => ({
      async execute({ txBytes }) {
        await takes("gasPool");
        const digest = TransactionDataBuilder.getDigestFromBytes(txBytes);
        if (landed.has(digest)) {
          sentTwice++;
        }
        const sender = TransactionDataBuilder.fromBytes(txBytes).sender!;
        landed.set(digest, {
          sender,
          shownAt: Date.now() + TAKES.checkpoint * (0.5 + random()),
        });
        return { status: "executed", effects: { digest, status: "success", gasUsed: 1n } };
      },
    }),
    transactions,
    verifySignature: createSponsorSignatureVerifier(() => {
      throw new Error("These wallets need no node.");
    }),
    outcomes: recorder,
    reserveBackground: requestWork.reserveAfterResponse,
    presaleSends: createPresalePlaces(PLACES.sends),
    limits: limiter,
    failures: new PostgresSponsorReservations(pool),
  });

  const http = createBackendHttp({
    namespace: quotaNamespace(environment.BLAST_REDIS_NAMESPACE, deploymentIdentity(environment)),
    gatewaySecret: environment.BLAST_BACKEND_GATEWAY_SECRET,
    ready: async () => true,
    redis: {
      async execute(args) {
        if (nonces.has(args[1]!)) {
          return null;
        }
        nonces.add(args[1]!);
        return "OK";
      },
    },
    handle: async () => {
      throw new Error("Only signed-in calls are made here.");
    },
    privateApi: {
      siteOrigin: ORIGIN,
      async handle(request, { client }) {
        const path = new URL(request.url).pathname;
        if (path === "/api/social/me/commits") {
          return build(request);
        }
        if (path === "/api/presale/sponsor") {
          return sponsor.route(request, client!);
        }
        if (path.endsWith("/execute")) {
          return execute(request, client!);
        }
        return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
      },
    },
  });
  const pass = () =>
    settleUnansweredBuys({
      pool,
      ask: async () => "unknown" as never,
      record: (buy) => requestWork.trackRequestWork(recorder.recordSponsoredCommit(buy)),
    });
  return { http, pass, close: () => pool.end() };
}

/** Two reads of the sale and the wallet, then the wallet's coins are looked up. */
async function build(request: Request): Promise<Response> {
  const body = (await request.json()) as { amount: string };
  const cookie = /=([^;]+)/.exec(request.headers.get("cookie") ?? "")![1]!;
  const sender = wallets.get(cookie)!;
  await takes("build");
  return Response.json({
    presale_id: PRESALE_ID,
    sender,
    fee: "sponsored",
    route: "open",
    quote_type: QUOTE,
    amount: body.amount,
    transaction_kind_bytes: await commitKind(sender),
  });
}

function commitKind(sender: string): Promise<string> {
  return kindBytes(kindOf(sdkCommit("open", { recipient: sender }), { sender }));
}

const servers = Array.from({ length: SERVERS }, server);
let turn = 0;

/** A visitor's own wallet and network, on the website that passes every call to the next server. */
function visitor(n: number) {
  const keypair = Ed25519Keypair.generate();
  const address = keypair.toSuiAddress();
  const cookie = String(n).padStart(43, "s");
  wallets.set(cookie, address);
  const relay = privateBackendRelay(parseRelayConfig(environment), {
    clientAddress: () => `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`,
    fetch: (input, init) =>
      servers[turn++ % SERVERS]!.http.fetch(new Request(input, init), "127.0.0.1"),
  });
  const fetch = (async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("cookie", `${SOCIAL_WALLET_SESSION_COOKIE}=${cookie}`);
    headers.set("origin", ORIGIN);
    headers.set("sec-fetch-site", "same-origin");
    const answer = await relay(new Request(ORIGIN + path, { ...init, headers }));
    if (!answer.ok && !path.includes("/intents")) {
      const { error } = (await answer.clone().json()) as { error: { code: string } };
      count(refusals, `${path.replace(/[0-9a-f-]{36}/, "{id}")} ${answer.status} ${error.code}`);
    }
    return answer;
  }) as typeof globalThis.fetch;
  return { keypair, address, api: { getAccessToken: async () => null, fetch } };
}

const sui = {
  core: {
    async getTransaction({ digest }: { digest: string }) {
      await takes("read");
      const transaction = landed.get(digest);
      if (!transaction || transaction.shownAt > Date.now()) {
        throw new Error("not found");
      }
      return {
        Transaction: {
          checkpoint: "1",
          effects: { transactionDigest: digest, status: { success: true } },
        },
      };
    },
  },
} as unknown as ClientWithCoreApi;

const told = new Map<string, number>();
const seconds: number[] = [];
const waits: number[] = [];
let toldToWait = 0;
/** A buyer was told something that is not so. */
let toldWrong = 0;

async function buyer(n: number) {
  const { keypair, address, api } = visitor(n);
  await pause(random() * WITHIN_MS);
  const pressed = performance.now();
  const work: [from: number, to: number][] = [];
  let waited = false;
  const result = await works.run(work, () =>
    runCommit(
      {
        api,
        signer: {
          fee: "sponsored",
          address,
          async signTransaction(bytes) {
            await takes("signature");
            return (await keypair.signTransaction(bytes)).signature;
          },
        },
        client: () => sui,
        onPhase: (phase) => {
          waited ||= phase === "waiting";
        },
      },
      { presaleId: PRESALE_ID, order: { payWith: "QUOTE", amount: "1000000" } },
    ),
  );
  if (waited) {
    toldToWait++;
  }
  const bought = [...landed.values()].some((transaction) => transaction.sender === address);
  if (result.status === "sent") {
    const now = performance.now();
    seconds.push((now - pressed) / 1_000);
    waits.push(inLine(pressed, now, work) / 1_000);
  }
  const words = result.message ? `${result.status}: ${result.message}` : result.status;
  count(told, words.replace(/ Reference: .*$/, ""));
  if (
    bought
      ? result.status !== "sent" && result.status !== "pending"
      : result.status === "sent" || result.status === "pending"
  ) {
    toldWrong++;
  }
}

const trades = { ok: 0, refused: 0, slowest: 0 };

/** Another trader's sale: its bytes are ready and signed, so only sending it is asked for. */
async function trade(n: number) {
  const { keypair, address, api } = visitor(100_000 + n);
  const bytes = await tradeBytes(address);
  const { signature } = await keypair.signTransaction(bytes);
  const { rows } = await admin.query<{ id: string }>(
    `INSERT INTO presale_sponsor_reservations (privy_did, sender, intent, gas_budget, expires_at, pool_deadline, state, tx_bytes, digest)
     VALUES ($1, $2, 'trade', 1000, now() + interval '2 minutes', now(), 'reserved', $3, $4) RETURNING id::text AS id`,
    [
      `sui:${address}`,
      address,
      Buffer.from(bytes),
      TransactionDataBuilder.getDigestFromBytes(bytes),
    ],
  );
  const pressed = performance.now();
  const sent = await sendSponsored(api, rows[0]!.id, signature);
  const took = (performance.now() - pressed) / 1_000;
  trades.slowest = Math.max(trades.slowest, took);
  if (sent.status === "executed" && sent.executed === "success") {
    trades.ok++;
  } else {
    trades.refused++;
  }
}

async function tradeBytes(sender: string): Promise<Uint8Array> {
  const kind = bcs.TransactionKind.parse(fromBase64(await commitKind(sender)));
  return bcs.TransactionData.serialize({
    V1: {
      kind,
      sender,
      gasData: { payment: [], owner: sender, price: 750, budget: 1_000_000 },
      expiration: { Epoch: Math.floor(random() * 1e9) },
    },
  }).toBytes();
}

let lag = 0;
let beat = performance.now();
const pulse = setInterval(() => {
  const now = performance.now();
  lag = Math.max(lag, now - beat - 50);
  beat = now;
}, 50);
const passes = setInterval(() => {
  for (const { pass } of servers) {
    void pass().catch((error: unknown) => console.error("The minute's pass failed:", error));
  }
}, 60_000);

const recorded = async () => {
  const { rows } = await admin.query<{ n: number }>(
    "SELECT count(DISTINCT tx_digest)::int AS n FROM presale_outcomes",
  );
  return rows[0]!.n;
};
const revision = execFileSync("git", ["rev-parse", "--short=9", "HEAD"]).toString().trim();
console.log(`${BUYERS} buyers within ${WITHIN_MS / 1_000} s, ${SERVERS} servers, at ${revision}`);

const started = performance.now();
const others = (async () => {
  const all: Promise<void>[] = [];
  for (let n = 0; n * TRADE_EVERY_MS < WITHIN_MS; n++) {
    all.push(trade(n));
    await pause(TRADE_EVERY_MS);
  }
  await Promise.all(all);
})();
await Promise.all([others, ...Array.from({ length: BUYERS }, (_, n) => buyer(n))]);
const took = (performance.now() - started) / 1_000;

const bought = [...landed.keys()].length - trades.ok;
const buysOf = new Map<string, number>();
for (const { sender } of landed.values()) {
  count(buysOf, sender);
}
const boughtTwice = [...buysOf.values()].filter((buys) => buys > 1).length;
const spread = (times: readonly number[]) => {
  const sorted = times.toSorted((a, b) => a - b);
  const at = (share: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]?.toFixed(1) ?? "-";
  return `half within ${at(0.5)} s, 95 of 100 within ${at(0.95)} s, the slowest ${at(1)} s`;
};
console.log(
  `all answered after ${took.toFixed(0)} s; the process stood still for ${lag.toFixed(0)} ms at most`,
);
console.log(
  `bought: ${bought} of ${BUYERS}; sent twice: ${sentTwice}; buyers with two buys: ${boughtTwice}; told something that is not so: ${toldWrong}`,
);
console.log(`press to bought: ${spread(seconds)}`);
console.log(`of that in line: ${spread(waits)}; saw "trying again": ${toldToWait}`);
console.log(
  `other traders: ${trades.ok} sent, ${trades.refused} not, the slowest ${trades.slowest.toFixed(1)} s`,
);
console.log("told:", Object.fromEntries(told));
console.log("refused calls:", Object.fromEntries(refusals));
console.log(`recorded when the last buyer had an answer: ${await recorded()}`);
for (const wait of [70, 60, 60]) {
  if ((await recorded()) >= bought) {
    break;
  }
  await pause(wait * 1_000);
  console.log(`recorded ${wait} s later: ${await recorded()}`);
}

clearInterval(pulse);
clearInterval(passes);
await Promise.all(servers.map((each) => each.http.drain()));
await Promise.all(servers.map((each) => each.close()));
await admin.end();
process.exit(0);
