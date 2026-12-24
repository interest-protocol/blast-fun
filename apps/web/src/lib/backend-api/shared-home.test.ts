import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const fixture = "blast.test.sharedHome";
type Read = { path: string; headers: number; relay: string; bounded: boolean };
const state = { reads: [] as Read[], next: [] as number[], pause: undefined as Promise<void> | undefined, status: 200, body: "{}", kept: null as unknown, fresh: false };

function localModule(source: string) {
  return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
}

test("the shared Home copy reads Launches with no visitor, and a failed, missing or unknown answer is no new board", async () => {
  Object.defineProperty(globalThis, fixture, { value: state, configurable: true });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return localModule("export {}");
      // As the real one: a fresh value is answered without a call, and a call that fails leaves the kept value.
      if (specifier === "next/cache") {
        return localModule(`export const unstable_cache = (read) => async () => {
          const state = globalThis[${JSON.stringify(fixture)}];
          if (state.fresh) return JSON.parse(state.kept);
          try { state.kept = JSON.stringify(await read()); } catch (error) { if (state.kept === null) throw error; await state.pause; }
          return JSON.parse(state.kept);
        };`);
      }
      if (specifier === "next/headers") return localModule(`export async function headers() { throw new Error("a shared copy has no request"); }`);
      if (specifier === "@blast/server/private/relay.ts") {
        return localModule(`const relay = (name) => async (request) => {
          const state = globalThis[${JSON.stringify(fixture)}];
          state.reads.push({ path: new URL(request.url).pathname, headers: [...request.headers.keys()].length, relay: name, bounded: !request.signal.aborted });
          return new Response(state.body, { status: state.next.shift() ?? state.status });
        };
        export const backendSharedPageServerRead = relay("shared");
        export const backendPrivateServerRead = relay("visitor");`);
      }
      return next(specifier, context);
    },
  });

  try {
    const { readSharedAppHome, readSharedHomeBoard } = await import("./shared-home.ts");
    const board = {
      columns: { new: [], graduating: [], graduated: [] }, window: "24h", clock_ms: 1_766_490_000_000,
      as_of: { checkpoint: 1, timestamp_ms: 1_766_490_000_000, lag_ms: 0 },
    };
    const { appHomeSchema } = await import("@blast/core/modules/social/contracts/app-home.ts");
    const parsed = appHomeSchema.safeParse(board);
    assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
    state.body = JSON.stringify(board);
    assert.deepEqual((await readSharedAppHome())?.columns, board.columns);
    state.body = JSON.stringify({ ...board, added_later: [] });
    assert.deepEqual((await readSharedAppHome())?.columns, board.columns, "a field a newer server adds costs no board");
    assert.ok(state.reads.length > 0);
    for (const read of state.reads) assert.deepEqual({ ...read, path: "" }, { path: "", headers: 0, relay: "shared", bounded: true }, read.path);

    for (const status of [404, 500, 503]) {
      state.status = status;
      assert.equal(await readSharedAppHome(), null, String(status));
    }
    state.status = 200;
    state.body = "{}";
    assert.equal(await readSharedAppHome(), null, "an answer outside the contract");

    assert.deepEqual(await readSharedHomeBoard(1_000), { home: null, readAtMs: 1_000 }, "no board yet: an empty one, never an error page");
    state.kept = JSON.stringify({ home: { columns: "an older build's" }, readAtMs: 500 });
    assert.deepEqual(await readSharedHomeBoard(1_500), { home: null, readAtMs: 1_500 });
    state.body = JSON.stringify(board);
    assert.equal((await readSharedHomeBoard(2_000)).readAtMs, 2_000);
    state.status = 503;
    const kept = await readSharedHomeBoard(9_000);
    assert.deepEqual([kept.home?.columns, kept.readAtMs], [board.columns, 2_000], "the last good board, with the time it was read");
    const pause = Promise.withResolvers<void>();
    state.pause = pause.promise;
    state.next = [503, 200];
    const phone = readSharedHomeBoard(10_000);
    assert.equal((await readSharedHomeBoard(11_000)).readAtMs, 11_000);
    pause.resolve();
    assert.deepEqual((await phone).home?.columns, board.columns, "a read of the other layout meanwhile does not empty this one");

    state.fresh = true;
    state.status = 200;
    assert.equal((await readSharedHomeBoard(20_000)).readAtMs, 20_000);
    state.status = 503;
    assert.equal((await readSharedHomeBoard(21_000)).readAtMs, 20_000, "the region's copy is still an older board");
    state.kept = JSON.stringify({ home: board, readAtMs: 20_500 });
    assert.equal((await readSharedHomeBoard(22_000)).readAtMs, 20_500, "another instance read a newer board");
  } finally {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, fixture);
  }
});
