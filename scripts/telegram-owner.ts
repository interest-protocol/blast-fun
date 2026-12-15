// Dedicated owner poller. Do not run alongside another consumer of this bot.
import { withScanner } from "@blast/server/modules/social/telegram/scanner/index.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { pollTelegramOwner } from "@blast/server/modules/social/telegram/owner-bot.ts";
import { runWorkerProcess } from "../apps/workers/src/lib/worker-process.ts";

class OwnerPollError extends Error {
  override readonly name = "OwnerPollError";
}

if (import.meta.main) {
  const secrets = [
    process.env.BLAST_TELEGRAM_BOT_TOKEN,
    process.env.BLAST_SCANNER_BOT_TOKEN,
    process.env.OPENROUTER_API_KEY,
    process.env.PRIVY_APP_SECRET,
    process.env.BLAST_TELEGRAM_AUTO_KEY,
    process.env.PRESALE_SUI_GRPC_URL,
  ].filter((value): value is string => !!value);
  await runWorkerProcess("social.worker", secrets, async (signal) => {
    try {
      const pool = primaryPool();
      try {
        await withScanner(signal, process.env, () => pollTelegramOwner(pool, signal, process.env));
      } finally {
        await pool.end();
      }
    } catch {
      if (!signal.aborted) {
        throw new OwnerPollError("telegram_owner_stopped");
      }
    }
  });
}
