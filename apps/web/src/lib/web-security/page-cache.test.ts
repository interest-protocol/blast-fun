import assert from "node:assert/strict";
import test from "node:test";

import {
  anonymousRequestHeaders,
  isAnonymousPageRequest,
  pageCacheFamily,
  parsePageCacheFamilies,
  sharedPagePublicPath,
  sharedPageTwin,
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
  assert.equal(sharedPageTwin("/feed"), null);
  assert.equal(sharedPagePublicPath("/shared-page/bonding"), "/bonding");
  assert.equal(sharedPagePublicPath("/shared-page/feed"), null);
});

test("a page request is anonymous only with no query, no credential and only allowlisted cookies", () => {
  const request = (headers: Record<string, string> = {}, method = "GET", search = "") =>
    ({ method, search, headers: new Headers(headers) });
  assert.ok(isAnonymousPageRequest(request()));
  assert.ok(isAnonymousPageRequest(request({}, "HEAD")));
  assert.ok(isAnonymousPageRequest(request({ cookie: "__Host-blast_gate=a; __Host-blast_referral=kai" })));
  assert.ok(isAnonymousPageRequest(request({ cookie: "blast_gate=a" })));
  assert.ok(!isAnonymousPageRequest(request({}, "POST")));
  assert.ok(!isAnonymousPageRequest(request({}, "GET", "?ref=kai")));
  assert.ok(!isAnonymousPageRequest(request({}, "GET", "?_rsc=1")));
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
