import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test, { before } from "node:test";
import { promisify } from "node:util";

// Next 16.3.1 ships the matcher check under its middleware name; the docs call it unstable_doesProxyMatch.
import { unstable_doesMiddlewareMatch as doesProxyMatch } from "next/experimental/testing/server";

import {
  EDGE_CACHE_HEADER,
  EDGE_KEY_HEADER,
  EDGE_PAGE_CACHE,
  EDGE_PAGE_HEADER,
} from "@blast/core/lib/web-security/edge-page.ts";

import { config } from "./proxy.ts";

const WEB_ROOT = new URL("../", import.meta.url);
const HOOKS = new URL("../../scripts/test-tsx-hooks.mjs", WEB_ROOT);
const PROXY = new URL("src/proxy.ts", WEB_ROOT);
const GATE_FIXTURES = new URL("test/fixtures/lib/web-security/api-gate-fixtures.ts", WEB_ROOT);
const ORIGIN = "https://www.blast.fun";
const LAUNCH_ID = `0x${"5f".repeat(32)}`;

const LAUNCHPAD_PAGES = ["/coin", `/coin/${LAUNCH_ID}`, "/launch", "/launch/new"];
const LAUNCHPAD_APIS = ["/api/launchpad", "/api/launchpad/csrf", "/api/launchpad/search", "/api/launchpad/launches/feed.json"];
const REMOVED_DEV_PAGES = ["/dev/launchpad", "/dev/social/shell"];
const ROOT_WITH_QUERY = "/?ref=abc&utm_source=x";
const PNL_PAGE = `/card/pnl/${"a".repeat(64)}`;
const PNL_WITH_REFERRAL = `${PNL_PAGE}?ref=nova&utm_source=x`;
const PNL_IMAGE = `${PNL_PAGE}/image`;
// Reached on the bare apex: the proxy must send it to the canonical host.
const APEX_COIN = `/coin/${LAUNCH_ID}?ref=nova`;
// Edge-cached public reads: the proxy must leave them without a cookie or its own Cache-Control.
const PUBLIC_READS = [`/api/launchpad/launch-details/${LAUNCH_ID}?ref=abc`, "/api/launchpad/market/status"];
const PATHS = ["/", ROOT_WITH_QUERY, PNL_PAGE, PNL_WITH_REFERRAL, PNL_IMAGE, "/presale", "/api/presale/presales", "/team", "/privacy", ...LAUNCHPAD_PAGES, ...LAUNCHPAD_APIS, ...REMOVED_DEV_PAGES, ...PUBLIC_READS];

type Answer = Readonly<{
  status: number;
  cacheControl: string | null;
  cookies: string | null;
  location: string | null;
  contentType: string | null;
  requestId: string | null;
  csp: string | null;
  body: string;
  next: boolean;
  rewrite: string | null;
  forwardedNonce: string | null;
  forwardedCsp: string | null;
  forwardedEdgeKey: string | null;
  edgePage: string | null;
  edgeCache: string | null;
}>;

// Runs in the child: `server-only` is a bundler marker with no Node entry.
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
// API calls carry a valid gate cookie, as a browser's do after a page load (WP3).
const { gateCookieHeader } = await import(${JSON.stringify(GATE_FIXTURES.href)});
const gate = (path, headers) => path.startsWith("/api/") ? { ...headers, cookie: gateCookieHeader(${JSON.stringify(ORIGIN)} + path) } : headers;
// The page Worker's key, when the run plays the Worker (docs/security/edge-pages.md).
const edgeKey = process.env.TEST_EDGE_KEY ? { ${JSON.stringify(EDGE_KEY_HEADER)}: process.env.TEST_EDGE_KEY } : {};
const answers = {};
const paths = ${JSON.stringify(PATHS.map((path) => ({ key: path, path })))};
paths.push({ key: "pnl-preview", path: ${JSON.stringify(PNL_WITH_REFERRAL)}, userAgent: "Twitterbot/1.0" });
// A visitor's own credentials: the page must never be kept for others.
paths.push({ key: "home-with-cookie", path: "/", extra: { cookie: "privy-token=abc" } });
paths.push({ key: "home-with-authorization", path: "/", extra: { authorization: "Bearer abc" } });
paths.push({ key: "apex-root", path: "/", host: "blast.fun" });
paths.push({ key: "apex-coin", path: ${JSON.stringify(APEX_COIN)}, host: "blast.fun" });
for (const { key, path, userAgent, host, extra } of paths) {
  const headers = gate(path, { "user-agent": userAgent ?? "Mozilla/5.0", ...(host ? { host } : {}), ...edgeKey, ...extra });
  const response = await proxy(new NextRequest(${JSON.stringify(ORIGIN)} + path, { headers }));
  answers[key] = {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    cookies: response.headers.get("set-cookie"),
    location: response.headers.get("location"),
    contentType: response.headers.get("content-type"),
    requestId: response.headers.get("x-request-id"),
    csp: response.headers.get("content-security-policy"),
    body: await response.text(),
    next: response.headers.get("x-middleware-next") === "1",
    rewrite: response.headers.get("x-middleware-rewrite"),
    forwardedNonce: response.headers.get("x-middleware-request-x-nonce"),
    forwardedCsp: response.headers.get("x-middleware-request-content-security-policy"),
    forwardedEdgeKey: response.headers.get(${JSON.stringify(`x-middleware-request-${EDGE_KEY_HEADER}`)}),
    edgePage: response.headers.get(${JSON.stringify(EDGE_PAGE_HEADER)}),
    edgeCache: response.headers.get(${JSON.stringify(EDGE_CACHE_HEADER)}),
  };
}
process.stdout.write(JSON.stringify(answers));
`;

type Flags = Readonly<{ experience?: string; edgeSecret?: string; edgeKey?: string }>;

const EDGE_SECRET = "edge-secret-for-the-proxy-tests-0123456789";

async function throughProxy(flags: Flags): Promise<Record<string, Answer>> {
  const environment: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: "test", MISSION_CONTROL_METRICS: "off" };
  if (flags.experience !== undefined) environment.BLAST_EXPERIENCE_ENABLED = flags.experience;
  if (flags.edgeSecret !== undefined) environment.BLAST_EDGE_SECRET = flags.edgeSecret;
  if (flags.edgeKey !== undefined) environment.TEST_EDGE_KEY = flags.edgeKey;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--no-warnings", "--import", HOOKS.href, "--experimental-strip-types", "--input-type=module", "--eval", CHILD],
    { cwd: WEB_ROOT, env: environment, timeout: 120_000 },
  );
  return JSON.parse(stdout) as Record<string, Answer>;
}

const COMBINATIONS: Flags[] = [{}, { experience: "true" }];
const EDGE = { edgeSecret: EDGE_SECRET, edgeKey: EDGE_SECRET } as const;
// A key the proxy cannot check, and a wrong key, must both leave the answer exactly as without one.
const UNKEYED: Flags[] = [{ edgeKey: EDGE_SECRET }, { edgeSecret: EDGE_SECRET, edgeKey: `${EDGE_SECRET}-wrong` }];
const label = (flags: Flags) =>
  `experience=${flags.experience ?? "unset"} edge=${flags.edgeSecret === undefined ? "off" : flags.edgeKey === flags.edgeSecret ? "keyed" : "wrong"}${flags.edgeKey !== undefined && flags.edgeSecret === undefined ? "+key" : ""}`;
const outcomes = new Map<string, Record<string, Answer>>();

before(async () => {
  // One child at a time keeps verification within the host memory budget.
  for (const flags of [...COMBINATIONS, EDGE, ...UNKEYED]) {
    outcomes.set(label(flags), await throughProxy(flags));
  }
});

function outcome(flags: Flags): Record<string, Answer> {
  const answers = outcomes.get(label(flags));
  assert.ok(answers, label(flags));
  return answers;
}

function nonceOf(csp: string | null): string | undefined {
  return csp?.match(/'nonce-([^']+)'/)?.[1];
}

test("public launchpad and presale routes reach their handlers with the page nonce", () => {
  for (const flags of COMBINATIONS) {
    const answers = outcome(flags);
    for (const path of ["/", ROOT_WITH_QUERY, "/presale", "/api/presale/presales", ...LAUNCHPAD_PAGES, ...LAUNCHPAD_APIS]) {
      const answer = answers[path]!;
      assert.equal(answer.next, true, path);
      assert.equal(answer.rewrite, null, path);
      assert.ok(answer.forwardedNonce, path);
      assert.equal(answer.forwardedNonce, nonceOf(answer.csp), path);
    }
    assert.equal(answers["/team"]!.status, 404);
    assert.equal(answers["/privacy"]!.next, true);
  }
});

test("gated public reads pass the proxy with no Set-Cookie and no Cache-Control of its own, so the edge may share the handler's answer", () => {
  for (const flags of COMBINATIONS) {
    const answers = outcome(flags);
    for (const path of PUBLIC_READS) {
      const answer = answers[path]!;
      assert.equal(answer.next, true, `${path} ${label(flags)}`);
      assert.equal(answer.cookies, null, `${path} ${label(flags)}`);
      assert.equal(answer.cacheControl, null, `${path} ${label(flags)}`);
    }
  }
});

test("the proxy runs on every launchpad path, including dotted paths", () => {
  for (const url of [
    "/",
    "/coin",
    `/coin/${LAUNCH_ID}`,
    `/coin/${LAUNCH_ID}.png`,
    "/launch",
    "/launch/new",
    "/launch/fixture.json",
    "/api/launchpad",
    "/api/launchpad/csrf",
    "/api/launchpad/launches/feed.json",
  ]) {
    assert.equal(doesProxyMatch({ config, nextConfig: {}, url }), true, url);
  }
  for (const url of ["/dev/launchpad/fixture.json", "/dev/launchpad/nested/asset.png"]) {
    assert.equal(doesProxyMatch({ config, nextConfig: {}, url }), false, url);
  }
  // Other public files still skip the proxy.
  assert.equal(doesProxyMatch({ config, nextConfig: {}, url: "/icon-512.png" }), false);
  assert.equal(doesProxyMatch({ config, nextConfig: {}, url: "/dev/other.json" }), false);
});

test("removed development pages answer 404 regardless of launch or experience flags", () => {
  for (const flags of COMBINATIONS) for (const path of REMOVED_DEV_PAGES) {
    const answer = outcome(flags)[path]!;
    assert.equal(answer.status, 404, `${path} ${label(flags)}`);
    assert.equal(answer.rewrite, null, path);
    assert.equal(answer.next, false, path);
  }
});

test("invite queries survive routing and persist a secure, private 30-day attribution cookie", () => {
  const answers = outcome({});
  const invite = answers[ROOT_WITH_QUERY]!;
  assert.match(invite.cookies ?? "", /__Host-blast_referral=abc/);
  assert.match(invite.cookies ?? "", /Max-Age=2592000/);
  assert.match(invite.cookies ?? "", /HttpOnly/);
  assert.match(invite.cookies ?? "", /Secure/);
  assert.match(invite.cookies ?? "", /SameSite=lax/i);
  assert.equal(invite.cacheControl, "private, no-store");
  assert.doesNotMatch(answers["/"]!.cookies ?? "", /__Host-blast_referral/);
});

test("PnL share links open Home with referral attribution under every launch mode", () => {
  assert.equal(doesProxyMatch({ config, nextConfig: {}, url: PNL_WITH_REFERRAL }), true);
  for (const flags of COMBINATIONS) {
    const answer = outcome(flags)[PNL_WITH_REFERRAL]!;
    assert.equal(answer.status, 307, label(flags));
    assert.equal(answer.location, `${ORIGIN}/?ref=nova&utm_source=x`, label(flags));
    assert.match(answer.cookies ?? "", /__Host-blast_referral=nova;/, label(flags));
    assert.equal(answer.cacheControl, "private, no-store", label(flags));
  }
});

test("PnL share links work without a referral and serve social previews and images", () => {
  const answers = outcome({});
  assert.equal(answers[PNL_PAGE]!.location, `${ORIGIN}/`);
  assert.equal(answers[PNL_PAGE]!.cacheControl, "private, no-store");
  assert.equal(answers["pnl-preview"]!.next, true);
  assert.equal(answers[PNL_IMAGE]!.next, true);
});

test("with the Worker's key, pages keep a random strict nonce, set no gate cookie and are marked for the edge", () => {
  const answers = outcome(EDGE);
  const nonces = new Set<string>();
  for (const path of ["/", "/presale", ...LAUNCHPAD_PAGES]) {
    const answer = answers[path]!;
    assert.ok(answer.forwardedNonce, path);
    assert.equal(nonceOf(answer.csp), answer.forwardedNonce, path);
    nonces.add(answer.forwardedNonce);
    assert.match(answer.csp ?? "", /'strict-dynamic'/, path);
    assert.doesNotMatch(answer.csp ?? "", /'unsafe-inline'/, path);
    assert.equal(answer.cookies, null, path);
    assert.equal(answer.edgePage, "1", path);
    assert.equal(answer.edgeCache, EDGE_PAGE_CACHE, path);
    assert.equal(answer.forwardedEdgeKey, null, `${path}: the page never sees the key`);
  }
  assert.equal(nonces.size, 2 + LAUNCHPAD_PAGES.length, "every render makes its own nonce, so no value is known before a render");
  // An invite sets its attribution cookie, so the edge may stamp it but must not share it.
  assert.equal(answers[ROOT_WITH_QUERY]!.edgePage, "1");
  assert.equal(answers[ROOT_WITH_QUERY]!.edgeCache, null);
  assert.match(answers[ROOT_WITH_QUERY]!.cookies ?? "", /__Host-blast_referral=abc/);
  // A redirect, a 404 and a request with the visitor's own credentials are stamped but never kept.
  for (const key of [PNL_WITH_REFERRAL, "/team", "home-with-cookie", "home-with-authorization"]) {
    assert.equal(answers[key]!.edgePage, "1", key);
    assert.equal(answers[key]!.edgeCache, null, key);
  }
  assert.equal(answers[PNL_WITH_REFERRAL]!.status, 307);
  assert.equal(answers["/team"]!.status, 404);
  // Prerendered pages and API calls keep today's behaviour.
  for (const path of ["/privacy", ...LAUNCHPAD_APIS]) {
    assert.equal(answers[path]!.edgePage, null, path);
  }
});

test("without the right key the proxy answers exactly as it does with no Worker", () => {
  const plain = outcome({});
  for (const flags of UNKEYED) {
    const answers = outcome(flags);
    for (const path of ["/", "/presale", ...LAUNCHPAD_PAGES]) {
      const answer = answers[path]!;
      assert.ok(answer.forwardedNonce, `${path} ${label(flags)}`);
      assert.equal(answer.edgePage, null, `${path} ${label(flags)}`);
      assert.equal(answer.edgeCache, null, `${path} ${label(flags)}`);
      assert.equal(answer.forwardedEdgeKey, null, `${path} ${label(flags)}`);
      assert.equal(answer.cookies === null, plain[path]!.cookies === null, `${path} ${label(flags)} gate cookie`);
    }
  }
  assert.match(plain["/"]!.cookies ?? "", /blast_gate=/);
});

test("the apex answers a permanent, cacheable redirect to the canonical host, before any cookie", () => {
  for (const flags of COMBINATIONS) {
    const answers = outcome(flags);
    for (const [key, location] of [
      ["apex-root", `${ORIGIN}/`],
      ["apex-coin", `${ORIGIN}${APEX_COIN}`],
    ] as const) {
      const answer = answers[key]!;
      assert.equal(answer.status, 308, `${key} ${label(flags)}`);
      assert.equal(answer.location, location, `${key} ${label(flags)}`);
      assert.equal(answer.cacheControl, "public, max-age=86400", `${key} ${label(flags)}`);
      assert.equal(answer.cookies, null, `${key} ${label(flags)}`);
    }
  }
});
