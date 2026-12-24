import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const fixture = "blast.test.sharedHome";
type Read = { path: string; headers: number; relay: string; bounded: boolean };
const state = { reads: [] as Read[], status: 200, body: "{}" };

function localModule(source: string) {
  return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
}

test("the shared Home copy reads Launches with no visitor, and a failed, missing or unknown answer is no board", async () => {
  Object.defineProperty(globalThis, fixture, { value: state, configurable: true });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return localModule("export {}");
      if (specifier === "next/headers") return localModule(`export async function headers() { throw new Error("a shared copy has no request"); }`);
      if (specifier === "@blast/server/private/relay.ts") {
        return localModule(`const relay = (name) => async (request) => {
          const state = globalThis[${JSON.stringify(fixture)}];
          state.reads.push({ path: new URL(request.url).pathname, headers: [...request.headers.keys()].length, relay: name, bounded: !request.signal.aborted });
          return new Response(state.body, { status: state.status });
        };
        export const backendSharedPageServerRead = relay("shared");
        export const backendPrivateServerRead = relay("visitor");`);
      }
      return next(specifier, context);
    },
  });

  try {
    const { readSharedAppHome } = await import("./shared-home.ts");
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
  } finally {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, fixture);
  }
});
