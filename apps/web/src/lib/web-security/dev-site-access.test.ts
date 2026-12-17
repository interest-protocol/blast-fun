import assert from "node:assert/strict";
import test from "node:test";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest, NextResponse } from "next/server";
import { config } from "#web/proxy.ts";
import { isDevSite, protectDevSite } from "./dev-site-access.ts";

const password = "test-dev-password";
const origin = "https://dev.blast.fun";
const now = 1_795_000_000;
const next = () => new NextResponse(null, { headers: { "Set-Cookie": "existing=1; Path=/" } });

function devRequest(path = "/", init: NonNullable<ConstructorParameters<typeof NextRequest>[1]> = {}): NextRequest {
  return new NextRequest(`${origin}${path}`, {
    ...init,
    headers: { host: "dev.blast.fun", ...Object.fromEntries(new Headers(init.headers)) },
  });
}

function attempt(value: string, target: string, sender = origin): NextRequest {
  const body = new URLSearchParams({ password: value }).toString();
  return devRequest(`/_blast-dev-access?next=${encodeURIComponent(target)}`, {
    method: "POST",
    body,
    headers: {
      origin: sender,
      "content-type": "application/x-www-form-urlencoded",
    },
  });
}

test("Next sends dev assets through the password gate while public assets bypass it", () => {
  const path = "/_next/static/chunks/app.js";
  assert.ok(unstable_doesMiddlewareMatch({ config, url: path, headers: { host: "dev.blast.fun" } }));
  assert.ok(!unstable_doesMiddlewareMatch({ config, url: path, headers: { host: "www.blast.fun" } }));
});

test("only dev prompts for a password and a missing password setting fails closed", async () => {
  assert.ok(isDevSite(devRequest()));
  assert.ok(isDevSite(devRequest("/", { headers: { host: "Dev.Blast.Fun.:443" } })));
  assert.ok(!isDevSite(devRequest("/", { headers: { host: "www.blast.fun" } })));
  assert.ok(!isDevSite(devRequest("/", { headers: { host: "dev.blast.fun.example.com" } })));

  const denied = await protectDevSite(devRequest("/launch?ref=a", { headers: { accept: "text/html" } }), password, next);
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("cache-control"), "private, no-store");
  assert.match(await denied.text(), /action="\/_blast-dev-access\?next=%2Flaunch%3Fref%3Da"/);
  assert.equal((await protectDevSite(devRequest(), null, next)).status, 503);
  const dotted = await protectDevSite(devRequest("/launch", { headers: { host: "dev.blast.fun." } }), password, next);
  assert.equal(dotted.headers.get("location"), `${origin}/launch`);
});

test("only the correct password submitted on dev opens a same-site destination", async () => {
  const wrong = await protectDevSite(attempt("wrong", "/launch"), password, next, now);
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  assert.match(await wrong.text(), /Wrong password\. Try again\./);
  assert.equal((await protectDevSite(attempt(password, "/", "https://elsewhere.example"), password, next, now)).status, 403);
  assert.equal((await protectDevSite(attempt("x".repeat(1024), "/"), password, next, now)).status, 413);

  const attemptedExternal = await protectDevSite(attempt(password, "//elsewhere.example"), password, next, now);
  assert.equal(attemptedExternal.headers.get("location"), `${origin}/`);
});

test("the cookie admits the browser for 24 hours without extending the deadline or reaching the app", async () => {
  const accepted = await protectDevSite(attempt(password, "/launch?ref=a"), password, next, now);
  assert.equal(accepted.status, 303);
  assert.equal(accepted.headers.get("location"), `${origin}/launch?ref=a`);
  assert.equal(accepted.headers.get("vercel-cdn-cache-control"), "no-store");
  const [session] = accepted.headers.getSetCookie();
  assert.match(session ?? "", /^__Host-blast-dev-access=\S+; Path=\/; Expires=.+; Max-Age=86400; Secure; HttpOnly; SameSite=lax$/i);

  const headers = { cookie: `${session!.split(";", 1)[0]}; app=1`, authorization: "Bearer wallet-token" };
  const returned = await protectDevSite(devRequest("/", { headers }), password, (admitted) => {
    assert.equal(admitted.headers.get("authorization"), "Bearer wallet-token");
    assert.equal(admitted.headers.get("cookie"), "app=1");
    return next();
  }, now + 86_399);
  assert.equal(returned.status, 200);
  assert.deepEqual(returned.headers.getSetCookie(), ["existing=1; Path=/"]);
  assert.equal((await protectDevSite(devRequest("/", { headers }), password, next, now + 86_400)).status, 401);
  assert.equal((await protectDevSite(devRequest("/", { headers }), "rotated-password", next, now)).status, 401);
});

test("a published PnL card and its image open without the password so X can read them", async () => {
  const id = "a".repeat(64);
  for (const path of [`/card/pnl/${id}`, `/card/pnl/${id}?ref=nova`, `/card/pnl/${id}/image`]) {
    assert.equal((await protectDevSite(devRequest(path), password, next, now)).headers.get("set-cookie"), "existing=1; Path=/", path);
  }
  for (const path of [`/card/pnl/${"a".repeat(63)}`, `/card/pnl/${id}/other`, "/card/pnl", `/card/x/${id}`]) {
    assert.equal((await protectDevSite(devRequest(path), password, next, now)).status, 401, path);
  }
  assert.equal((await protectDevSite(devRequest(`/card/pnl/${id}`, { method: "POST" }), password, next, now)).status, 401);
});
