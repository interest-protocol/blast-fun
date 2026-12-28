import assert from "node:assert/strict";
import test from "node:test";
import { frontendClientAddress, frontendClientCountry, frontendIngress, ingressHeaders } from "./frontend-ingress.ts";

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

test("a client-sent Cloudflare address or key never replaces Vercel's address", () => {
  const ingress = frontendIngress({ VERCEL: "1", NODE_ENV: "production" });
  const request = new Request("https://www.blast.fun/api/social/prices", {
    headers: { "cf-connecting-ip": "203.0.113.66", "x-blast-cloudflare-key": "c".repeat(40), "x-vercel-forwarded-for": "192.0.2.50" },
  });
  assert.equal(frontendClientAddress(request, ingress), "192.0.2.50");
});

test("a relay read rebuilt from a page request carries only the headers that pick the address", () => {
  const source = new Headers({
    "cf-connecting-ip": "203.0.113.7",
    "x-vercel-forwarded-for": "198.41.128.1",
    "x-blast-cloudflare-key": "k".repeat(32),
    cookie: "privy-token=x",
    "x-forwarded-for": "192.0.2.9",
  });
  assert.deepEqual(
    [...ingressHeaders(source).keys()].sort(),
    ["x-vercel-forwarded-for"],
  );
});

test("a visitor's country is Vercel's two letters, and nothing else counts", () => {
  const from = (country: string | null, environment: Record<string, string> = { VERCEL: "1" }) =>
    frontendClientCountry(new Request("https://frontend.test", { headers: country === null ? {} : { "x-vercel-ip-country": country } }), frontendIngress(environment));
  assert.equal(from("PT"), "PT");
  for (const unknown of [null, "", "pt", "PRT", "PT, US"]) assert.equal(from(unknown), null);
  assert.equal(from("PT", { NODE_ENV: "test" }), null);
});
