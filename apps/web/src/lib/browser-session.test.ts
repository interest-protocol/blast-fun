import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createGateAwareFetch } from "./api-gate-client.ts";
import { documentVersion, rotateSession, sessionChanged, SESSION_HEADER, SESSION_VERSION, staleSession } from "./browser-session.ts";

test("only the current tab version can use the browser's new session", () => {
  const headers = new Headers({ cookie: `other=1; ${SESSION_VERSION}=new` });
  assert.equal(staleSession(headers, "POST"), true);
  headers.set(SESSION_HEADER, "old");
  for (const method of ["GET", "POST", "DELETE", "PUT"]) assert.equal(staleSession(headers, method), true);
  headers.set(SESSION_HEADER, "new");
  assert.equal(staleSession(headers, "DELETE"), false);
  headers.delete("cookie");
  assert.equal(staleSession(headers, "POST"), true);
  assert.equal(staleSession(new Headers(), "GET"), false);
});

test("an older tab never adopts a replacement cookie on its next social request", async () => {
  const first = new JSDOM("", { url: "https://blast.test" });
  const second = new JSDOM("", { url: "https://blast.test", cookieJar: first.cookieJar });
  const tab = (dom: JSDOM) => Object.assign(globalThis, { document: dom.window.document, window: dom.window });
  const send = createGateAwareFetch(async (_, init) => {
    const headers = new Headers(init?.headers);
    headers.set("cookie", document.cookie);
    return new Response(null, { status: staleSession(headers, init?.method ?? "GET") ? 401 : 200 });
  });
  try {
    const routes = ["/api/social/me", "/api/presale/sponsor", "/api/presale/sponsor/test/execute",
      "/api/analytics/activity", "/api/account/settings", "/api/presale/allowlists"];
    tab(first);
    assert.equal(documentVersion(), "");
    tab(second);
    rotateSession();
    assert.equal((await send("/api/social/me", { method: "DELETE" })).status, 200);
    for (const route of routes) assert.equal((await send(route, { method: "POST" })).status, 200);
    tab(first);
    assert.equal(sessionChanged(), true);
    rotateSession();
    assert.equal((await send("/api/social/me")).status, 401);
    for (const route of routes) {
      assert.equal((await send(route, { method: "POST" })).status, 401);
    }
    tab(second);
    assert.equal(sessionChanged(), false);
  } finally {
    first.window.close();
    second.window.close();
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "window");
  }
});
