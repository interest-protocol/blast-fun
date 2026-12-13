import { createHash } from "node:crypto";
import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-deployments-sdk";
import { createRuntimePool, watcherPoolSettingsFromEnvironment } from "@blast/core/modules/database/pool.ts";
import { expectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { redactingLog } from "#workers/modules/worker-runtime/log.ts";
import { pollUntilAborted } from "#workers/modules/worker-runtime/poll.ts";
import { animation } from "./animation.ts";
import { send, type Destination } from "./delivery.ts";
import type { Post } from "./events.ts";
import { message } from "./message.ts";
import { finish, prepare, prune, type Config } from "./queue.ts";

type Environment = Readonly<Record<string, string | undefined>>;

export function telegramSecrets(env: Environment): string[] {
  return [env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_DATABASE_URL, env.TELEGRAM_CHAT_ID].filter((s): s is string => !!s);
}

export function settings(env: Environment): { config: Config; url: string; destination?: Destination } | undefined {
  const feed = env.TELEGRAM_MODE ?? "off";
  if (feed === "off") return;
  const selection = expectedDeployment(env);
  const stack = BLAST_DEPLOYMENTS.mainnet;
  const url = env.TELEGRAM_DATABASE_URL;
  if (!stack || !url || (feed !== "dry-run" && feed !== "live") || selection?.network !== "mainnet" ||
      selection.deployment !== deploymentFingerprint(stack)) throw new Error("telegram.invalid_configuration");
  let destination: Destination | undefined;
  if (feed === "live") {
    const chat = env.TELEGRAM_CHAT_ID;
    const token = env.TELEGRAM_BOT_TOKEN;
    const thread = env.TELEGRAM_THREAD_ID === undefined ? undefined : Number(env.TELEGRAM_THREAD_ID);
    if (!chat || !/^-[1-9]\d+$/.test(chat) || !Number.isSafeInteger(Number(chat)) ||
        !token || !/^\d+:[A-Za-z0-9_-]{30,}$/.test(token) ||
        (thread !== undefined && (!Number.isSafeInteger(thread) || thread <= 0))) throw new Error("telegram.invalid_destination");
    destination = { chat, token, thread };
  }
  const fingerprint = selection.deployment;
  const binding = createHash("sha256").update(JSON.stringify([
    fingerprint, destination?.chat, destination?.thread, destination?.token.split(":")[0],
  ])).digest("hex");
  return { config: { feed, fingerprint, binding, logoHost: env.TELEGRAM_LOGO_HOST, launchpad: stack.packages.launchpad.originalPackageId }, url, destination };
}

async function decorate(post: Post, env: Environment, log: (event: string) => void) {
  if (env.TELEGRAM_ANIMATIONS !== "off") {
    try {
      return await animation(post, env.TELEGRAM_LOGO_HOST);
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

export async function runTelegram(env: Environment, signal: AbortSignal): Promise<void> {
  const log = redactingLog(telegramSecrets(env), undefined, env);
  const options = settings(env);
  if (!options) return log("telegram.disabled");
  const { config, url, destination } = options;
  const pool = createRuntimePool(url, { ...watcherPoolSettingsFromEnvironment(env), max: 1 }, "blast-telegram");
  let nextPrune = 0;
  let nextHeartbeat = 0;
  try {
    await pollUntilAborted(signal, async () => {
      const now = Date.now();
      try {
        const { queued, claim, caughtUp, paused, lag } = await prepare(pool, config, now);
        if (queued || now >= nextHeartbeat) {
          log("telegram.collect", { queued, caughtUp, paused, lag_ms: lag, mode: config.feed });
          nextHeartbeat = now + 60_000;
        }
        if (claim) {
          const body = message(claim.posts, now);
          const single = claim.posts.length === 1 && now - claim.posts[0].ms < 120_000;
          const media = destination && single && body.text.replace(/<[^>]*>/g, "").length <= 1024
            ? await decorate(claim.posts[0], env, log) : undefined;
          const result = destination ? await send(destination, body, fetch, media) : { status: "preview" as const };
          const status = await finish(pool, config.feed, claim, result, Date.now());
          log("telegram.delivery", { status, count: claim.posts.length, age_ms: now - claim.posts[0].ms,
            ...(destination ? {} : { preview: body.text }) });
        }
        if (now >= nextPrune) {
          const removed = await prune(pool, config.feed, now);
          nextPrune = now + (removed.rowCount === 5000 ? 2000 : 60_000);
        }
        return caughtUp ? 2000 : 100;
      } catch {
        // Keep driver messages, HTTP paths and chat identifiers out of logs.
        log("telegram.pass_failed");
        return 10_000;
      }
    });
  } finally {
    await pool.end();
  }
}
