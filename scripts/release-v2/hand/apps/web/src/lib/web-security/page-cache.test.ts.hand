import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

import { VISITOR_COOKIE_NAME } from "@blast/server/modules/launchpad-telemetry/http.ts";

import {
  anonymousRequestHeaders,
  isAnonymousPageRequest,
  PAGE_CACHE_FAMILIES,
  pageCacheFamily,
  parsePageCacheFamilies,
} from "./page-cache.ts";
import { sharedPagePublicPath, sharedPageTwin } from "./shared-page-path.ts";

test("BLAST_PAGE_CACHE is off by default and refuses an unknown family", () => {
  assert.deepEqual([...parsePageCacheFamilies(undefined)], []);
  assert.deepEqual([...parsePageCacheFamilies(" ")], []);
  assert.deepEqual([...parsePageCacheFamilies("coin, home")], ["coin", "home"]);
  assert.throws(() => parsePageCacheFamilies("home,hom"), /BLAST_PAGE_CACHE/);
  // A retired family is ignored, so a deploy made before the variable is
  // cleaned up builds; every other unknown name still fails the deploy.
  assert.deepEqual([...parsePageCacheFamilies("bonding")], []);
  assert.deepEqual([...parsePageCacheFamilies("bonding,home")], ["home"]);
  // A name on both lists would switch a live family off while its page stands.
  for (const family of PAGE_CACHE_FAMILIES) {
    assert.deepEqual([...parsePageCacheFamilies(family)], [family], family);
  }
  // Tolerating a retired name does not excuse the name beside it.
  assert.throws(() => parsePageCacheFamilies("bonding,hom"), /BLAST_PAGE_CACHE/);
});

test("each public page address maps to its family; every other path to none", () => {
  const cases: Record<string, string | null> = {
    "/": "home", "/feed": "home", "/coin/0xabc": "coin", "/presale": "presale",
    "/presale/7": "presale", "/competitions": "competitions", "/competitions/s1": "competitions",
    "/@kai": "profile", "/crew/kai": "profile", "/p/a-1": "post",
    "/crew/kai/followers": null, "/claims": null, "/settings": null, "/bonding": null, "/api/social/me": null,
  };
  for (const [path, family] of Object.entries(cases)) assert.equal(pageCacheFamily(path), family, path);
});

test("Home has one twin per layout, which maps back to `/`; no other page has one", () => {
  for (const layout of ["phone", "wide"] as const) {
    for (const path of ["/", "/feed"]) assert.equal(sharedPageTwin(path, layout), `/shared-page/feed/${layout}`, path);
    assert.equal(sharedPagePublicPath(`/shared-page/feed/${layout}`), "/", layout);
    // The spike's `/bonding` twin went with its page.
    for (const path of ["/coin/0xabc", "/bonding", "/shared-page/feed/phone"]) assert.equal(sharedPageTwin(path, layout), null, path);
  }
  for (const path of ["/shared-page/feed", "/shared-page/feed/tablet", "/shared-page/feed/phone/x", "/shared-page/bonding", "/"]) {
    assert.equal(sharedPagePublicPath(path), null, path);
  }
});

test("no component reads the raw path: a twin's own address would paint another shell than the browser hydrates", () => {
  const source = new URL("../../", import.meta.url);
  const readers = globSync("**/*.{ts,tsx}", { cwd: source })
    .filter((file) => !/\.test\.tsx?$/.test(file) && /import \{[^}]*\busePathname\b[^}]*\}/.test(readFileSync(new URL(file, source), "utf8")));
  assert.deepEqual(readers, ["components/ui-libraries/use-public-pathname.ts"], "use usePublicPathname");
});

test("a page request is anonymous only with no query, no credential and only allowlisted cookies", () => {
  const request = (headers: Record<string, string> = {}, method = "GET", search = "") =>
    ({ method, search, headers: new Headers(headers) });
  assert.ok(isAnonymousPageRequest(request()));
  assert.ok(isAnonymousPageRequest(request({}, "HEAD")));
  assert.ok(isAnonymousPageRequest(request({ cookie: "__Host-blast_gate=a; __Host-blast_referral=kai" })));
  assert.ok(isAnonymousPageRequest(request({ cookie: "blast_gate=a" })));
  // Every visitor gets this one on the first page; without it here a second visit loses the ready copy.
  assert.ok(isAnonymousPageRequest(request({ cookie: `__Host-blast_gate=a; ${VISITOR_COOKIE_NAME}=7d1c` })));
  assert.ok(!isAnonymousPageRequest(request({}, "POST")));
  assert.ok(!isAnonymousPageRequest(request({}, "GET", "?ref=kai")));
  assert.ok(isAnonymousPageRequest(request({ "sec-fetch-dest": "document" })));
  // Next hides `?_rsc=` and the router headers from the proxy; a router fetch still says `empty`.
  assert.ok(!isAnonymousPageRequest(request({ "sec-fetch-dest": "empty" })));
  assert.ok(!isAnonymousPageRequest(request({ authorization: "Bearer x" })));
  for (const cookie of ["privy-token=x", "blast_member=1", "blast_strict=1", "__Host-blast_gate=a; unknown=1", "blast.home=x"]) {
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
  assert.deepEqual(twins, ["(app)/(social)/shared-page/feed/[layout]/page.tsx"]);
  for (const twin of twins) {
    const source = readFileSync(new URL(twin, appRoot), "utf8");
    assert.match(source, /export const dynamic = "force-static";/, twin);
    assert.match(source, /export const revalidate = \d+;/, twin);
    assert.doesNotMatch(source, /next\/headers|searchParams|cookies\(|headers\(/, `${twin}: reads no request`);
    assert.doesNotMatch(source, /relay\.ts"/, `${twin}: no relay import; it reads through readShared*`);
    assert.doesNotMatch(source, /import (?!type )\w|import \* as/, `${twin}: named imports only, so the check below sees every name`);
    assert.match(source, /readSharedHomeBoard\(/, `${twin}: a failed read shows the last good board (shared-home.test.ts)`);
    // Backend reads go through the `readShared*` readers, which sign SHARED_RENDER_ADDRESS.
    for (const [, names] of source.matchAll(/import \{([^}]*)\} from "#web\/lib\/backend-api\//g)) {
      for (const name of names!.split(",").map((part) => part.trim()).filter(Boolean)) {
        assert.match(name, /^readShared/, `${twin}: ${name}`);
      }
    }
  }
});
