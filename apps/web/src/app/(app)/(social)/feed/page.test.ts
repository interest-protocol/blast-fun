import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const requests: string[] = [];
let homeSections: string;
let holdPosts: Promise<void> | null = null;
let holdMarket: Promise<void> | null = null;
const fixture = "blast.test.homeRequest";
const state = { requests, sections: () => homeSections, holdPosts: () => holdPosts, holdMarket: () => holdMarket };

function localModule(source: string) {
  return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
}

test("Home starts visible reads, uses the 24-hour leaderboard, and can render while posts are pending", async () => {
  Object.defineProperty(globalThis, fixture, { value: state, configurable: true });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "next/headers") {
        return localModule(`export async function headers() { return new Headers(); }
        export async function cookies() {
          return { get: (name) => name === "blast.home" ? { value: globalThis[${JSON.stringify(fixture)}].sections() } : undefined };
        }`);
      }
      if (specifier === "next/server" && context.parentURL?.includes("/(social)/feed/")) {
        return localModule("export async function connection() {}");
      }
      if (specifier === "#web/lib/launch-flags.server.ts") {
        return localModule("export async function requestLaunchFlags() { return { trading: false }; }");
      }
      if (specifier === "./private-page-read.ts" && context.parentURL?.endsWith("/social-reads.ts")) {
        return localModule(`export async function readPrivateBackendPage(path) {
          const state = globalThis[${JSON.stringify(fixture)}];
          state.requests.push(path);
          if (path === "/api/social/feed") await state.holdPosts();
          if (path.startsWith("/api/social/home?")) {
            await state.holdMarket();
            return Response.json({ coins: [{ name: "Ready coin", quote: { type: "0x2::sui::SUI" } }] });
          }
          return new Response(null, { status: 404 });
        }`);
      }
      return next(specifier, context);
    },
  });

  try {
    const { default: Home } = await import("./page.tsx");
    const searchParams = Promise.resolve({ w: "1h" });
    homeSections = "-coins.-posts.traders";
    await Home({ searchParams });
    assert.deepEqual(requests.splice(0), ["/api/social/home/traders?window=24h&page=1&limit=5"]);

    // A cookie saved while Home had a Presales section still loads, and reads nothing for it.
    homeSections = "-coins.presales.-posts.-traders";
    await Home({ searchParams });
    assert.deepEqual(requests.splice(0), []);

    homeSections = "coins.-posts.-traders";
    const market = Promise.withResolvers<void>();
    holdMarket = market.promise;
    // An old link to the 1-hour window reads the last 24 hours, Home's only window.
    const relevant = Home({ searchParams: Promise.resolve({ w: "1h" }) });
    try {
      const shell = await Promise.race([
        relevant,
        new Promise<null>((resolve) => setImmediate(() => resolve(null))),
      ]);
      assert.ok(shell, "Home can return its shell before the market resolves");
      assert.deepEqual(requests.map((path) => path.split("?")[0]), ["/api/social/home"], "the default Trending view reads only the market");
      const read = new URL(requests[0], "http://home").searchParams;
      assert.deepEqual([read.get("stage"), read.get("sort"), read.get("window"), read.get("presales")], [null, null, null, "1"], "Home opens on 24-hour Trending, with its presales");
      assert.ok(shell.props.initial instanceof Promise, "the shell streams before the market is ready");
      market.resolve();
      const seed = await shell.props.initial;
      assert.equal(seed.coins[0].name, "Ready coin");
    } finally {
      market.resolve();
      holdMarket = null;
    }
    requests.length = 0;

    homeSections = "-coins.posts.-traders";
    const pending = Promise.withResolvers<void>();
    holdPosts = pending.promise;
    const page = Home({ searchParams });
    try {
      const painted = await Promise.race([
        page.then(() => true),
        new Promise<false>((resolve) => setImmediate(() => resolve(false))),
      ]);
      assert.deepEqual(requests, ["/api/social/feed"]);
      assert.equal(painted, true, "Home can return its shell before Posts resolves");
    } finally {
      pending.resolve();
      await page;
    }
  } finally {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, fixture);
  }
});
