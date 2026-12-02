import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const fixture = "blast.test.sharedHome";
const state = { reads: [] as { path: string; headers: number; relay: string }[], failing: new Set<string>(), missing: new Set<string>() };

function localModule(source: string) {
  return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
}

test("the shared Home copy reads the default view with no visitor, waits for every read, and names a failed one", async () => {
  Object.defineProperty(globalThis, fixture, { value: state, configurable: true });
  const read = `globalThis[${JSON.stringify(fixture)}]`;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return localModule("export {}");
      if (specifier === "@blast/server/private/relay.ts") {
        return localModule("export async function backendSharedPageServerRead() {} export async function backendPrivateServerRead() {}");
      }
      if (specifier === "./private-page-read.ts" && context.parentURL?.endsWith("/social-reads.ts")) {
        return localModule(`export async function readPrivateBackendPage(path, dependencies) {
          const state = ${read};
          const headers = [...(await dependencies.headers()).keys()].length;
          state.reads.push({ path: path.split("?")[0], headers, relay: dependencies.relay.name });
          if (state.failing.has(path.split("?")[0])) return new Response(null, { status: 503 });
          if (state.missing.has(path.split("?")[0])) return new Response(null, { status: 404 });
          if (path.startsWith("/api/social/home?")) return Response.json({ coins: [] });
          if (path === "/api/social/feed") return Response.json({ items: [] });
          return Response.json({ traders: [] });
        }`);
      }
      if (specifier === "./bonding.ts" && context.parentURL?.endsWith("/shared-home.ts")) {
        return localModule("export async function readSharedBondingHero() { return { answer: { section: { state: 'available' } }, details: {}, nowMs: 1 }; }");
      }
      if (specifier === "./presales.ts" && context.parentURL?.endsWith("/shared-home.ts")) {
        return localModule("export async function readSharedFeaturedPresales() { return { presales: [] }; }");
      }
      return next(specifier, context);
    },
  });

  try {
    const { readSharedHome } = await import("./shared-home.ts");
    const home = await readSharedHome();
    assert.deepEqual(home.failed, []);
    assert.ok(!(home.coins instanceof Promise) && home.coins !== null, "the coins read is finished before the copy is stored");
    assert.deepEqual(state.reads.map((entry) => entry.path).sort(), ["/api/social/feed", "/api/social/home", "/api/social/home/traders"]);
    for (const entry of state.reads) {
      assert.equal(entry.headers, 0, `${entry.path}: no request header`);
      assert.equal(entry.relay, "backendSharedPageServerRead", `${entry.path}: signs the shared render address`);
    }
    assert.equal(home.state.sort, "relevant", "the copy shows the view of an address with no query (Trending)");

    state.failing.add("/api/social/home");
    assert.deepEqual((await readSharedHome()).failed, ["discover"]);
    state.failing.clear();

    // A 404 answers null: the copy would hold no seed for that section, so it is refused as well.
    state.missing.add("/api/social/home/traders");
    assert.deepEqual((await readSharedHome()).failed, ["traders"]);
  } finally {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, fixture);
  }
});
