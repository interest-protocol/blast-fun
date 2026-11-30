import assert from "node:assert/strict";
import test from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest, NextResponse } from "next/server";
import { config } from "#web/proxy.ts";
import { isDevSite, protectDevSite } from "./dev-site-access.ts";

const password = "test-dev-password";
const url = "https://dev.blast.fun/";
const next = () => new NextResponse(null, { headers: { "Set-Cookie": "existing=1; Path=/" } });

function devRequest(headers: HeadersInit = {}): NextRequest {
  return new NextRequest(url, { headers: { host: "dev.blast.fun", ...Object.fromEntries(new Headers(headers)) } });
}

test("Next sends dev assets through the password gate while public assets bypass it", () => {
  const path = "/_next/static/chunks/app.js";
  assert.ok(unstable_doesMiddlewareMatch({ config, url: path, headers: { host: "dev.blast.fun" } }));
  assert.ok(!unstable_doesMiddlewareMatch({ config, url: path, headers: { host: "www.blast.fun" } }));
});

test("the exact dev hostname requires the password and fails closed if it is missing", () => {
  assert.ok(isDevSite(devRequest()));
  assert.ok(isDevSite(devRequest({ host: "Dev.Blast.Fun.:443" })));
  assert.ok(!isDevSite(devRequest({ host: "www.blast.fun" })));
  assert.ok(!isDevSite(devRequest({ host: "dev.blast.fun.example.com" })));

  const denied = protectDevSite(devRequest(), password, next);
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("www-authenticate") ?? "", /^Basic /);
  assert.equal(denied.headers.get("cache-control"), "private, no-store");
  assert.equal(protectDevSite(devRequest({ authorization: "Basic ZGV2Ondyb25n" }), password, next).status, 401);
  assert.equal(protectDevSite(devRequest(), null, next).status, 503);
});

test("a correct password issues a host-only cookie and preserves app authorization on later requests", () => {
  const authorization = `Basic ${Buffer.from(`dev:${password}`).toString("base64")}`;
  const accepted = protectDevSite(devRequest({ authorization }), password, (request) => {
    assert.equal(request.headers.get("authorization"), null);
    return next();
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get("vercel-cdn-cache-control"), "no-store");
  const [existing, session] = accepted.headers.getSetCookie();
  assert.equal(existing, "existing=1; Path=/");
  assert.match(session ?? "", /^__Host-blast-dev-access=\S+; Path=\/; Secure; HttpOnly; SameSite=Lax$/);

  const headers = { cookie: `${session!.split(";", 1)[0]}; app=1`, authorization: "Bearer wallet-token" };
  const request = devRequest(headers);
  const returned = protectDevSite(request, password, (admitted) => {
    assert.equal(admitted.headers.get("authorization"), "Bearer wallet-token");
    assert.equal(admitted.headers.get("cookie"), "app=1");
    return next();
  });
  assert.equal(returned.status, 200);
  assert.deepEqual(returned.headers.getSetCookie(), ["existing=1; Path=/"]);
  assert.equal(protectDevSite(devRequest(headers), "rotated-password", next).status, 401);
});
