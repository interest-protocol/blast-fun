#!/usr/bin/env node
// Checks a deployed site's shared page copies (docs/security/page-cache.md):
//   node scripts/check-page-cache.mjs --origin https://blast-v2-<id>-interest-protocol.vercel.app --family home
// Home is the only family with a twin route; U1 fails for the others.
// Use the dev build's own vercel.app address: dev.blast.fun's password page answers no-store.
// U4 here covers only the request rule; the browser pass in the doc covers the rest.
// Prints one pass/fail line per check and exits with the number of failures.
// It sends only anonymous requests and made-up cookies: no account is needed.
// U8 waits out `--revalidate` (the twin's seconds) once per header, so it takes about five minutes, plus any firewall waits.
// U8 retries a poisoned request up to three times when another visitor starts the rebuild first; a line that
// still fails with `trigger=HIT` and `leaked=false` lost that race, not a leak. On a busy site a STALE trigger
// can join someone else's rebuild, so only a quiet dev-build run proves the poisoned request drove it.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const FAMILY_PATHS = {
  home: "/",
  presale: "/presale",
  competitions: "/competitions",
};
// The twin routes of a public path; `sharedPageTwin` in apps/web/src/lib/web-security/page-cache.ts
// is the source. Home has one twin per layout. A family with no twin yet gets `/shared-page<path>`,
// which must answer 404 like any unknown twin.
const twinPaths = (publicPath) => publicPath === "/" || publicPath === "/feed" ? ["/shared-page/feed/wide", "/shared-page/feed/phone"] : [`/shared-page${publicPath}`];
const PHONE = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148" };

const { values } = parseArgs({
  options: {
    origin: { type: "string" },
    family: { type: "string", default: "home" },
    path: { type: "string" },
    revalidate: { type: "string", default: "30" },
  },
});
if (!values.origin) {
  console.error("Usage: node scripts/check-page-cache.mjs --origin <https://site> [--family <name>] [--path </page>] [--revalidate <seconds>]");
  process.exit(2);
}
const origin = new URL(values.origin).origin;
const revalidate = Number(values.revalidate);
if (!Number.isFinite(revalidate) || revalidate <= 0) {
  console.error("--revalidate must be the twin's revalidate in seconds.");
  process.exit(2);
}
const path = values.path ?? FAMILY_PATHS[values.family];
if (!path) {
  console.error(`No default path for ${values.family}; pass --path.`);
  process.exit(2);
}

const cache = (response) => response.headers.get("x-vercel-cache") ?? "none";
const hasNonce = (response) => /'nonce-/.test(response.headers.get("content-security-policy") ?? "");
const gateCookie = (response) =>
  response.headers.getSetCookie().find((cookie) => /^(__Host-)?blast_gate=/.test(cookie))?.split(";")[0] ?? null;
const served = (response) => cache(response) === "HIT" || cache(response) === "STALE";

// The production firewall rate-limits one address (429, `x-vercel-mitigated: deny`),
// and a full run sends more than its limit: wait it out and ask again.
let throttled = 0;
async function request(url, init) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, init);
    if (response.status !== 429 || response.headers.get("x-vercel-mitigated") !== "deny" || attempt === 10) return response;
    throttled += 1;
    await response.body?.cancel();
    await sleep(Math.min(Number(response.headers.get("retry-after")) || 15, 60) * 1000);
  }
}

async function page(headers = {}, suffix = "") {
  const response = await request(origin + path + suffix, { headers, redirect: "manual" });
  return { response, body: await response.text() };
}

/** Anonymous requests until one is served from a stored copy (at most `tries`). */
async function warm(headers = {}, tries = 4) {
  let last;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    last = await page(headers);
    if (served(last.response)) return last;
  }
  return last;
}

const results = [];
function report(id, pass, detail) {
  results.push(pass);
  console.log(`${id} ${pass ? "pass" : "FAIL"} ${detail}`);
}

// U1: a stored copy answers an anonymous request, with the nonce-free policy.
for (const [label, headers] of twinPaths(path).length > 1 ? [["wide", {}], ["phone", PHONE]] : [["page", {}]]) {
  const first = await warm(headers);
  // The stored answer must not vary on Cookie: the proxy, not the cache key, keeps
  // signed-in visitors off it.
  const vary = first.response.headers.get("vary") ?? "";
  report("U1", served(first.response) && !hasNonce(first.response) && !/cookie/i.test(vary),
    `${path} ${label}: x-vercel-cache=${cache(first.response)} nonce=${hasNonce(first.response)} vary=${vary || "none"}`);
}

// U2: a request with any cookie off the allowlist is never a stored copy and keeps its nonce.
for (const cookie of ["privy-token=synthetic", "blast_member=1", "blast_strict=1"]) {
  await page();
  const personal = await page({ cookie });
  report("U2", !served(personal.response) && hasNonce(personal.response),
    `${cookie.split("=")[0]}: x-vercel-cache=${cache(personal.response)} nonce=${hasNonce(personal.response)}`);
}

// U2: the twin address and its flight payload answer 404 to a signed-in visitor.
for (const twin of twinPaths(path)) {
  for (const suffix of ["", ".rsc"]) {
    const response = await request(origin + twin + suffix, { headers: { cookie: "privy-token=synthetic" }, redirect: "manual" });
    report("U2", response.status === 404 && hasNonce(response), `${twin}${suffix} signed-in: status=${response.status} nonce=${hasNonce(response)}`);
  }
  // Next drops `.rsc` before the proxy, so an anonymous request for the twin's
  // payload gets the public copy's flight data. Pinned so a Next upgrade that
  // changes it shows up here.
  const payload = await request(origin + twin + ".rsc", { redirect: "manual" });
  report("U2", payload.status === 200 && !hasNonce(payload) && (payload.headers.get("content-type") ?? "").startsWith("text/x-component"),
    `${twin}.rsc anonymous: status=${payload.status} type=${payload.headers.get("content-type")} nonce=${hasNonce(payload)}`);
}

// U4: a client navigation or prefetch (the router's fetch says Sec-Fetch-Dest: empty) takes the strict page.
const navigation = { rsc: "1", "sec-fetch-dest": "empty" };
await page(navigation, `?_rsc=${randomUUID().slice(0, 5)}`);
const routed = await page(navigation, `?_rsc=${randomUUID().slice(0, 5)}`);
report("U4", !served(routed.response) && !routed.body.includes("shared-page"),
  `navigation: x-vercel-cache=${cache(routed.response)} twin segment=${routed.body.includes("shared-page")}`);

// U3: each stored answer carries its own freshly signed gate cookie, and it opens the API.
const one = await warm();
const two = await warm();
const [cookieOne, cookieTwo] = [gateCookie(one.response), gateCookie(two.response)];
// The gate refuses with 401 and `X-Blast-Gate`; the same request with each cookie
// must get past it. Any other route answer counts (a backend outage is not a gate
// failure), but not a platform refusal (403, 429) or a gate error body.
const apiPath = `${origin}/api/social/feed?limit=1`;
const refused = await request(apiPath);
async function opens(cookie) {
  if (!cookie) return { pass: false, status: "none" };
  const response = await request(apiPath, { headers: { cookie } });
  const body = await response.text();
  const pass = ![401, 403, 429].includes(response.status) && !response.headers.has("x-blast-gate") && !/"error":"gate_/.test(body);
  return { pass, status: response.status };
}
const [apiOne, apiTwo] = [await opens(cookieOne), await opens(cookieTwo)];
report("U3", served(one.response) && served(two.response) && cookieOne !== null && cookieTwo !== null && cookieOne !== cookieTwo
  && refused.status === 401 && refused.headers.get("x-blast-gate") === "required" && apiOne.pass && apiTwo.pass,
  `two hits: distinct=${cookieOne !== cookieTwo} api without cookie=${refused.status} with=${apiOne.status},${apiTwo.status}`);

// U5: a query string always takes the strict page.
for (const suffix of ["?ref=x", `?q=${randomUUID().slice(0, 8)}`]) {
  await page({}, suffix);
  const again = await page({}, suffix);
  report("U5", !served(again.response) && hasNonce(again.response),
    `${suffix}: x-vercel-cache=${cache(again.response)} nonce=${hasNonce(again.response)}`);
}

// U8: request headers never change what later visitors get.
const marker = `poison${randomUUID().replaceAll("-", "")}`;
const poison = {
  referer: `https://${marker}.example/`,
  "sec-purpose": `prefetch;${marker}`,
  "x-nonce": marker,
  "content-security-policy": `script-src 'nonce-${marker}'`,
  "x-blast-profile-rewrite": "1",
  accept: `text/${marker}`,
  "accept-language": marker,
  "x-forwarded-host": `${marker}.example`,
  // Router headers Next restores after the proxy: a rebuild they start must not
  // store the flight payload as the page.
  rsc: "1",
};
const carries = ({ response, body }) =>
  body.includes(marker) || (response.headers.get("content-security-policy") ?? "").includes(marker);
const isPage = ({ response }) => (response.headers.get("content-type") ?? "").startsWith("text/html");

// Control: poisoned requests against a fresh stored copy.
for (const [name, value] of Object.entries(poison)) await page({ [name]: value });
let leaked = 0;
for (let attempt = 0; attempt < 3; attempt += 1) {
  const clean = await page();
  if (carries(clean) || !isPage(clean)) leaked += 1;
}
report("U8", leaked === 0, `fresh copy: ${Object.keys(poison).length} headers sent, clean answers carrying them: ${leaked}`);

// Each poisoned request arrives just after the copy goes stale, so it starts the
// rebuild (x-vercel-cache=STALE); clean requests then read the rebuilt copy.
// A young `age` shows the clean read is the copy this rebuild stored.
// On a busy page another visitor can start the rebuild first (trigger=HIT), so
// the request is timed from the copy's `age` and retried up to three times.
async function rebuildWith(headers) {
  let trigger;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const probe = await page();
    // A clean read after an earlier poisoned try: a leak here ends the retries.
    if (carries(probe) || !isPage(probe)) return { trigger: probe, leaked: true };
    const age = Number(probe.response.headers.get("age") ?? Number.NaN);
    const wait = cache(probe.response) === "HIT" && Number.isFinite(age) ? Math.max(0, revalidate - age) + 0.5 : revalidate + 2;
    await sleep(wait * 1000);
    trigger = await page(headers);
    if (cache(trigger.response) === "STALE" || carries(trigger)) break;
  }
  return { trigger, leaked: carries(trigger) };
}
for (const [name, value] of Object.entries(poison)) {
  const rebuild = await rebuildWith({ [name]: value });
  const { trigger } = rebuild;
  let clean;
  // Every clean read counts, not only the last: a visitor who got poison mid-rebuild is a leak.
  let leaked = rebuild.leaked;
  for (let poll = 0; poll < 4; poll += 1) {
    await sleep(2000);
    clean = await page();
    leaked ||= carries(clean) || !isPage(clean);
    if (cache(clean.response) === "HIT") break;
  }
  const age = Number(clean.response.headers.get("age") ?? Number.NaN);
  const rebuilt = cache(trigger.response) === "STALE" && cache(clean.response) === "HIT" && age <= 6;
  report("U8", rebuilt && !leaked,
    `${name} on a rebuild: trigger=${cache(trigger.response)} clean=${cache(clean.response)} age=${age} leaked=${leaked}`);
}

const failures = results.filter((pass) => !pass).length;
console.log(`${failures} failure(s)${throttled ? `; waited out the firewall rate limit ${throttled} time(s)` : ""}`);
process.exit(failures);
