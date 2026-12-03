import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const fixture = "blast.test.appHomeRequest";
const state = { requests: [] as string[], cookie: undefined as string | undefined, fail: false };

function localModule(source: string) {
  return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` };
}

test("Home reads the Launches board at its fixed window and paints without it when the read fails", async () => {
  Object.defineProperty(globalThis, fixture, { value: state, configurable: true });
  const at = `globalThis[${JSON.stringify(fixture)}]`;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "next/headers") {
        return localModule(`export async function headers() { return new Headers(); }
        export async function cookies() { return { get: (name) => name === "blast.appHome.v2" && ${at}.cookie ? { value: ${at}.cookie } : undefined }; }`);
      }
      if (specifier === "next/server" && context.parentURL?.includes("/(social)/feed/")) {
        return localModule("export async function connection() {}");
      }
      if (specifier === "#web/lib/launch-flags.server.ts") {
        return localModule("export async function requestLaunchFlags() { return { trading: true }; }");
      }
      if (specifier === "./private-page-read.ts" && context.parentURL?.endsWith("/social-reads.ts")) {
        return localModule(`export async function readPrivateBackendPage(path) {
          ${at}.requests.push(path);
          if (${at}.fail) throw new Error("backend down");
          return new Response(null, { status: 404 });
        }`);
      }
      return next(specifier, context);
    },
  });

  try {
    const { default: Home } = await import("./page.tsx");
    const first = await Home();
    assert.deepEqual(state.requests.splice(0), ["/api/app/home?window=24h"], "every reader shares one URL");
    assert.equal(first.props.trading, true);

    state.cookie = encodeURIComponent(JSON.stringify({ window: "5m", view: "grid" }));
    const saved = await Home();
    assert.deepEqual(state.requests.splice(0), ["/api/app/home?window=24h"], "a saved window does not change the board read");
    assert.equal(saved.props.initialPrefs.view, "grid");

    state.cookie = encodeURIComponent(JSON.stringify({ tab: "following" }));
    const following = await Home();
    assert.deepEqual(state.requests.splice(0), [], "Home reopened on Following skips the board read");
    assert.equal(following.props.initial, null);
    assert.equal(following.props.initialPrefs.tab, "following");

    state.cookie = undefined;
    state.fail = true;
    const failed = await Home();
    assert.equal(failed.props.initial, null);
  } finally {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, fixture);
  }
});
