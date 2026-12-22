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
  twinDirect: { path: "/shared-page/feed" },
  twinDirectSignedIn: { path: "/shared-page/feed", headers: { cookie: "privy-token=x" } },
  twinPayload: { path: "/shared-page/feed.rsc" },
  prefix: { path: "/shared-page" },
  home: { path: "/" },
  feed: { path: "/feed" },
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
const PAGES = ["anonymous", "head", "member", "privy", "bearer", "query", "navigation", "home", "feed", "coin"];
const TWIN_ADDRESSES = ["twinDirect", "twinDirectSignedIn", "twinPayload", "prefix"];
before(async () => {
  [off, on] = await Promise.all([throughProxy(undefined), throughProxy("home,competitions,coin")]);
});

test("with the switch off, every page is built per visit with its own nonce and a twin address is 404", () => {
  for (const name of PAGES) assert.ok(hasNonce(off[name]!), name);
  // The competitions cases are served under the address asked for, never rewritten.
  for (const name of ["anonymous", "head", "member", "query", "navigation"]) assert.equal(off[name]!.next, true, name);
  for (const name of TWIN_ADDRESSES) notFoundPage(off[name]!, name);
});

/**
 * No family has a twin route today: the spike's `/bonding` twin went with the
 * V1 catalog page it copied. Until a family gets one, the switch can change
 * nothing, and every `/shared-page` address is a 404. `page-cache.test.ts`
 * keeps the rules a new twin has to meet.
 */
test("with no twin, switching a family on changes nothing and the twin addresses stay 404", () => {
  for (const name of PAGES) {
    assert.equal(on[name]!.rewrite, off[name]!.rewrite, name);
    assert.equal(on[name]!.next, off[name]!.next, name);
    assert.ok(hasNonce(on[name]!), name);
  }
  for (const name of TWIN_ADDRESSES) notFoundPage(on[name]!, name);
});
