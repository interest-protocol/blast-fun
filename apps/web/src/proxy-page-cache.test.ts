import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test, { before } from "node:test";
import { promisify } from "node:util";

/**
 * Shared page copies through the proxy (see the header of
 * lib/web-security/page-cache.ts). The
 * switch is read once per process, so each setting runs in its own Node
 * process, which sends every case below through `proxy`.
 */

const WEB_ROOT = new URL("../", import.meta.url);
const HOOKS = new URL("../../scripts/test-tsx-hooks.mjs", WEB_ROOT);
const PROXY = new URL("src/proxy.ts", WEB_ROOT);
const ORIGIN = "https://www.blast.fun";

type Case = Readonly<{ path: string; method?: string; headers?: Record<string, string> }>;
const CASES: Record<string, Case> = {
  anonymous: { path: "/bonding", headers: { cookie: "__Host-blast_gate=x", referer: "https://x.example/", "x-nonce": "client", "sec-fetch-dest": "document" } },
  head: { path: "/bonding", method: "HEAD" },
  member: { path: "/bonding", headers: { cookie: "blast_member=1" } },
  privy: { path: "/bonding", headers: { cookie: "privy-token=x" } },
  bearer: { path: "/bonding", headers: { authorization: "Bearer x" } },
  query: { path: "/bonding?ref=kai" },
  // A client navigation or prefetch: Next has already hidden `?_rsc=` and `rsc: 1` from the proxy.
  navigation: { path: "/bonding", headers: { "sec-fetch-dest": "empty" } },
  twinDirect: { path: "/shared-page/bonding" },
  twinDirectSignedIn: { path: "/shared-page/bonding", headers: { cookie: "privy-token=x" } },
  unknownTwin: { path: "/shared-page/coin" },
  // Vercel drops `.rsc` before the proxy; this pins the rule for a runtime that does not.
  twinPayload: { path: "/shared-page/bonding.rsc" },
  prefix: { path: "/shared-page" },
  home: { path: "/" },
  feed: { path: "/feed" },
  homeTwinDirect: { path: "/shared-page/feed" },
  // A saved Home layout is the device's own choice: strict page.
  homeRows: { path: "/", headers: { cookie: "blast.home.rows=20" } },
  homeView: { path: "/?src=following" },
  coin: { path: "/coin/0x2::sui::SUI" },
};

type Answer = Readonly<{
  status: number;
  csp: string | null;
  next: boolean;
  rewrite: string | null;
  forwardedCookie: string | null;
  forwardedReferer: string | null;
  forwardedNonce: string | null;
  gateCookie: boolean;
}>;

const CHILD = `
import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    return next(specifier, context);
  },
});
const { NextRequest } = await import("next/server");
const { proxy } = await import(${JSON.stringify(PROXY.href)});
const answers = {};
for (const [name, { path, method, headers }] of Object.entries(${JSON.stringify(CASES)})) {
  const response = await proxy(new NextRequest(${JSON.stringify(ORIGIN)} + path, { method: method ?? "GET", headers: headers ?? {} }));
  answers[name] = {
    status: response.status,
    csp: response.headers.get("content-security-policy"),
    next: response.headers.get("x-middleware-next") === "1",
    rewrite: response.headers.get("x-middleware-rewrite"),
    forwardedCookie: response.headers.get("x-middleware-request-cookie"),
    forwardedReferer: response.headers.get("x-middleware-request-referer"),
    forwardedNonce: response.headers.get("x-middleware-request-x-nonce"),
    gateCookie: response.headers.getSetCookie().some((cookie) => cookie.includes("blast_gate=")),
  };
}
process.stdout.write(JSON.stringify(answers));
`;

async function throughProxy(pageCache: string | undefined): Promise<Record<string, Answer>> {
  const environment: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    NODE_ENV: "test",
    MISSION_CONTROL_METRICS: "off",
    BLAST_SOCIAL_ENABLED: "true",
  };
  if (pageCache !== undefined) environment.BLAST_PAGE_CACHE = pageCache;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--no-warnings", "--import", HOOKS.href, "--experimental-strip-types", "--input-type=module", "--eval", CHILD],
    { cwd: WEB_ROOT, env: environment, timeout: 120_000 },
  );
  return JSON.parse(stdout) as Record<string, Answer>;
}

const hasNonce = (answer: Answer) => /'nonce-/.test(answer.csp ?? "");
/** The site's 404 page, built per visit with a nonce. */
function notFoundPage(answer: Answer, name: string) {
  assert.equal(answer.status, 404, name);
  assert.equal(answer.rewrite, `${ORIGIN}/404`, name);
  assert.ok(hasNonce(answer), name);
}
let off: Record<string, Answer>;
let on: Record<string, Answer>;
before(async () => {
  [off, on] = await Promise.all([throughProxy(undefined), throughProxy("bonding,home,coin")]);
});

test("with the switch off, every request takes today's strict page and the twin address is 404", () => {
  for (const name of ["anonymous", "head", "member", "query", "navigation"]) {
    assert.equal(off[name]!.next, true, name);
    assert.ok(hasNonce(off[name]!), name);
  }
  for (const name of ["twinDirect", "twinDirectSignedIn", "unknownTwin", "twinPayload", "prefix", "homeTwinDirect"]) notFoundPage(off[name]!, name);
});

test("with bonding on, an anonymous visit is rewritten to the twin with allowlisted headers, no nonce, and a fresh gate cookie", () => {
  for (const name of ["anonymous", "head"]) {
    const answer = on[name]!;
    assert.equal(answer.rewrite, `${ORIGIN}/shared-page/bonding`, name);
    assert.ok(!hasNonce(answer), name);
    assert.match(answer.csp ?? "", /'unsafe-inline'/, name);
    assert.equal(answer.forwardedCookie, null, `${name}: no cookie reaches the twin`);
    assert.equal(answer.forwardedReferer, null, `${name}: no referer reaches the twin`);
    assert.equal(answer.forwardedNonce, null, `${name}: a client-sent x-nonce never reaches the twin`);
    assert.ok(answer.gateCookie, `${name}: the proxy still issues the gate cookie`);
  }
  // A rewrite that re-enters the proxy under the twin's address is served too.
  assert.equal(on.twinDirect!.next, true);
  assert.ok(!hasNonce(on.twinDirect!));
});

test("with bonding on, any credential, cookie off the allowlist, query or client navigation keeps the strict page", () => {
  for (const name of ["member", "privy", "bearer", "query", "navigation"]) {
    const answer = on[name]!;
    assert.equal(answer.rewrite, null, name);
    assert.equal(answer.next, true, name);
    assert.ok(hasNonce(answer), name);
  }
  for (const name of ["twinDirectSignedIn", "unknownTwin", "twinPayload", "prefix"]) notFoundPage(on[name]!, name);
});

test("with home on, an anonymous visit to / or /feed is rewritten to Home's one twin; a Home cookie or query keeps the strict page", () => {
  for (const name of ["home", "feed"]) {
    assert.equal(on[name]!.rewrite, `${ORIGIN}/shared-page/feed`, name);
    assert.ok(!hasNonce(on[name]!), name);
    assert.ok(on[name]!.gateCookie, name);
  }
  assert.equal(on.homeTwinDirect!.next, true);
  for (const name of ["homeRows", "homeView"]) {
    assert.equal(on[name]!.rewrite, off[name]!.rewrite, name);
    assert.ok(hasNonce(on[name]!), name);
  }
});

test("a family with no twin yet keeps today's routing even when switched on", () => {
  assert.equal(on.coin!.rewrite, off.coin!.rewrite);
  assert.equal(on.coin!.next, off.coin!.next);
  assert.ok(hasNonce(on.coin!));
});
