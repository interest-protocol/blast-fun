import { QSUI, qsuiFeed, buyVideo } from "./qsui.ts";
import { identifyBuyer } from "./buyer.ts";
import { createHash } from "node:crypto";
import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-deployments-sdk";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { createListedCoins, startListedCoins } from "@blast/core/modules/social/coins/listed-coins.ts";
import { createRuntimePool, watcherPoolSettingsFromEnvironment } from "@blast/core/modules/database/pool.ts";
import { databaseEndpoint } from "@blast/core/modules/database/topology.ts";
import { expectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { redactingLog } from "#workers/modules/worker-runtime/log.ts";
import { pollUntilAborted } from "#workers/modules/worker-runtime/poll.ts";
import { animation } from "./animation.ts";
import { send, type Destination } from "./delivery.ts";
import type { Post } from "./events.ts";
import { message } from "./message.ts";
import { finish, prepare, prepareLocks, prune, type Config } from "./queue.ts";

type Environment = Readonly<Record<string, string | undefined>>;

export function telegramSecrets(env: Environment): string[] {
  return [env.TELEGRAM_QSUI_BUY_VIDEO_ID, env.TELEGRAM_QSUI_BOT_TOKEN, env.TELEGRAM_QSUI_CHAT_ID,
    env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_DATABASE_URL, env.TELEGRAM_CHAT_ID,
    env.TELEGRAM_GENERAL_CHAT_ID, env.TELEGRAM_COMMUNITY_CHAT_ID].filter((s): s is string => !!s);
}

type Route = { config: Config; destination?: Destination };

function checkDatabase(url: string, env: Environment) {
  const endpoint = databaseEndpoint("TELEGRAM_DATABASE_URL", url, {});
  const host = env.BLAST_RENDER_POSTGRES_HOST;
  const database = env.BLAST_RENDER_APP_DATABASE;
  if (!endpoint?.login || !endpoint.database) throw new Error("telegram.invalid_database");
  if (host === undefined && database === undefined) {
    if (endpoint.neon && endpoint.pooled) return;
    if (env.BLAST_DEPLOYMENT_TARGET === "local" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.host)) return;
  }
  const options = new URL(url).searchParams;
  if (endpoint.host !== host || !/^dpg-[a-z0-9]+-[a-z]\.virginia-postgres\.render\.com$/.test(host) ||
      endpoint.port !== "5432" || endpoint.database !== database ||
      options.size !== 1 || options.get("sslmode") !== "verify-full") {
    throw new Error("telegram.invalid_database");
  }
}

function liveDestination(env: Environment, feed: Config["feed"]): Destination | undefined {
  if (feed !== "live" && feed !== "qsui-live") return;
  const qsui = qsuiFeed(feed);
  const chat = qsui ? env.TELEGRAM_QSUI_CHAT_ID : env.TELEGRAM_CHAT_ID;
  const token = qsui ? env.TELEGRAM_QSUI_BOT_TOKEN : env.TELEGRAM_BOT_TOKEN;
  const topic = qsui ? env.TELEGRAM_QSUI_THREAD_ID : env.TELEGRAM_THREAD_ID;
  const chatPattern = qsui ? /^-100[0-9]+$/ : /^-[1-9]\d+$/;
  const thread = topic === undefined ? undefined : Number(topic);
  if (qsui && topic !== undefined && !/^[1-9]\d*$/.test(topic)) throw new Error("telegram.invalid_destination");
  if (!chat || !chatPattern.test(chat) || !Number.isSafeInteger(Number(chat)) ||
      !token || !/^\d+:[A-Za-z0-9_-]{30,}$/.test(token) ||
      (thread !== undefined && (!Number.isSafeInteger(thread) || thread <= 0))) {
    throw new Error("telegram.invalid_destination");
  }
  return { chat, token, thread };
}

export function settings(env: Environment): { routes: Route[]; url: string } | undefined {
  const feed = env.TELEGRAM_MODE ?? "off";
  if (feed === "off") return;
  const selection = expectedDeployment(env);
  const stack = BLAST_DEPLOYMENTS.mainnet;
  const url = env.TELEGRAM_DATABASE_URL;
  const qsui = qsuiFeed(feed);
  if (!stack || !url || (feed !== "dry-run" && feed !== "live" && !qsui) || selection?.network !== "mainnet" ||
      selection.deployment !== deploymentFingerprint(stack)) throw new Error("telegram.invalid_configuration");
  checkDatabase(url, env);
  const destination = liveDestination(env, feed);
  const fingerprint = selection.deployment;
  const launchpad = stack.packages.launchpad.originalPackageId;
  function route(name: Config["feed"], target?: Destination): Route {
    const binding = createHash("sha256").update(JSON.stringify([
      fingerprint, target?.chat, target?.thread, target?.token.split(":")[0],
      ...(qsui ? [QSUI.launch, QSUI.coinType] : []),
    ])).digest("hex");
    return { config: { feed: name, fingerprint, binding, logoHost: env.TELEGRAM_LOGO_HOST, launchpad }, destination: target };
  }
  const routes = [route(feed, destination)];
  if (qsui) return { routes, url };
  // Additional groups never inherit the primary topic. Only explicit numeric
  // destinations are allowed, even when the bot joins another group.
  function addGroup(name: "general" | "community", chat: string | undefined, topic?: string) {
    if (!destination) return;
    if (topic !== undefined && (!chat || !/^[1-9]\d*$/.test(topic) || !Number.isSafeInteger(Number(topic)))) {
      throw new Error("telegram.invalid_group_destination");
    }
    if (chat === undefined) return;
    if (!/^-100[0-9]+$/.test(chat) || !Number.isSafeInteger(Number(chat)) ||
        routes.some((entry) => entry.destination?.chat === chat)) throw new Error("telegram.invalid_group_destination");
    routes.push(route(name, { chat, token: destination.token, ...(topic ? { thread: Number(topic) } : {}) }));
  }
  addGroup("general", env.TELEGRAM_GENERAL_CHAT_ID, env.TELEGRAM_GENERAL_THREAD_ID);
  if (feed === "live" && env.TELEGRAM_PUBLIC_TOPIC_ONLY !== undefined) {
    const topic = routes.find(({ config }) => config.feed === "general");
    if (env.TELEGRAM_PUBLIC_TOPIC_ONLY !== "true" || !topic?.destination?.thread) {
      throw new Error("telegram.invalid_public_topic");
    }
    return { routes: [topic], url };
  }
  addGroup("community", env.TELEGRAM_COMMUNITY_CHAT_ID);
  return { routes, url };
}

async function decorate(post: Post, env: Environment, log: (event: string) => void, qsui: boolean) {
  if (env.TELEGRAM_ANIMATIONS !== "off") {
    const clip = buyVideo(post, env.TELEGRAM_MODE, env.TELEGRAM_QSUI_BUY_VIDEO_ID);
    if (clip) return clip;
    try {
      return await animation(post, env.TELEGRAM_LOGO_HOST, qsui);
    } catch {
      log("telegram.animation_unavailable");
    }
  }
  const host = env.TELEGRAM_LOGO_HOST;
  if (!host || post.kind === "trade" || !post.logo) return;
  try {
    const { artwork } = await import("./artwork.ts");
    const photo = await artwork(post, host);
    if (photo) return photo;
  } catch {
    // Metadata, decoder or network failures must not stop announcements.
  }
  log("telegram.artwork_unavailable");
}

async function deliver(posts: Post[], now: number, buyer: string, destination: Destination | undefined,
  env: Environment, log: (event: string) => void) {
  const qsui = qsuiFeed(env.TELEGRAM_MODE ?? "");
  const body = message(posts, now, buyer, qsui);
  if (!destination) return { body, result: { status: "preview" as const } };
  const single = posts.length === 1;
  const media = single && body.text.replace(/<[^>]*>/g, "").length <= 1024
    ? await decorate(posts[0], env, log, qsui) : undefined;
  return { body, result: await send(destination, body, fetch, media) };
}

export async function runTelegram(env: Environment, signal: AbortSignal): Promise<void> {
  const log = redactingLog(telegramSecrets(env), undefined, env);
  const options = settings(env);
  if (!options) return log("telegram.disabled");
  const { routes, url } = options;
  const pool = createRuntimePool(url, { ...watcherPoolSettingsFromEnvironment(env), max: 1 }, "blast-telegram");
  // The QSUI alerts name the coin that was paid. A pass before the list is here fails and runs again, so no alert names it wrong.
  const coins = routes.some(({ config }) => qsuiFeed(config.feed))
    ? startListedCoins(createListedCoins({ database: () => autocommitReader(pool, "telegram", { label: "telegram.listed_coins" }) }))
    : null;
  const passes = routes.map(({ config, destination }) => {
    let nextPrune = 0;
    let nextHeartbeat = 0;
    let due = 0;
    return async () => {
      const now = Date.now();
      if (now < due) return due;
      try {
        const locks = env.TELEGRAM_VESTING === "on" && await prepareLocks(pool, config).catch(() => {
          log("telegram.vesting_unavailable", { mode: config.feed });
          return false;
        });
        const { queued, claim, caughtUp, paused, lag } = await prepare(pool, config, now, locks);
        if (queued || now >= nextHeartbeat) {
          log("telegram.collect", { queued, caughtUp, paused, lag_ms: lag, mode: config.feed });
          nextHeartbeat = now + 60_000;
        }
        if (claim) {
          const buyer = destination && claim.posts.length === 1 ? await identifyBuyer(pool, claim.posts[0]) : "";
          const { body, result } = await deliver(claim.posts, now, buyer, destination, env, log);
          const status = await finish(pool, config.feed, claim, result, Date.now());
          log("telegram.delivery", { mode: config.feed, status, count: claim.posts.length, age_ms: now - claim.posts[0].ms,
            ...(destination ? {} : { preview: body.text }) });
        }
        if (now >= nextPrune) {
          const removed = await prune(pool, config.feed, now);
          nextPrune = now + (removed.rowCount === 5000 ? 2000 : 60_000);
        }
        due = Date.now() + (caughtUp ? 2000 : 100);
      } catch {
        // Keep driver messages, HTTP paths and chat identifiers out of logs.
        log("telegram.pass_failed", { mode: config.feed });
        due = Date.now() + 10_000;
      }
      return due;
    };
  });
  // Serialize rendering on the small worker. Each feed has its own cursor and retry timer.
  try {
    await pollUntilAborted(signal, async () => {
      let next = Infinity;
      for (const pass of passes) {
        if (signal.aborted) break;
        next = Math.min(next, await pass());
      }
      return signal.aborted ? 0 : Math.max(0, next - Date.now());
    });
  } finally {
    coins?.stop();
    await pool.end();
  }
}
