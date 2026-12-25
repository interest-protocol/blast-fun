import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { createRedisConnection } from "./redis.ts";
import { RedisRateLimitEnforcer } from "./web-security/redis-rate-limits.ts";

const MEMORY = "maxmemory_policy:noeviction\r\n";
/** What the client asks while it opens a connection. */
const OPENING = new Map([
  ["INFO", `$${Buffer.byteLength(MEMORY)}\r\n${MEMORY}\r\n`],
  ["HELLO", "+OK\r\n"],
  ["CLIENT", "+OK\r\n"],
]);
const REFUSED = /Redis operation unavailable/;

/** One connection to a Redis on loopback. `answer` gets every command after the opening ones: a reply, or null for none. */
async function connection(
  t: TestContext,
  purpose: "cache" | "quota" | "private-replay",
  answer: (socket: Socket) => string | null,
) {
  t.mock.method(console, "info", () => undefined);
  const sockets: Socket[] = [];
  let commands = 0;
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => undefined);
    socket.on("data", (batch) => {
      for (const command of batch.toString().split(/\*(?=\d+\r\n)/).slice(1)) {
        const opening = OPENING.get(command.split("\r\n")[2]!);
        if (!opening) commands++;
        const reply = opening ?? answer(socket);
        if (reply !== null) socket.write(reply);
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const redis = createRedisConnection(`redis://127.0.0.1:${address.port}`, purpose);
  t.after(() => {
    redis.close();
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return { redis, seen: () => ({ commands, connections: sockets.length }) };
}

/** Answers `reply`, but the commands of these numbers run and then lose their connection, as a network reset does. */
function losing(lost: readonly number[], reply = ":1\r\n") {
  let count = 0;
  return (socket: Socket) => {
    if (!lost.includes(++count)) return reply;
    socket.resetAndDestroy();
    return null;
  };
}

test("a count whose working connection is reset is sent once more, on a new one", async (t) => {
  const { redis, seen } = await connection(t, "quota", losing([2]));
  await redis.execute(["INCR", "count"]);

  assert.equal(await redis.execute(["INCR", "count"], { repeatable: true }), 1);
  assert.deepEqual(seen(), { commands: 3, connections: 2 }, "one too many, never less");
});

test("every count on a reset connection is sent once more, all on one new connection", async (t) => {
  const { redis, seen } = await connection(t, "quota", losing([2]));
  await redis.execute(["INCR", "count"]);

  const counts = Array.from({ length: 5 }, () => redis.execute(["INCR", "count"], { repeatable: true }));
  assert.deepEqual(await Promise.all(counts), [1, 1, 1, 1, 1]);
  assert.equal(seen().connections, 2);
});

test("a command nobody called repeatable is refused on a reset connection, and the next one is answered at once", async (t) => {
  const { redis, seen } = await connection(t, "quota", losing([2]));
  await redis.execute(["INCR", "count"]);

  await assert.rejects(redis.execute(["INCR", "count"]), REFUSED);
  assert.equal(seen().commands, 2);
  assert.equal(await redis.execute(["INCR", "count"]), 1);
});

test("a private replay proof is claimed once more on a new connection, and stays refused when the lost claim did run", async (t) => {
  for (const [ran, answer] of [[false, "OK"], [true, null]] as const) {
    let commands = 0;
    const { redis, seen } = await connection(t, "private-replay", (socket) => {
      commands++;
      if (commands === 2) {
        socket.resetAndDestroy();
        return null;
      }
      return commands === 3 && ran ? "$-1\r\n" : "+OK\r\n";
    });
    await redis.execute(["SET", "proof-1", "1", "NX"]);

    assert.equal(await redis.execute(["SET", "proof-2", "1", "NX"], { repeatable: true }), answer);
    assert.deepEqual(seen(), { commands: 3, connections: 2 });
  }
});

test("a cache command is never sent twice, whatever its caller allows: its reader goes to the source", async (t) => {
  const { redis, seen } = await connection(t, "cache", losing([2]));
  await redis.warm();
  await redis.execute(["GET", "page"]);

  await assert.rejects(redis.execute(["GET", "page"], { repeatable: true }), REFUSED);
  assert.equal(seen().commands, 2);
});

test("a connection lost before it answered anything makes the next one wait a second", async (t) => {
  const { redis, seen } = await connection(t, "quota", losing([2, 3]));
  await redis.execute(["INCR", "count"]);
  await assert.rejects(redis.execute(["INCR", "count"], { repeatable: true }), REFUSED);

  await assert.rejects(redis.execute(["INCR", "count"], { repeatable: true }), REFUSED);
  assert.deepEqual(seen(), { commands: 3, connections: 2 }, "refused without opening another");
  await delay(1_100);
  assert.equal(await redis.execute(["INCR", "count"]), 1);
});

test("a store that answers and resets again and again is reconnected at once only once a second", async (t) => {
  const { redis, seen } = await connection(t, "quota", losing([2, 4, 6]));
  await redis.execute(["INCR", "count"]);
  await redis.execute(["INCR", "count"], { repeatable: true });

  await assert.rejects(redis.execute(["INCR", "count"], { repeatable: true }), REFUSED);
  assert.deepEqual(seen(), { commands: 4, connections: 2 }, "refused without opening another");
  await delay(1_100);
  assert.equal(await redis.execute(["INCR", "count"]), 1);
  assert.equal(await redis.execute(["INCR", "count"], { repeatable: true }), 1, "a later reset is free again");
});

test("a count past its deadline is not sent again, nor the one beside it", async (t) => {
  let silent = false;
  const { redis, seen } = await connection(t, "quota", () => (silent ? null : ":1\r\n"));
  await redis.execute(["INCR", "count"]);
  silent = true;

  const late = redis.execute(["INCR", "count"], { repeatable: true });
  await delay(100);
  const beside = redis.execute(["INCR", "count"], { repeatable: true });
  await Promise.all([assert.rejects(late, REFUSED), assert.rejects(beside, REFUSED)]);
  await assert.rejects(redis.execute(["INCR", "count"], { repeatable: true }), REFUSED);
  assert.deepEqual(seen(), { commands: 3, connections: 1 });
});

test("closing the connection under a count does not open another", async (t) => {
  let silent = false;
  const { redis, seen } = await connection(t, "quota", () => (silent ? null : ":1\r\n"));
  await redis.execute(["INCR", "count"]);
  silent = true;

  const count = redis.execute(["INCR", "count"], { repeatable: true });
  await delay(50);
  redis.close();
  await assert.rejects(count, REFUSED);
  assert.deepEqual(seen(), { commands: 2, connections: 1 });
});

test("a rate limit still counts over a reset connection; one that carries a gateway nonce refuses", async (t) => {
  const { redis, seen } = await connection(t, "quota", losing([2, 5], "*3\r\n:1\r\n:0\r\n:0\r\n"));
  const limiter = new RedisRateLimitEnforcer({ redis, namespace: "test", subjectPepper: "p".repeat(32) });
  const consume = (nonce?: string) => limiter.consumeAll(["partner_read"], { apiKeyId: "a" }, nonce);
  await consume();

  assert.equal((await consume()).allowed, true);
  await consume();
  await assert.rejects(consume("n".repeat(32)), REFUSED);
  assert.equal(seen().commands, 5);
});
