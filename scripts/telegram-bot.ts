// Run from the repository root with node scripts/telegram-bot.ts. Use a dedicated
// bot and the same database and client ID as the API. Never take over a webhook.
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { mainnetNodeUrl } from "@blast/core/modules/presale/deployment/node.ts";
import { createTelegramBalanceReader } from "@blast/server/modules/social/telegram/balance.ts";
import { createTelegramHandler, telegramTransport } from "@blast/server/modules/social/telegram/bot.ts";
import { telegramBotToken, telegramConfig } from "@blast/server/modules/social/telegram/config.ts";
import { createTelegramStore } from "@blast/server/modules/social/telegram/store.ts";

const shutdown = new AbortController();
process.once("SIGINT", () => shutdown.abort());
process.once("SIGTERM", () => shutdown.abort());

async function run() {
  const config = telegramConfig(process.env);
  const token = telegramBotToken(process.env);
  const baseUrl = mainnetNodeUrl(process.env);
  if (!config || !token || !baseUrl) {
    console.error("telegram_bot_not_configured");
    process.exitCode = 1;
    return;
  }
  const bot = telegramTransport(token, shutdown.signal);
  await bot.check(config);
  const pool = primaryPool();
  try {
    const store = createTelegramStore(pool, config.clientId);
    const handle = createTelegramHandler({
      store,
      balance: createTelegramBalanceReader(baseUrl),
      send: bot.send,
      onDeliveryError: () => console.error("telegram_reply_failed"),
    });
    console.info("telegram_polling");
    await bot.poll(handle, () => store.cleanup());
  } finally {
    await pool.end();
  }
}

try {
  await run();
} catch {
  if (!shutdown.signal.aborted) {
    console.error("telegram_polling_failed");
    process.exitCode = 1;
  }
}
