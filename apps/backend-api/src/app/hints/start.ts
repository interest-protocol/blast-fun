import { configuredRedis } from "@blast/core/lib/redis.ts";
import {
  createListedCoins,
  startListedCoins,
} from "@blast/server/modules/social/coins/listed-coins.ts";
import { logBackendListening } from "../logging.ts";
import { hintsConfig } from "./config.ts";
import { createHintsServer } from "./server.ts";

export function startHints() {
  const config = hintsConfig();
  const redis = configuredRedis("quota")!;
  // This service has no database: it follows the copy the API keeps in the same Redis.
  const coins = startListedCoins(
    createListedCoins({ database: null, copy: { redis, namespace: config.namespace } }),
  );
  const runtime = createHintsServer(
    // Live sockets close spread over half of the 10 s exit deadline below.
    { ...config, streamDrainMs: 5_000 },
    redis,
    configuredRedis("private-replay")!,
  );
  logBackendListening("hints");
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      const deadline = setTimeout(() => process.exit(1), 10_000).unref();
      coins.stop();
      void runtime.drain().then(
        () => {
          clearTimeout(deadline);
          process.exit(0);
        },
        () => process.exit(1),
      );
    });
  }
}
