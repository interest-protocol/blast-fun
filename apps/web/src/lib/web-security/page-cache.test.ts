import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

import { VISITOR_COOKIE_NAME } from "@blast/server/modules/launchpad-telemetry/http.ts";

import {
  anonymousRequestHeaders,
  isAnonymousPageRequest,
  pageCacheFamily,
  parsePageCacheFamilies,
  sharedPagePublicPath,
  sharedPageTwin,
  VISITOR_COOKIE,
} from "./page-cache.ts";

test("BLAST_PAGE_CACHE is off by default and refuses an unknown family", () => {
  assert.deepEqual([...parsePageCacheFamilies(undefined)], []);
  assert.deepEqual([...parsePageCacheFamilies(" ")], []);
  assert.deepEqual([...parsePageCacheFamilies("bonding, home")], ["bonding", "home"]);
  assert.throws(() => parsePageCacheFamilies("bonding,bondng"), /BLAST_PAGE_CACHE/);
});

test("each public page address maps to its family; every other path to none", () => {
  const cases: Record<string, string | null> = {
    "/": "home", "/feed": "home", "/bonding": "bonding", "/coin/0xabc": "coin", "/presale": "presale",
    "/presale/7": "presale", "/competitions": "competitions", "/competitions/s1": "competitions",
    "/@kai": "profile", "/crew/kai": "profile", "/p/a-1": "post",
    "/crew/kai/followers": null, "/portfolio": null, "/settings": null, "/bonding/x": null, "/api/social/me": null,
  };
  for (const [path, family] of Object.entries(cases)) assert.equal(pageCacheFamily(path), family, path);
  assert.equal(sharedPageTwin("/bonding"), "/shared-page/bonding");
  assert.equal(sharedPageTwin("/"), "/shared-page/feed");
  assert.equal(sharedPageTwin("/feed"), "/shared-page/feed");
  assert.equal(sharedPageTwin("/coin/0xabc"), null);
  assert.equal(sharedPagePublicPath("/shared-page/bonding"), "/bonding");
  assert.equal(sharedPagePublicPath("/shared-page/feed"), "/");
  assert.equal(sharedPagePublicPath("/shared-page/coin"), null);
});

test("a page request is anonymous only with no query, no credential and only allowlisted cookies", () => {
  const request = (headers: Record<string, string> = {}, method = "GET", search = "") =>
    ({ method, search, headers: new Headers(headers) });
  assert.ok(isAnonymousPageRequest(request()));
  assert.ok(isAnonymousPageRequest(request({}, "HEAD")));
  assert.ok(isAnonymousPageRequest(request({ cookie: "__Host-blast_gate=a; __Host-blast_referral=kai" })));
  assert.ok(isAnonymousPageRequest(request({ cookie: "blast_gate=a" })));
  // Every visitor gets the visitor id on the first page (U13): it must not turn a hit into a miss.
  assert.equal(VISITOR_COOKIE, VISITOR_COOKIE_NAME);
  assert.ok(isAnonymousPageRequest(request({ cookie: `__Host-blast_gate=a; ${VISITOR_COOKIE}=7d1c` })));
  assert.ok(!isAnonymousPageRequest(request({}, "POST")));
  assert.ok(!isAnonymousPageRequest(request({}, "GET", "?ref=kai")));
  assert.ok(isAnonymousPageRequest(request({ "sec-fetch-dest": "document" })));
  // Next hides `?_rsc=` and the router headers from the proxy; a router fetch still says `empty`.
  assert.ok(!isAnonymousPageRequest(request({ "sec-fetch-dest": "empty" })));
  assert.ok(!isAnonymousPageRequest(request({ authorization: "Bearer x" })));
  for (const cookie of ["privy-token=x", "blast_member=1", "blast_strict=1", "__Host-blast_gate=a; unknown=1", "blast.home=x", "blast.home.rows=20"]) {
    assert.ok(!isAnonymousPageRequest(request({ cookie })), cookie);
  }
});

test("a shared copy's render is forwarded only allowlisted request headers", () => {
  const forwarded = anonymousRequestHeaders(new Headers({
    host: "www.blast.fun", "user-agent": "ua", accept: "text/html", "accept-language": "en",
    "x-vercel-forwarded-for": "192.0.2.1", "x-forwarded-proto": "https", "x-prerender-revalidate": "r",
    cookie: "__Host-blast_gate=a", "x-nonce": "n", "content-security-policy": "c", referer: "https://x.example/",
    "sec-purpose": "prefetch", "x-blast-profile-rewrite": "1", "next-url": "/x",
  }));
  assert.deepEqual([...forwarded.keys()].sort(), [
    "accept", "accept-language", "host", "user-agent", "x-forwarded-proto", "x-prerender-revalidate", "x-vercel-forwarded-for",
  ]);
});

test("every twin route is built with no request and reads the backend only through readShared* readers", () => {
  const appRoot = new URL("../../app/", import.meta.url);
  const twins = globSync("**/shared-page/**/page.tsx", { cwd: appRoot });
  assert.ok(twins.length > 0, "the /bonding twin exists");
  for (const twin of twins) {
    const source = readFileSync(new URL(twin, appRoot), "utf8");
    assert.match(source, /export const dynamic = "force-static";/, twin);
    assert.match(source, /export const revalidate = \d+;/, twin);
    assert.doesNotMatch(source, /next\/headers|searchParams|cookies\(|headers\(/, `${twin}: reads no request`);
    assert.doesNotMatch(source, /relay\.ts"/, `${twin}: no relay import; it reads through readShared*`);
    assert.doesNotMatch(source, /import (?!type )\w|import \* as/, `${twin}: named imports only, so the check below sees every name`);
    assert.match(source, /throw new Error/, `${twin}: a failed read keeps the last good copy`);
    // Backend reads go through the `readShared*` readers, which sign SHARED_RENDER_ADDRESS.
    for (const [, names] of source.matchAll(/import \{([^}]*)\} from "#web\/lib\/backend-api\//g)) {
      for (const name of names!.split(",").map((part) => part.trim()).filter(Boolean)) {
        assert.match(name, /^readShared/, `${twin}: ${name}`);
      }
    }
  }
});

test("components read the visitor's address, never a twin path, so a stored copy hydrates without a mismatch", () => {
  const srcRoot = new URL("../../", import.meta.url);
  const readers = globSync("**/*.{ts,tsx}", { cwd: srcRoot }).filter((file) => !/\.test\.tsx?$/.test(file) && !file.endsWith("use-public-pathname.ts"));
  for (const file of readers) {
    assert.doesNotMatch(readFileSync(new URL(file, srcRoot), "utf8"), /\busePathname\b/, `${file}: use usePublicPathname`);
  }
});
