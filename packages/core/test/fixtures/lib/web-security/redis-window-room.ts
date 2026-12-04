import { setTimeout } from "node:timers/promises";

import type { RedisCommands } from "../../../../src/lib/redis.ts";

/**
 * Waits until Redis's clock has at least `seconds` left in the current `windowSeconds` window.
 *
 * The Redis limiter's windows are fixed on Redis `TIME` (`now - now % seconds`), and it takes no
 * clock to inject. So a test that counts requests up to a limit first makes sure the whole count
 * fits in one window; otherwise a boundary in the middle lets the request past the limit through.
 */
export async function awaitRedisWindowRoom(
  redis: RedisCommands,
  windowSeconds: number,
  seconds: number,
): Promise<void> {
  const reply = await redis.execute(["TIME"]);
  if (!Array.isArray(reply) || typeof reply[0] !== "string") throw new TypeError("Unexpected Redis TIME reply.");
  const remaining = windowSeconds - (Number(reply[0]) % windowSeconds);
  if (remaining < seconds) await setTimeout(remaining * 1_000 + 50);
}
