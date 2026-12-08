import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const requests: string[] = [];
let homeSections: string;
let holdPosts: Promise<void> | null = null;
const fixture = "blast.test.homeRequest";
const state = { requests, sections: () => homeSections, holdPosts: () => holdPosts };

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
        return localModule("export async function requestLaunchFlags() { return { launchpad: false, trading: false }; }");
      }
      if (specifier === "./private-page-read.ts" && context.parentURL?.endsWith("/social-reads.ts")) {
        return localModule(`export async function readPrivateBackendPage(path) {
          const state = globalThis[${JSON.stringify(fixture)}];
          state.requests.push(path);
          if (path === "/api/social/feed") await state.holdPosts();
          return new Response(null, { status: 404 });
        }`);
      }
      if (specifier === "#web/lib/backend-api/presales.ts") {
        return localModule("export async function readFeaturedPresalesFromBackend() { return []; }");
      }
      return next(specifier, context);
    },
  });

  try {
    const { default: Home } = await import("./page.tsx");
    const searchParams = Promise.resolve({ w: "1h" });
    homeSections = "-coins.-presales.-posts.traders";
    await Home({ searchParams });
    assert.deepEqual(requests.splice(0), ["/api/social/home/traders?window=24h&page=1&limit=5"]);

    homeSections = "-coins.presales.-posts.-traders";
    await Home({ searchParams });
    assert.deepEqual(requests.splice(0), ["/api/social/happening"]);

    homeSections = "-coins.-presales.posts.-traders";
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
