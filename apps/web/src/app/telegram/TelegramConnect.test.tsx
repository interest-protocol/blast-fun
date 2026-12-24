import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { openVerifiedSuiRecovery } from "#web/components/mission-control/privy-embedded-wallet.ts";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { PrivySessionContext, privySessionValue, type PrivyRuntime } from "#web/components/auth/privy-session.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TelegramConnect } = await import("./TelegramConnect.tsx");
const { telegramClient } = await import("#web/components/telegram/client.ts");

const challenge = "84a28d7e-41f2-4c43-b30d-7c5023122694";
const grant = "0f27bc3a-98ad-4297-88bf-73ffee1cf0fa";
const code = "c0839d90be7ae019";
const status = {
  linked: false, grantId: null, address: "0x" + "1".repeat(64), botUsername: "ExampleBot", clientId: "123",
};

function mount(t: TestContext, depositsEnabled = false) {
  const view = document.createElement("div");
  const root = createRoot(view);
  const login = t.mock.fn();
  const openSuiRecovery = t.mock.fn(async () => {});
  t.after(async () => { await act(async () => root.unmount()); });
  return {
    view, login, openSuiRecovery,
    async session(id?: string, linkedAccounts: (typeof owner & { externalId?: string })[] = [], refresh = async () => linkedAccounts) {
      const runtime = {
        authenticated: !!id, user: id ? { id, linkedAccounts } : null, login, getAccessToken: async () => id,
        openSuiRecovery: (...args: Parameters<PrivyRuntime["openSuiRecovery"]>) => openVerifiedSuiRecovery(...args, {
          activeUserId: () => id,
          refreshUser: async () => ({ id: id ?? "", linkedAccounts: await refresh() }),
          exportWallet: openSuiRecovery,
        }),
      } as unknown as PrivyRuntime;
      const session = privySessionValue(runtime, true, async () => runtime, () => () => {});
      await act(async () => root.render(<PrivySessionContext value={session}><TelegramConnect depositsEnabled={depositsEnabled} /></PrivySessionContext>));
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
  assert.match(view.textContent!, /balance checks and alerts/);
  assert.match(view.textContent!, /AI chat uses your Blast account credits/);
  assert.match(view.textContent!, /can’t trade or transfer funds/);
  await click("Continue to Telegram");
  assert.match(view.textContent!, /Read-only wallet access/);
  assert.match(view.textContent!, /AI chat uses your Blast account credits/);
  assert.match(view.textContent!, /your own private chat/);
  assert.equal(view.querySelector("a")?.href, "https://t.me/ExampleBot?start=" + challenge);
  assert.match(view.textContent!, /Paste your Blast code/);
  for (const invalid of ["123", code.toUpperCase(), "https://t.me/" + code]) {
    await enter(invalid);
    await click("Check the code");
    assert.equal(requests.length, 1);
  }
  await enter(" " + code + " ");
  assert.equal(requests.length, 1);
  await click("Connect Telegram");
  assert.equal(view.querySelector("input"), null);
  assert.equal(view.querySelector("a")?.href, "https://t.me/ExampleBot");
  await click("Disconnect");
  assert.match(view.textContent!, /Connect your private chat/);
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
  await click("Continue to Telegram");
  await enter(code);
  await click("Connect Telegram");
  assert.match(view.textContent!, /Check the code/);
  assert.equal(view.querySelector("input")?.value, "");
  await enter(code);
  await session("second");
  assert.equal(calls.mock.callCount(), 5);
  assert.match(view.textContent!, /Connect your private chat/);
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
    await click("Continue to Telegram");
    await click("Cancel link");
    assert.equal(view.querySelector("a"), null);
    assert.match(view.textContent!, /Cancellation unconfirmed/);
    await click("Retry cancellation");
    assert.match(view.textContent!, activationWon ? /Telegram connected/ : /Connect your private chat/);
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
    await click("Continue to Telegram");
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

const linked = { ...status, ownerRecoveryEnabled: true, linked: true, grantId: grant, telegramId: "123456789" };
const aiWallet = {
  address: "0x" + "a".repeat(64),
  balanceMist: "1234000000001",
  network: "sui:mainnet",
  depositEnabled: true,
  tradingEnabled: false,
};

test("only explicit confirmation creates the separate wallet and a lost POST is reconciled", async (t) => {
  const { click, session, view } = mount(t);
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    if (!init.body) {
      return Response.json({ ...linked, aiWallet: requests.length ? aiWallet : null });
    }
    requests.push(JSON.parse(String(init.body)));
    throw Error("offline");
  });

  await session("user");
  assert.match(view.textContent!, /Telegram ID 123456789/);
  await click("Create AI wallet");
  assert.match(view.textContent!, /no signing permission/);
  await click("Cancel");
  await click("Create AI wallet");
  assert.deepEqual(requests, []);
  await click("Confirm creation");
  assert.deepEqual(requests, [
    { action: "create_ai_wallet", grantId: grant, telegramId: linked.telegramId, approved: true },
  ]);
  assert.match(view.textContent!, /1,234\.000000001 SUI/);
  assert.match(view.textContent!, /Trading off/);
  assert.equal(view.textContent!.includes(aiWallet.address), false);
  assert.equal(view.querySelector('[title="Copy wallet address"]'), null);
});

test("checking an unconfirmed wallet creation never replays the write", async (t) => {
  const { click, session, view } = mount(t);
  let writes = 0;
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    if (init.body) {
      writes++;
      return Response.json({ ok: true });
    }
    if (++reads === 2) throw Error("offline");
    return Response.json({ ...linked, aiWallet: writes ? aiWallet : null });
  });
  await session("user");
  await click("Create AI wallet");
  await click("Confirm creation");
  assert.equal(view.textContent!.includes("Deposit SUI"), false);
  await click("Check connection");
  assert.match(view.textContent!, /Trading off/);
  assert.equal(writes, 1);
});

test("malformed wallet data hides creation and deposits while keeping disconnect usable", async (t) => {
  const { session, view } = mount(t);
  let response: unknown;
  t.mock.method(globalThis, "fetch", async () => Response.json(response));
  const cases = [
    { ...linked },
    { ...linked, telegramId: "", aiWallet: null },
    { ...linked, telegramId: undefined, aiWallet },
    ...[
      { network: "sui:testnet" },
      { address: status.address },
      { address: "0x" + "0".repeat(64) },
      { balanceMist: "-1" },
      { balanceMist: "18446744073709551616" },
      { depositEnabled: "true" },
      { tradingEnabled: true },
    ].map((patch) => ({ ...linked, aiWallet: { ...aiWallet, ...patch } })),
  ];
  for (const [index, item] of cases.entries()) {
    response = item;
    await session(String(index));
    assert.match(view.textContent!, /Disconnect/);
    assert.doesNotMatch(view.textContent!, /Create AI wallet|Trading off|Deposit SUI/);
  }
  response = { ...status, telegramId: linked.telegramId, aiWallet };
  await session("unlinked");
  assert.match(view.textContent!, /Connect your private chat/);
  assert.doesNotMatch(view.textContent!, /Create AI wallet|Trading off|Deposit SUI/);
});

test("deposit rechecks the verified address, copies only that wallet and clears it on refresh", async (t) => {
  const { click, session, view } = mount(t, true);
  const writes: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async (value: string) => writes.push(value) },
  });
  t.after(() => { Reflect.deleteProperty(navigator, "clipboard"); });
  const calls = t.mock.method(globalThis, "fetch", async () => Response.json({ ...linked, aiWallet }));
  await session("user");
  assert.equal(view.textContent!.includes(aiWallet.address), false);
  await click("Deposit SUI");
  assert.equal(calls.mock.callCount(), 2);
  assert.match(view.textContent!, /Sui mainnet only/);
  assert.equal(view.querySelector("code")?.textContent, aiWallet.address);
  await click("Copy AI wallet address");
  assert.deepEqual(writes, [aiWallet.address]);
  await click("Refresh balance");
  assert.equal(view.textContent!.includes(aiWallet.address), false);
  assert.equal(calls.mock.callCount(), 3);
});

test("a stale grant, different wallet, disabled deposits or failed recheck never releases a deposit address", async (t) => {
  const { click, session, view } = mount(t, true);
  let response: unknown;
  t.mock.method(globalThis, "fetch", async () => {
    if (!response) throw Error("offline");
    return Response.json(response);
  });
  const cases = [
    { ...linked, grantId: challenge, aiWallet },
    { ...linked, telegramId: "999", aiWallet },
    { ...linked, aiWallet: { ...aiWallet, address: "0x" + "b".repeat(64) } },
    { ...linked, aiWallet: { ...aiWallet, depositEnabled: false, balanceMist: null } },
    null,
  ];
  for (const [index, item] of cases.entries()) {
    response = { ...linked, aiWallet };
    await session(String(index));
    response = item;
    await click("Deposit SUI");
    assert.equal(view.querySelector("code"), null);
    assert.doesNotMatch(view.textContent!, /Copy AI wallet address|Sui mainnet only/);
    if (item?.aiWallet.balanceMist === null) {
      assert.match(view.textContent!, /Balance unavailable/);
      assert.match(view.textContent!, /Deposits are off/);
      assert.doesNotMatch(view.textContent!, /Deposit SUI/);
    }
  }
});

const owner = {
  type: "wallet", id: "ai-wallet", address: aiWallet.address, chainType: "sui", connectorType: "embedded",
  walletClientType: "privy", recoveryMethod: "privy-v2", imported: false, delegated: false, userCanSign: true,
};

for (const connected of [true, false]) {
  test("owner-only recovery needs a second tap and never assumes success " + (connected ? "linked" : "after unlink"), async (t) => {
    const { click, session, view, openSuiRecovery } = mount(t);
    const writes: unknown[] = [];
    t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
      if (!init.body) {
        return Response.json(connected ? { ...linked, aiWallet } : { ...status, ownerRecoveryEnabled: true });
      }
      writes.push(JSON.parse(String(init.body)));
      return Response.json({ address: owner.address, walletId: owner.id });
    });
    await session("user", [connected ? { ...owner, externalId: "blast_ai_owner" } : owner]);
    assert.doesNotMatch(view.textContent!, /Deposit SUI/);
    await click("Recover AI wallet");
    assert.match(view.textContent!, /Never paste the key/);
    await click("Cancel");
    await click("Recover AI wallet");
    assert.deepEqual(writes, []);
    assert.equal(openSuiRecovery.mock.callCount(), 0);
    await click("Open Privy");
    assert.deepEqual(writes, [{ action: "recover_ai_wallet" }]);
    assert.deepEqual(openSuiRecovery.mock.calls[0]?.arguments, [{
      address: owner.address, uiOptions: { hideWalletAddress: false },
    }]);
    assert.match(view.textContent!, /Privy closed/);
    assert.doesNotMatch(view.textContent!, /success|exported/i);
  });
}

test("unverified, delegated, imported, ambiguous, or main wallet recovery never opens Privy", async (t) => {
  const { click, session, view, openSuiRecovery } = mount(t);
  let address = owner.address;
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => Response.json(
    init.body ? { address, walletId: owner.id } : { ...status, ownerRecoveryEnabled: true },
  ));
  const cases = [
    [], [owner, owner], [{ ...owner, delegated: true }], [{ ...owner, imported: true }],
    [{ ...owner, id: "different-wallet" }], [{ ...owner, userCanSign: false }], [{ ...owner, chainType: "solana" }],
    [{ ...owner, address: status.address }], [{ ...owner, externalId: "other-purpose" }],
  ];
  for (const [index, accounts] of cases.entries()) {
    address = accounts[0]?.address ?? owner.address;
    await session(String(index), accounts);
    await click("Recover AI wallet");
    await click("Open Privy");
    assert.match(view.textContent!, /Couldn’t open recovery/);
    assert.equal(openSuiRecovery.mock.callCount(), 0);
  }
});

test("reconcile lost disconnect replies and keep recovery independent of Telegram", async (t) => {
  const { click, session, view } = mount(t);
  let linkedNow = true;
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    if (init.body) throw Error("offline");
    return Response.json(linkedNow ? { ...linked, aiWallet } : { ...status, ownerRecoveryEnabled: true });
  });
  await session("user");
  await click("Disconnect");
  assert.match(view.textContent!, /still connected/);
  linkedNow = false;
  await click("Disconnect");
  assert.match(view.textContent!, /Telegram disconnected/);
  assert.match(view.textContent!, /Recover AI wallet/);
  assert.doesNotMatch(view.textContent!, /1,234|Telegram ID/);
});

test("switching accounts during recovery aborts the old request before the Privy modal can open", async (t) => {
  const { click, session, view, openSuiRecovery } = mount(t);
  const result = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) =>
    init.body ? result.promise : Response.json({ ...status, ownerRecoveryEnabled: true }),
  );
  await session("first", [owner]);
  await click("Recover AI wallet");
  await click("Open Privy");
  await session("other", [owner]);
  await act(async () => result.resolve(Response.json({ address: owner.address, walletId: owner.id })));
  assert.equal(openSuiRecovery.mock.callCount(), 0);
  assert.doesNotMatch(view.textContent!, /Privy closed/);
});

test("same-session owner recovery refreshes the one-wallet SDK snapshot after REST creation", async (t) => {
  const { click, session, openSuiRecovery } = mount(t);
  const main = { ...owner, address: status.address, id: "main" };
  let created = false;
  const refresh = t.mock.fn(async () => created ? [owner, main] : [main]);
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    if (!init.body) return Response.json({ ...linked, aiWallet: created ? aiWallet : null });
    if (JSON.parse(String(init.body)).action === "create_ai_wallet") {
      created = true;
      return Response.json({ ok: true });
    }
    return Response.json({ walletId: owner.id, address: owner.address });
  });

  await session("user", [main], refresh);
  await click("Create AI wallet");
  await click("Confirm creation");
  await click("Recover AI wallet");
  assert.equal(openSuiRecovery.mock.callCount(), 0);
  await click("Open Privy");
  assert.equal(refresh.mock.callCount(), 1);
  assert.deepEqual(openSuiRecovery.mock.calls[0]?.arguments, [{ address: owner.address, uiOptions: { hideWalletAddress: false } }]);
});
