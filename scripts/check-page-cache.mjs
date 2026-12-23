#!/usr/bin/env node
// Checks a deployed site's shared page copies (docs/security/page-cache.md):
//   node scripts/check-page-cache.mjs --origin https://www.blast.fun --family home
// Home is the only family with a twin route; U1 fails for the others.
// U4 here covers only the request rule; the browser pass in the doc covers the rest.
// Prints one pass/fail line per check and exits with the number of failures.
// It sends only anonymous requests and made-up cookies: no account is needed.
// U8 waits out `--revalidate` (the twin's seconds) once per header, so it takes about five minutes.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const FAMILY_PATHS = {
  home: "/",
  presale: "/presale",
  competitions: "/competitions",
};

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

/** The twin addresses behind each page: Home has one per layout. */
const TWINS = { "/": ["/shared-page/feed/wide", "/shared-page/feed/phone"] }[path] ?? [`/shared-page${path}`];
const PHONE = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148" };

async function page(headers = {}, suffix = "") {
  const response = await fetch(origin + path + suffix, { headers, redirect: "manual" });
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
for (const [label, headers] of TWINS.length > 1 ? [["wide", {}], ["phone", PHONE]] : [["page", {}]]) {
  const first = await warm(headers);
  report("U1", served(first.response) && !hasNonce(first.response),
    `${path} ${label}: x-vercel-cache=${cache(first.response)} nonce=${hasNonce(first.response)}`);
}

// U2: a request with any cookie off the allowlist is never a stored copy and keeps its nonce.
for (const cookie of ["privy-token=synthetic", "blast_member=1", "blast_strict=1"]) {
  await page();
  const personal = await page({ cookie });
  report("U2", !served(personal.response) && hasNonce(personal.response),
    `${cookie.split("=")[0]}: x-vercel-cache=${cache(personal.response)} nonce=${hasNonce(personal.response)}`);
}

// U2: the twin address and its flight payload answer 404 to a signed-in visitor.
for (const twin of TWINS) {
  for (const [label, suffix, headers] of [["signed-in", "", { cookie: "privy-token=synthetic" }], ["signed-in payload", ".rsc", { cookie: "privy-token=synthetic" }]]) {
    const response = await fetch(origin + twin + suffix, { headers, redirect: "manual" });
    report("U2", response.status === 404, `${twin}${suffix} ${label}: status=${response.status}`);
  }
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
const api = cookieTwo
  ? await fetch(`${origin}/api/social/feed?limit=1`, { headers: { cookie: cookieTwo } })
  : null;
report("U3", served(one.response) && served(two.response) && cookieOne !== null && cookieTwo !== null && cookieOne !== cookieTwo && api?.status === 200,
  `two hits: distinct=${cookieOne !== cookieTwo} api=${api?.status ?? "none"}`);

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
};
const carries = ({ response, body }) =>
  body.includes(marker) || (response.headers.get("content-security-policy") ?? "").includes(marker);

// Control: poisoned requests against a fresh stored copy.
for (const [name, value] of Object.entries(poison)) await page({ [name]: value });
let leaked = 0;
for (let attempt = 0; attempt < 3; attempt += 1) if (carries(await page())) leaked += 1;
report("U8", leaked === 0, `fresh copy: ${Object.keys(poison).length} headers sent, clean answers carrying them: ${leaked}`);

// Each poisoned request arrives after the copy has gone stale, so it starts the
// rebuild (x-vercel-cache=STALE); clean requests then read the rebuilt copy.
// A young `age` shows the clean read is the copy this rebuild stored.
const staleAfter = (revalidate + 2) * 1000;
for (const [name, value] of Object.entries(poison)) {
  await sleep(staleAfter);
  const trigger = await page({ [name]: value });
  let clean;
  for (let poll = 0; poll < 4; poll += 1) {
    await sleep(2000);
    clean = await page();
    if (cache(clean.response) === "HIT") break;
  }
  const age = Number(clean.response.headers.get("age") ?? Number.NaN);
  const rebuilt = cache(trigger.response) === "STALE" && cache(clean.response) === "HIT" && age <= 6;
  report("U8", rebuilt && !carries(clean) && !carries(trigger),
    `${name} on a rebuild: trigger=${cache(trigger.response)} clean=${cache(clean.response)} age=${age} leaked=${carries(clean) || carries(trigger)}`);
}

const failures = results.filter((pass) => !pass).length;
console.log(`${failures} failure(s)`);
process.exit(failures);
