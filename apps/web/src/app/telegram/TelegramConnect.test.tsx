import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { PrivySessionContext, privySessionValue, type PrivyRuntime } from "#web/components/auth/privy-session.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TelegramConnect } = await import("./TelegramConnect.tsx");
const { telegramClient } = await import("./client.ts");

const challenge = "84a28d7e-41f2-4c43-b30d-7c5023122694";
const grant = "0f27bc3a-98ad-4297-88bf-73ffee1cf0fa";
const code = "c0839d90be7ae019";
const status = {
  linked: false, grantId: null, address: "0x" + "1".repeat(64), botUsername: "ExampleBot", clientId: "123",
};

function mount(t: TestContext) {
  const view = document.createElement("div");
  const root = createRoot(view);
  const login = t.mock.fn();
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    view, login,
    async session(id?: string) {
      const runtime = {
        authenticated: !!id, user: id ? { id } : null, login, getAccessToken: async () => id,
      } as unknown as PrivyRuntime;
      const session = privySessionValue(runtime, true, async () => runtime, () => () => {});
      await act(async () => root.render(<PrivySessionContext value={session}><TelegramConnect /></PrivySessionContext>));
    },
    async enter(value: string) {
      const field = view.querySelector("input");
      assert.ok(field);
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    },
    async click(label: string) {
      const control = Array.from(view.querySelectorAll("button")).find((button) => button.textContent === label);
      assert.ok(control, view.textContent ?? "");
      await act(async () => control.click());
    },
  };
}

test("existing Privy login, consent, private bot code and grant-specific revoke", async (t) => {
  const { click, session, view, login, enter } = mount(t);
  let linked = false;
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/social/telegram");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer user");
    assert.equal(init.cache, "no-store");
    if (init.method !== "POST") return Response.json({ ...status, linked, grantId: linked ? grant : null });
    assert.equal(new Headers(init.headers).get("content-type"), "application/json");
    const payload = JSON.parse(String(init.body));
    requests.push(payload);
    if (payload.action === "confirm") linked = true;
    if (payload.action === "disconnect") linked = false;
    return Response.json(payload.action === "start" ? { challenge } : { ok: true });
  });

  await session();
  await click("Sign in to Blast");
  assert.deepEqual(login.mock.calls[0]?.arguments, [{ disableSignup: true, loginMethods: ["email", "google", "twitter"] }]);
  await session("user");
  assert.deepEqual(requests, []);
  await click("Allow balance access");
  assert.match(view.textContent!, /your own private chat/);
  assert.equal(view.querySelector("a")?.href, "https://t.me/ExampleBot?start=" + challenge);
  for (const invalid of ["123", code.toUpperCase(), "https://t.me/" + code]) {
    await enter(invalid);
    await click("Connect Telegram");
    assert.equal(requests.length, 1);
  }
  await enter(" " + code + " ");
  assert.equal(requests.length, 1);
  await click("Connect Telegram");
  assert.equal(view.querySelector("input"), null);
  assert.equal(view.querySelector("a")?.href, "https://t.me/ExampleBot");
  await click("Disconnect");
  assert.match(view.textContent!, /Share your balance/);
  assert.deepEqual(requests, [
    { action: "start", address: status.address },
    { action: "confirm", challenge, code, approved: true },
    { action: "disconnect", grantId: grant },
  ]);
});

test("rejecting a code clears it for retry, and changing Privy accounts drops the whole challenge", async (t) => {
  const { click, enter, session, view } = mount(t);
  const calls = t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    if (!init.body) return Response.json(status);
    if (JSON.parse(String(init.body)).action === "start") return Response.json({ challenge });
    return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
  });
  await session("first");
  await click("Allow balance access");
  await enter(code);
  await click("Connect Telegram");
  assert.match(view.textContent!, /Check the code/);
  assert.equal(view.querySelector("input")?.value, "");
  await enter(code);
  await session("second");
  assert.equal(calls.mock.callCount(), 5);
  assert.match(view.textContent!, /Share your balance/);
  assert.equal(view.querySelector("a"), null);
  assert.equal(view.querySelector("input"), null);
});

for (const activationWon of [false, true]) {
  test("cancel a pending link and recheck status" + (activationWon ? " when a new grant wins" : ""), async (t) => {
    const { click, session, view } = mount(t);
    const attempts: unknown[] = [];
    t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
      if (!init.body) return Response.json(attempts.length && activationWon ? { ...status, grantId: grant, linked: true } : status);
      const body = JSON.parse(String(init.body));
      if (body.action === "start") return Response.json({ challenge });
      attempts.push(body);
      if (attempts.length === 1) throw Error("offline");
      if (activationWon) return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
      return Response.json({ ok: true });
    });
    await session("user");
    await click("Allow balance access");
    await click("Cancel link");
    assert.equal(view.querySelector("a"), null);
    assert.match(view.textContent!, /Cancellation unconfirmed/);
    await click("Retry cancellation");
    assert.match(view.textContent!, activationWon ? /Telegram connected/ : /Share your balance/);
    assert.deepEqual(attempts, Array(2).fill({ action: "cancel", challenge }));
  });
}

test("an unavailable Privy token never falls back to cookie authentication", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async () => Response.json(status));
  const client = telegramClient(async () => null, new AbortController().signal);
  await assert.rejects(client.status(), /unauthorized/);
  await assert.rejects(client.start(status.address), /unauthorized/);
  assert.equal(calls.mock.callCount(), 0);
});

for (const lost of ["confirm", "status", "both"] as const) {
  test("reconcile a committed grant after losing " + lost + " without resending the code", async (t) => {
    const { click, enter, session, view } = mount(t);
    let confirms = 0;
    let reads = 0;
    t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
      if (!init.body) {
        if (!confirms) return Response.json(status);
        if (++reads === 1 && lost !== "confirm") throw Error("offline");
        return Response.json({ ...status, linked: true, grantId: grant });
      }
      if (JSON.parse(String(init.body)).action === "start") return Response.json({ challenge });
      confirms++;
      if (lost !== "status") throw Error("offline");
      return Response.json({ ok: true });
    });
    await session("user");
    await click("Allow balance access");
    await enter(code);
    await click("Connect Telegram");
    if (lost !== "confirm") {
      assert.match(view.textContent!, /Connection unconfirmed/);
      assert.match(view.textContent!, /Cancel link/);
      assert.equal(view.querySelector("input"), null);
      await click("Check status");
    }
    assert.match(view.textContent!, /Telegram connected/);
    assert.equal(confirms, 1);
  });
}
