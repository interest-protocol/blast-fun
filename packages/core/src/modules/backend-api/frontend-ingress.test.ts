import assert from "node:assert/strict";
import test from "node:test";
import { CLOUDFLARE_KEY_HEADER, frontendClientAddress, frontendIngress, ingressHeaders } from "./frontend-ingress.ts";

test("frontend proof address comes from a single asserted platform header, never caller fallbacks", () => {
  const request = (
    headers: Record<string, string>,
    origin = "https://frontend.test",
  ) => new Request(origin, { headers });
  const spoof = { "x-forwarded-for": "192.0.2.9", "x-real-ip": "192.0.2.8" };
  const vercel = frontendIngress({ VERCEL: "1", NODE_ENV: "production" });
  assert.equal(frontendClientAddress(request(spoof), vercel), null);
  assert.equal(
    frontendClientAddress(request({ ...spoof, "x-vercel-forwarded-for": "192.0.2.1" }), vercel),
    "192.0.2.1",
  );
  for (const invalid of ["192.0.2.1,192.0.2.2", "garbage", "", "192.0.2.1:80"])
    assert.equal(
      frontendClientAddress(request({ ...spoof, "x-vercel-forwarded-for": invalid }), vercel),
      null,
    );
  assert.equal(
    frontendClientAddress(request({ "x-vercel-forwarded-for": "192.0.2.1" }), frontendIngress({})),
    null,
  );
  assert.equal(
    frontendClientAddress(request(spoof, "http://127.0.0.1"), frontendIngress({ NODE_ENV: "test" })),
    "127.0.0.1",
  );
  assert.equal(
    frontendClientAddress(request(spoof, "http://127.0.0.1"), frontendIngress({ NODE_ENV: "production" })),
    null,
  );
});

test("Cloudflare's visitor address is used only on requests that carry our Cloudflare key", () => {
  const secret = "c".repeat(40);
  const request = (headers: Record<string, string>) => new Request("https://www.blast.fun/api/social/prices", { headers });
  const edge = "198.41.128.1"; // the Cloudflare address Vercel sees once Cloudflare proxies the site
  const visitor = { "cf-connecting-ip": "203.0.113.7", "x-vercel-forwarded-for": edge };

  // Grey-clouded: no secret is configured, so Cloudflare's header and any key are ignored.
  const grey = frontendIngress({ VERCEL: "1", NODE_ENV: "production" });
  assert.equal(frontendClientAddress(request({ ...visitor, [CLOUDFLARE_KEY_HEADER]: secret }), grey), edge);

  // Orange-clouded: the key proves the request came through our zone, so the visitor's address is used.
  const orange = frontendIngress({ VERCEL: "1", NODE_ENV: "production", BLAST_CLOUDFLARE_SECRET: secret });
  assert.equal(frontendClientAddress(request({ ...visitor, [CLOUDFLARE_KEY_HEADER]: secret }), orange), "203.0.113.7");
  assert.equal(
    frontendClientAddress(request({ "cf-connecting-ip": "2001:db8::1", "x-vercel-forwarded-for": edge, [CLOUDFLARE_KEY_HEADER]: secret }), orange),
    "2001:db8::1",
  );
  // With the key but no single valid Cloudflare address there is no address, never Cloudflare's own.
  for (const invalid of [undefined, "", "203.0.113.7, 198.51.100.1", "garbage"]) {
    const headers: Record<string, string> = { "x-vercel-forwarded-for": edge, [CLOUDFLARE_KEY_HEADER]: secret };
    if (invalid !== undefined) headers["cf-connecting-ip"] = invalid;
    assert.equal(frontendClientAddress(request(headers), orange), null, String(invalid));
  }

  // A direct hit on Vercel, with a made-up Cloudflare address and no key or a wrong one, keeps Vercel's address.
  for (const key of [undefined, "", "c".repeat(39), `${secret}c`, "wrong"]) {
    const headers: Record<string, string> = { "cf-connecting-ip": "203.0.113.66", "x-vercel-forwarded-for": "192.0.2.50" };
    if (key !== undefined) headers[CLOUDFLARE_KEY_HEADER] = key;
    assert.equal(frontendClientAddress(request(headers), orange), "192.0.2.50", String(key));
  }
  // The key sent twice arrives joined, and never matches.
  const twice = new Headers({ "cf-connecting-ip": "203.0.113.66", "x-vercel-forwarded-for": "192.0.2.50" });
  twice.append(CLOUDFLARE_KEY_HEADER, secret);
  twice.append(CLOUDFLARE_KEY_HEADER, secret);
  assert.equal(frontendClientAddress(new Request("https://www.blast.fun/", { headers: twice }), orange), "192.0.2.50");

  for (const bad of ["short", `${secret}\n`, ` ${secret}`, `${secret} x`]) {
    assert.throws(() => frontendIngress({ VERCEL: "1", BLAST_CLOUDFLARE_SECRET: bad }), /BLAST_CLOUDFLARE_SECRET/, JSON.stringify(bad));
  }
});

test("a relay read rebuilt from a page request carries only the headers that pick the address", () => {
  const source = new Headers({
    "cf-connecting-ip": "203.0.113.7",
    "x-vercel-forwarded-for": "198.41.128.1",
    [CLOUDFLARE_KEY_HEADER]: "k".repeat(32),
    cookie: "privy-token=x",
    "x-forwarded-for": "192.0.2.9",
  });
  assert.deepEqual(
    [...ingressHeaders(source).keys()].sort(),
    ["cf-connecting-ip", CLOUDFLARE_KEY_HEADER, "x-vercel-forwarded-for"].sort(),
  );
});
