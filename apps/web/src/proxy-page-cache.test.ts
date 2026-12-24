import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test, { before } from "node:test";
import { promisify } from "node:util";

/**
 * Shared page copies through the proxy (docs/security/page-cache.md). The
 * switch is read once per process, so each setting runs in its own Node
 * process, which sends every case below through `proxy`.
 */

const WEB_ROOT = new URL("../", import.meta.url);
const HOOKS = new URL("../../scripts/test-tsx-hooks.mjs", WEB_ROOT);
const PROXY = new URL("src/proxy.ts", WEB_ROOT);
const ORIGIN = "https://www.blast.fun";

type Case = Readonly<{ path: string; method?: string; headers?: Record<string, string> }>;
const CASES: Record<string, Case> = {
  anonymous: { path: "/competitions", headers: { cookie: "__Host-blast_gate=x", referer: "https://x.example/", "x-nonce": "client", "sec-fetch-dest": "document" } },
  head: { path: "/competitions", method: "HEAD" },
  member: { path: "/competitions", headers: { cookie: "blast_member=1" } },
  privy: { path: "/competitions", headers: { cookie: "privy-token=x" } },
  bearer: { path: "/competitions", headers: { authorization: "Bearer x" } },
  query: { path: "/competitions?ref=kai" },
  // A client navigation or prefetch: Next has already hidden `?_rsc=` and `rsc: 1` from the proxy.
  navigation: { path: "/competitions", headers: { "sec-fetch-dest": "empty" } },
  twinDirect: { path: "/shared-page/feed/wide" },
  twinDirectSignedIn: { path: "/shared-page/feed/wide", headers: { cookie: "privy-token=x" } },
  twinPayload: { path: "/shared-page/feed/wide.rsc" },
  twinFolder: { path: "/shared-page/feed" },
  prefix: { path: "/shared-page" },
  home: { path: "/", headers: { cookie: "__Host-blast_gate=x", referer: "https://x.example/", "x-nonce": "client", "sec-fetch-dest": "document" } },
  homeHead: { path: "/", method: "HEAD" },
  homePhone: { path: "/", headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148" } },
  homePhoneHint: { path: "/", headers: { "sec-ch-ua-mobile": "?1" } },
  feed: { path: "/feed" },
  homeMember: { path: "/", headers: { cookie: "blast_member=1" } },
  homePrivy: { path: "/", headers: { cookie: "privy-token=x" } },
  homeBearer: { path: "/", headers: { authorization: "Bearer x" } },
  // A saved Home layout or preset is the device's own choice: strict page.
  homePrefs: { path: "/", headers: { cookie: "blast.appHome.v2=x" } },
  homeReferral: { path: "/?ref=kai" },
  homeNavigation: { path: "/", headers: { "sec-fetch-dest": "empty" } },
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
  assert.equal(answer.rewrite, `${ORIGIN}/off-the-board`, name);
  assert.ok(hasNonce(answer), name);
}
let off: Record<string, Answer>;
let on: Record<string, Answer>;
const TWINLESS = ["anonymous", "head", "member", "privy", "bearer", "query", "navigation", "coin"];
const HOME_STRICT = ["homeMember", "homePrivy", "homeBearer", "homePrefs", "homeReferral", "homeNavigation"];
const HOME_TWINS = { home: "wide", homeHead: "wide", feed: "wide", homePhone: "phone", homePhoneHint: "phone" };
const PAGES = [...TWINLESS, ...HOME_STRICT, ...Object.keys(HOME_TWINS)];
const TWIN_ADDRESSES = ["twinDirectSignedIn", "twinPayload", "twinFolder", "prefix"];
before(async () => {
  [off, on] = await Promise.all([throughProxy(undefined), throughProxy("home,competitions,coin")]);
});

test("with the switch off, every page is built per visit with its own nonce and a twin address is 404", () => {
  for (const name of PAGES) assert.ok(hasNonce(off[name]!), name);
  // The competitions cases are served under the address asked for, never rewritten.
  for (const name of ["anonymous", "head", "member", "query", "navigation"]) assert.equal(off[name]!.next, true, name);
  for (const name of ["twinDirect", ...TWIN_ADDRESSES]) notFoundPage(off[name]!, name);
});

test("with home on, an anonymous visit to / or /feed gets the twin for its device, with allowlisted headers, no nonce and a fresh gate cookie", () => {
  for (const [name, layout] of Object.entries(HOME_TWINS)) {
    const answer = on[name]!;
    assert.equal(answer.rewrite, `${ORIGIN}/shared-page/feed/${layout}`, name);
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

test("with home on, any credential, saved choice, query or client navigation keeps the strict page", () => {
  for (const name of HOME_STRICT) {
    assert.equal(on[name]!.rewrite, off[name]!.rewrite, name);
    assert.ok(hasNonce(on[name]!), name);
  }
  for (const name of TWIN_ADDRESSES) notFoundPage(on[name]!, name);
});

test("a family with no twin keeps today's routing even when switched on", () => {
  for (const name of TWINLESS) {
    assert.equal(on[name]!.rewrite, off[name]!.rewrite, name);
    assert.equal(on[name]!.next, off[name]!.next, name);
    assert.ok(hasNonce(on[name]!), name);
  }
});
