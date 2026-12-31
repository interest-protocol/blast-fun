import { setTimeout as delay } from "node:timers/promises";
import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { isTradingVisible } from "@blast/core/lib/social-flag.ts";
import { concurrencyFromEnvironment } from "@blast/server/lib/concurrency.ts";
import { createCoveredPictures, startCoveredPictures } from "../../coins/covered-route.ts";
import { telegramTransport, telegramRetryDelay } from "../bot-transport.ts";
import { telegramBotToken, telegramConfig } from "../config.ts";
import { scannerHandler } from "./handler.ts";
import { scannerVesting } from "./vesting.ts";
import { scannerSnapshot } from "./snapshot.ts";
import { scannerMarket } from "./market.ts";

type Environment = Readonly<Record<string, string | undefined>>;

export function scannerConfig(env: Environment) {
  const token = env.BLAST_SCANNER_BOT_TOKEN;
  const clientId = token?.split(":")[0];
  const settings = {
    BLAST_TELEGRAM_ENABLED: "true",
    BLAST_TELEGRAM_CLIENT_ID: clientId,
    BLAST_TELEGRAM_BOT_TOKEN: token,
    BLAST_TELEGRAM_BOT_USERNAME: env.BLAST_SCANNER_BOT_USERNAME,
  };
  const bot = telegramConfig(settings);
  const ids = env.BLAST_SCANNER_CHAT_IDS?.split(",").map((value) =>
    value.trim(),
  );
  if (
    !bot ||
    !token ||
    !telegramBotToken(settings) ||
    clientId === env.BLAST_TELEGRAM_CLIENT_ID ||
    clientId === env.BLAST_TELEGRAM_BOT_TOKEN?.split(":")[0] ||
    !ids?.length ||
    ids.length > 100 ||
    ids.some(
      (id) => !/^-[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)),
    ) ||
    !isTradingVisible(env)
  )
    return null;
  return { bot, token, chats: new Set(ids.map(Number)) };
}

// One optional companion to whichever private poller runs here. An outage,
// misconfiguration or credential rotation must never stop private messages.
export async function withScanner(
  signal: AbortSignal,
  env: Environment,
  runPrivate: () => Promise<void>,
) {
  if (!env.BLAST_SCANNER_BOT_TOKEN) return runPrivate();
  const controller = new AbortController();
  const stop = AbortSignal.any([signal, controller.signal]);
  const scanner = runScanner(stop, env).catch(() =>
    console.error("telegram_scanner_stopped"),
  );
  try {
    await runPrivate();
  } finally {
    controller.abort();
    await scanner;
  }
}

async function runScanner(signal: AbortSignal, env: Environment) {
  const config = scannerConfig(env);
  if (!config) {
    console.error("telegram_scanner_invalid_settings");
    return;
  }
  const concurrency = concurrencyFromEnvironment(
    env,
    "BLAST_SCANNER_CONCURRENCY",
    2,
    4,
  );
  const bot = telegramTransport(config.token, signal);
  const pool = replicaPool();
  const db = autocommitReader(pool, "social", { label: "telegram.scanner" });
  const handle = scannerHandler(
    config.chats,
    config.bot.botUsername,
    (key) => scannerMarket(db, key, Date.now()),
    (coin) => scannerVesting(db, coin),
    bot.sendGroupCard,
    Date.now,
    (coin) => scannerSnapshot(db, coin),
  );
  // A chart drawn into a chat stays there, so which pictures are covered is read first.
  const pictures = startCoveredPictures(createCoveredPictures(() => db));
  try {
    await pictures.heard;
    while (!signal.aborted) {
      try {
        await bot.check(config.bot);
        console.info("telegram_scanner_polling");
        await bot.poll(handle, undefined, concurrency);
      } catch (error) {
        if (signal.aborted) return;
        console.warn("telegram_scanner_unavailable");
        await delay(telegramRetryDelay(error), undefined, { signal }).catch(
          () => undefined,
        );
      }
    }
  } finally {
    pictures.stop();
    await pool.end();
  }
}
