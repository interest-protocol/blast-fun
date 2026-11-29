import assert from "node:assert/strict";
import test from "node:test";

import { mintGateToken, rotatingGateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";
import { EDGE_CACHE_HEADER, EDGE_KEY_HEADER, EDGE_PAGE_HEADER } from "@blast/core/lib/web-security/edge-page.ts";
import {
  CLOUDFLARE_ADDRESS_HEADER,
  CLOUDFLARE_KEY_HEADER,
  frontendClientAddress,
  frontendIngress,
} from "@blast/core/modules/backend-api/frontend-ingress.ts";

import { replacing } from "./stamp.ts";
import { handle, type Env, type Origin } from "./worker.ts";

// The nonce the origin's render made, as the cached copy carries it.
const RENDERED = "R".repeat(10) + "endered_-0123456789abcdefghijklmnop"; // 45 base64url characters
const PAGE_ORIGIN = "https://www.blast.fun";
const ENV: Env = { BLAST_PAGE_ORIGIN: PAGE_ORIGIN, BLAST_EDGE_SECRET: "e".repeat(32), BLAST_GATE_SECRET: "g".repeat(32) };
const URL_PAGE = "https://www.blast.fun/coin/0xabc";
const CSP = `default-src 'self'; script-src 'self' 'nonce-${RENDERED}' 'strict-dynamic'`;
// The nonce sits in attributes and in the server props React streams inside inline scripts.
const HTML = `<!DOCTYPE html><script nonce="${RENDERED}" src="/a.js"></script><p>é ✓</p><script nonce="${RENDERED}">self.__next_f.push([1,"{\\"nonce\\":\\"${RENDERED}\\"}"])</script>`;
const NONCE = new RegExp(`^[A-Za-z0-9_-]{${RENDERED.length}}$`); // as long as the render's, so byte lengths hold

function chunked(text: string, size: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

function edgePage(body: string = HTML, headers: Record<string, string> = {}): Response {
  return new Response(chunked(body, 7), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": CSP,
      "cache-control": "private, no-cache, no-store, max-age=0, must-revalidate",
      "content-length": String(new TextEncoder().encode(body).length),
      etag: '"stale"',
      [EDGE_PAGE_HEADER]: "1",
      [EDGE_CACHE_HEADER]: "max-age=10",
      ...headers,
    },
  });
}

type Call = Readonly<{ request: Request; init: Parameters<Origin>[1] }>;

function origin(answer: () => Response): { calls: Call[]; fetch: Origin } {
  const calls: Call[] = [];
  return { calls, fetch: async (request, init) => (calls.push({ request, init }), answer()) };
}

function visit(headers: Record<string, string> = {}, url = URL_PAGE): Request {
  return new Request(url, { headers: { accept: "text/html,application/xhtml+xml", ...headers } });
}

function nonceOf(response: Response): string {
  const match = /'nonce-([^']+)'/.exec(response.headers.get("content-security-policy") ?? "");
  assert.ok(match, "the policy keeps a nonce");
  return match[1]!;
}

test("the stream replaces every match whatever the chunk boundaries", async () => {
  const text = `${RENDERED}a${RENDERED}${RENDERED}é${RENDERED.slice(0, -1)}✓${RENDERED}`;
  const expected = text.replaceAll(RENDERED, "N");
  for (let size = 1; size <= text.length + 1; size++) {
    const tally = { copies: 0 };
    const out = await new Response(chunked(text, size).pipeThrough(replacing(RENDERED, "N", tally))).text();
    assert.equal(out, expected, `chunks of ${size} bytes`);
    assert.equal(tally.copies, 4);
  }
});

test("a shared page gets a fresh nonce per visit in its policy and every body occurrence", async () => {
  const upstream = origin(() => edgePage());
  const seen = new Set<string>();
  for (let visitNumber = 0; visitNumber < 3; visitNumber++) {
    const response = await handle(visit(), ENV, upstream.fetch);
    const nonce = nonceOf(response);
    const body = await response.text();
    assert.match(nonce, NONCE);
    assert.equal(body, HTML.replaceAll(RENDERED, nonce));
    assert.equal(new TextEncoder().encode(body).length, new TextEncoder().encode(HTML).length);
    assert.ok(!body.includes(RENDERED) && !response.headers.get("content-security-policy")!.includes(RENDERED));
    for (const name of [EDGE_PAGE_HEADER, EDGE_CACHE_HEADER, "content-length", "etag"]) assert.equal(response.headers.get(name), null, name);
    assert.match(response.headers.get("set-cookie") ?? "", /^__Host-blast_gate=v1\..+; HttpOnly; Secure; SameSite=Lax$/);
    seen.add(nonce);
  }
  assert.equal(seen.size, 3);
});

test("the shared request carries only the edge and ingress headers, Accept and User-Agent", async () => {
  const upstream = origin(() => edgePage());
  const secret = "c".repeat(32);
  const token = mintGateToken(rotatingGateKeys(ENV.BLAST_GATE_SECRET!, null));
  // Each of these would shape the copy everyone gets: a prefetch drops the coin page's first market, the rewrite marker skips a redirect.
  const shaping = {
    cookie: `__Host-blast_gate=${token}; __cf_bm=x`,
    "if-none-match": '"x"',
    range: "bytes=0-10",
    "sec-purpose": "prefetch",
    purpose: "prefetch",
    "x-blast-profile-rewrite": "1",
    "accept-language": "pt",
    "user-agent": "Mozilla/5.0 test",
    [EDGE_KEY_HEADER]: "forged",
    [CLOUDFLARE_KEY_HEADER]: "untrusted",
    [CLOUDFLARE_ADDRESS_HEADER]: "2001:db8::1",
  };
  await handle(visit(shaping), { ...ENV, BLAST_CLOUDFLARE_SECRET: secret }, upstream.fetch);
  const [{ request, init }] = upstream.calls as [Call];
  assert.deepEqual(
    [...request.headers.keys()].sort(),
    ["accept", "user-agent", "x-real-ip", EDGE_KEY_HEADER, CLOUDFLARE_ADDRESS_HEADER, CLOUDFLARE_KEY_HEADER].sort(),
  );
  assert.equal(request.headers.get(EDGE_KEY_HEADER), ENV.BLAST_EDGE_SECRET);
  assert.equal(request.headers.get("user-agent"), "Mozilla/5.0 test");
  assert.equal(request.headers.get("x-real-ip"), "2001:db8::1");
  assert.equal(
    frontendClientAddress(request, frontendIngress({ VERCEL: "1", BLAST_CLOUDFLARE_SECRET: secret })),
    "2001:db8::1",
  );
  assert.equal(request.redirect, "manual");
  assert.deepEqual(init?.cf, { cacheEverything: true, cacheTtlByStatus: { "300-599": -1 } });
});

test("an authenticated origin request keeps its visitor address when the page bypasses the cache", async () => {
  const secret = "c".repeat(32);
  const upstream = origin(() => Response.redirect("https://docs.blast.fun/"));
  const page = visit({
    cookie: "privy-token=example",
    [CLOUDFLARE_ADDRESS_HEADER]: "198.51.100.7",
    "x-real-ip": "192.0.2.1",
  });
  const response = await handle(page, { BLAST_PAGE_ORIGIN: PAGE_ORIGIN, BLAST_CLOUDFLARE_SECRET: secret }, upstream.fetch);
  const [{ request, init }] = upstream.calls as [Call];
  assert.equal(init, undefined);
  assert.equal(request.redirect, "manual");
  assert.equal(request.headers.get("cookie"), page.headers.get("cookie"));
  assert.equal(request.headers.get("x-real-ip"), "198.51.100.7");
  const ingress = frontendIngress({ VERCEL: "1", BLAST_CLOUDFLARE_SECRET: secret });
  assert.equal(frontendClientAddress(request, ingress), "198.51.100.7");
  assert.equal(
    frontendClientAddress(visit({ [CLOUDFLARE_ADDRESS_HEADER]: "198.51.100.7", "x-vercel-forwarded-for": "203.0.113.1" }), ingress),
    "203.0.113.1",
  );
  assert.equal(response.status, 302);
});

test("origin keys stay off other hosts, HTTP and requests without the ingress binding", async () => {
  const env = { ...ENV, BLAST_CLOUDFLARE_SECRET: "c".repeat(32) };
  const supplied = { [CLOUDFLARE_KEY_HEADER]: "untrusted", [EDGE_KEY_HEADER]: "untrusted" };
  for (const [url, bindings] of [
    ["https://other.example/coin/0xabc", env],
    ["http://www.blast.fun/coin/0xabc", { ...env, BLAST_PAGE_ORIGIN: "http://www.blast.fun" }],
    [URL_PAGE, { ...env, BLAST_PAGE_ORIGIN: undefined }],
    [URL_PAGE, { BLAST_PAGE_ORIGIN: PAGE_ORIGIN }],
  ] as const) {
    const upstream = origin(() => new Response());
    await handle(visit(supplied, url), bindings, upstream.fetch);
    const [{ request }] = upstream.calls as [Call];
    assert.equal(request.headers.get(CLOUDFLARE_KEY_HEADER), null);
    assert.equal(request.headers.get(EDGE_KEY_HEADER), null);
  }
});

test("the Worker refuses requests with an invalid ingress binding or missing visitor identity", async () => {
  const upstream = origin(() => new Response());
  const secret = "c".repeat(32);
  for (const [binding, address] of [[` ${secret}`, "198.51.100.7"], [secret, ""], [secret, "198.51.100.7, 192.0.2.1"]] as const) {
    const response = await handle(
      visit({ [CLOUDFLARE_ADDRESS_HEADER]: address }),
      { BLAST_PAGE_ORIGIN: PAGE_ORIGIN, BLAST_CLOUDFLARE_SECRET: binding },
      upstream.fetch,
    );
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(upstream.calls.length, 0);
});

test("a fresh gate cookie is not reissued", async () => {
  const token = mintGateToken(rotatingGateKeys(ENV.BLAST_GATE_SECRET!, null));
  const response = await handle(visit({ cookie: `__Host-blast_gate=${token}` }), ENV, origin(() => edgePage()).fetch);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("visitors with their own cookies, router requests and API calls go to the origin as they are", async () => {
  const requests = [
    visit({ cookie: "privy-token=abc", [EDGE_KEY_HEADER]: "forged" }),
    visit({ cookie: "blast.home=trending" }),
    visit({ authorization: "Bearer x" }),
    visit({ rsc: "1" }),
    visit({}, `${URL_PAGE}?_rsc=1`),
    visit({}, "https://www.blast.fun/p/robots.txt"),
    visit({}, "http://www.blast.fun/coin/0xabc"),
    visit({ "user-agent": "Twitterbot/1.0" }),
    visit({ "user-agent": "WhatsApp/2.23.20.0 A" }),
    visit({ accept: "application/json" }),
    new Request(URL_PAGE, { method: "POST", headers: { accept: "text/html" }, body: "x" }),
  ];
  for (const request of requests) {
    const upstream = origin(() => new Response("as is", { headers: { "set-cookie": "a=b" } }));
    const response = await handle(request, ENV, upstream.fetch);
    const [{ request: forwarded, init }] = upstream.calls as [Call];
    assert.equal(forwarded.headers.get(EDGE_KEY_HEADER), null);
    assert.equal(forwarded.headers.get("cookie"), request.headers.get("cookie"));
    assert.equal(init, undefined);
    assert.equal(await response.text(), "as is");
    assert.equal(response.headers.get("set-cookie"), "a=b");
  }
});

test("without both secrets the Worker only forwards", async () => {
  for (const env of [{}, { ...ENV, BLAST_EDGE_SECRET: "short" }, { BLAST_EDGE_SECRET: ENV.BLAST_EDGE_SECRET }]) {
    const upstream = origin(() => new Response("as is"));
    await handle(visit(), env, upstream.fetch);
    assert.equal(upstream.calls[0]!.request.headers.get(EDGE_KEY_HEADER), null);
  }
});

test("an edge page with no nonce, several nonces or a short nonce fails closed", async () => {
  const noNonce = edgePage("<p>hi</p>", { "content-security-policy": "default-src 'self'" });
  const several = edgePage(HTML, { "content-security-policy": `${CSP}; style-src 'nonce-${"Q".repeat(43)}'` });
  const short = edgePage("<script nonce=\"abc\"></script>", { "content-security-policy": "script-src 'nonce-abc'" });
  for (const answer of [noNonce, several, short]) {
    const response = await handle(visit(), ENV, origin(() => answer).fetch);
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.ok(!(await response.text()).includes(RENDERED));
  }
});

test("a page whose body never carries its policy's nonce is refused before any byte is sent", async () => {
  const response = await handle(visit(), ENV, origin(() => edgePage("<!DOCTYPE html><script src=\"/a.js\"></script>")).fetch);
  assert.equal(response.status, 502);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("injected markup with a guessed or stale nonce is never given the visitor's nonce", async () => {
  // Stored or reflected content cannot know the render's own nonce: it was made after the content was written.
  const guesses = ["P".repeat(43), "a".repeat(32), "Q".repeat(43)];
  const injected = guesses.map((guess) => `<script nonce="${guess}">steal()</script>`).join("");
  const response = await handle(visit(), ENV, origin(() => edgePage(HTML + injected)).fetch);
  const nonce = nonceOf(response);
  const body = await response.text();
  assert.equal(body, HTML.replaceAll(RENDERED, nonce) + injected, "only the render's own copies change");
  assert.equal(body.split(nonce).length - 1, HTML.split(RENDERED).length - 1);
  for (const guess of guesses) assert.doesNotMatch(response.headers.get("content-security-policy")!, new RegExp(guess));
});

test("an answer the origin did not mark is returned untouched, with no Worker gate cookie", async () => {
  const response = await handle(visit(), ENV, origin(() => new Response("origin page", { headers: { "content-security-policy": CSP } })).fetch);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(await response.text(), "origin page");
});

test("an edge redirect keeps its location and status", async () => {
  const redirect = new Response(null, { status: 308, headers: { location: "/coin/0xdef", [EDGE_PAGE_HEADER]: "1" } });
  const response = await handle(visit(), ENV, origin(() => redirect).fetch);
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/coin/0xdef");
  assert.equal(response.headers.get(EDGE_PAGE_HEADER), null);
});
