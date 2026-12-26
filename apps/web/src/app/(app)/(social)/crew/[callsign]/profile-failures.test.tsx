import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

let profile: { callsign: string; display_name: string } | null = null;
let failure: Error | null = null;
let reads = 0;
Object.assign(globalThis, { profileRouteFixture: async () => { reads++; if (failure) throw failure; return profile; } });
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (decodeURI(context.parentURL ?? "").includes("/crew/[callsign]/")) {
      if (specifier === "./profile-reads") return { shortCircuit: true, url: "data:text/javascript,export const profileOf=(name)=>globalThis.profileRouteFixture(name);export const profileCallsOf=async()=>null;export const requestNow=()=>0;" };
      if (specifier === "next/headers") return { shortCircuit: true, url: "data:text/javascript,export const headers=async()=>new Headers({'sec-fetch-dest':globalThis.profileRouteDest})" };
      if (specifier === "node:timers/promises") return { shortCircuit: true, url: "data:text/javascript,export const setTimeout=(...wait)=>globalThis.profileRouteWait(...wait)" };
      if (specifier === "next/server") return { shortCircuit: true, url: "data:text/javascript,export const connection=async()=>{}" };
    }
    return nextResolve(specifier, context);
  },
});
const { generateMetadata } = await import("./page");
const { connectionsPage } = await import("./connections-page");
const { default: ProfileLayout } = await import("./layout");
const params = () => Promise.resolve({ callsign: "kaimoreno" });

test("missing profiles remain not-found; backend failures reject metadata and connections instead of becoming a public identity", async () => {
  assert.deepEqual(await generateMetadata({ params: params() }), { title: "Page not found" });
  await assert.rejects(connectionsPage(params()), /NEXT_HTTP_ERROR_FALLBACK;404/);
  profile = { callsign: "kaimoreno", display_name: "Kai" };
  assert.deepEqual(await generateMetadata({ params: params() }), { title: "Kai", alternates: { canonical: "/@kaimoreno" } });
  assert.equal((await connectionsPage(params())).props.profile, profile);
  failure = new Error("backend unavailable");
  await assert.rejects(generateMetadata({ params: params() }), error => error === failure);
  await assert.rejects(connectionsPage(params()), error => error === failure);
  const before = reads;
  assert.deepEqual(await generateMetadata({ params: Promise.resolve({ callsign: "invalid!" }) }), { title: "Page not found" });
  await assert.rejects(connectionsPage(Promise.resolve({ callsign: "invalid!" })), /NEXT_HTTP_ERROR_FALLBACK;404/);
  assert.equal(reads, before, "invalid routes never read the backend");
});

test("a full page load waits for the profile, up to a second; a press inside the app does not, and a failed read is the page's to tell", async () => {
  /** The layout for one request: whether it is through while the read is out, and the clock it left once `end` ran. */
  const layout = async (dest: string, end: (read: PromiseWithResolvers<null>, clock: PromiseWithResolvers<void>) => void) => {
    const read = Promise.withResolvers<null>(), clock = Promise.withResolvers<void>();
    let wait: { ms: number; signal: AbortSignal } | undefined;
    Object.assign(globalThis, {
      profileRouteDest: dest,
      profileRouteFixture: () => read.promise,
      profileRouteWait: (ms: number, _: undefined, { signal }: { signal: AbortSignal }) => { wait = { ms, signal }; return clock.promise; },
    });
    let through = false;
    const page = ProfileLayout({ params: params(), children: "page" }).then(children => { through = true; return children; });
    await new Promise(resolve => setImmediate(resolve));
    const early = through;
    end(read, clock);
    assert.equal(await page, "page");
    return { early, ms: wait?.ms, stopped: wait?.signal.aborted };
  };
  const waited = { early: false, ms: 1_000, stopped: true };
  assert.deepEqual(await layout("document", read => read.resolve(null)), waited);
  assert.deepEqual(await layout("document", read => read.reject(new Error("backend unavailable"))), waited);
  assert.deepEqual(await layout("document", (_, clock) => clock.resolve()), waited);
  assert.deepEqual(await layout("empty", () => {}), { early: true, ms: undefined, stopped: undefined });
});
