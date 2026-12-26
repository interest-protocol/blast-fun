/**
 * A new account has no Sui wallet until one of these pages makes it. Whichever page comes first makes it once,
 * and one that cannot be made says so with a way to try again: no page waits in silence.
 */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { WithdrawResult } from "#web/components/social/coins/withdraw-flow.ts";
import type { PrivyRuntime, PrivySourceWallets } from "#web/components/auth/privy-session.ts";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import type { ReactElement } from "react";
import type { ToastT } from "sonner";

import { answers, DIGEST, early, presses } from "../../../../../test/fixtures/social/coins/never-sent-withdraw.ts";
import { installTestDom, isOff, pressAndType, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom("https://dev.blast.fun/");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { toast: sonner } = await import("sonner");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { PrivySessionContext, PrivySourceWalletsContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { PrivySourceWalletsStore } = await import("#web/components/presale/providers/privy-start.ts");
const { BridgeProvider } = await import("../../bridge/bridge-context.tsx");
const { BalancesProvider } = await import("../../coins/balances.tsx");
const { DEPOSIT_POLL_LIMIT_MS, DEPOSIT_POLL_MS } = await import("../../coins/use-deposit-watch.ts");
const { SocialViewerProvider } = await import("../../SignInGate.tsx");
const { SocialAccountContext } = await import("../../use-social-account.ts");
const { WalletHost } = await import("./WalletHost.tsx");
const { closeWallet, openWallet, showWallet } = await import("./wallet-store.ts");

const ADDRESS = `0x${"ab".repeat(32)}`;
const EMBEDDED = { type: "wallet", chainType: "sui", connectorType: "embedded", walletClientType: "privy", imported: false, id: "embedded", recoveryMethod: "privy-v2", address: ADDRESS };
const WAIT_MS = 20_000;
const PRIVY_WAIT_MS = 15_000;
let accounts = 0;

type Page = "bridge" | "deposit";
/** `hangs`: which answer never comes, the wallet read or Privy's own account. */
type Server = { made: boolean; coins: readonly unknown[]; reads: number; hangs: "wallet" | "privy" | null };

/** A signed-in account without a wallet. `create` is Privy's answer; `made` is whether the server finds a wallet now. */
async function newAccount(t: TestContext, page: Page, create: (server: Server) => Promise<unknown>, hangs: Server["hangs"] = null, bridge = true, frame: "desktop" | "phone" = "desktop") {
  const server: Server = { made: false, coins: [], reads: 0, hangs };
  const native = globalThis.setTimeout;
  const timers = new Map<number | undefined, () => void>();
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) => {
    timers.set(ms, run);
    return native(run, ms);
  }) as typeof setTimeout);
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(String(input), "https://dev.blast.fun");
    if (pathname !== "/api/social/me/wallet") return Response.json({}, { status: 404 });
    server.reads += 1;
    if (server.hangs === "wallet") return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
    return Response.json({ address: server.made ? ADDRESS : null, signer: "privy", fee: "sponsored", coins: server.made ? server.coins : null, as_of_ms: 1 });
  });
  const createWallet = t.mock.fn(() => create(server));
  const moved = t.mock.fn(() => undefined);
  const user = { id: `did:privy:new-${accounts += 1}`, linkedAccounts: [] };
  // This page's copy of the account never learns of the wallet by itself, as when the answer is lost.
  const refreshUser = async () => server.hangs === "privy" ? new Promise(() => undefined) : { ...user, linkedAccounts: server.made ? [EMBEDDED] : [] };
  const runtime = { authenticated: true, user, getAccessToken: async () => "test-token", createWallet, refreshUser } as unknown as PrivyRuntime;
  const store = new PrivySourceWalletsStore();
  store.publish({ evm: [], solana: [], connectWallet: () => undefined } as unknown as PrivySourceWallets);
  const router = { push: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  await act(async () => root.render(withQueryClient(createTestQueryClient(),
    <AppRouterContext value={router}>
      <PathnameContext value="/">
        <PrivySessionContext value={privySessionValue(runtime, true, async () => runtime, () => () => undefined)}>
          <PrivySourceWalletsContext value={store}>
            <SocialViewerProvider getAccessToken={runtime.getAccessToken} sessionIdentity={user.id} signedIn>
              <SocialAccountContext value={{ status: "ready", account: null, refresh: () => undefined } as never}>
                <BalancesProvider value={{ version: 0, changed: moved }}><BridgeProvider enabled={bridge}><WalletHost frame={frame} /></BridgeProvider></BalancesProvider>
              </SocialAccountContext>
            </SocialViewerProvider>
          </PrivySourceWalletsContext>
        </PrivySessionContext>
      </PathnameContext>
    </AppRouterContext>,
  )));
  t.after(async () => {
    await act(async () => closeWallet("sheet"));
    await act(async () => root.unmount());
    host.remove();
  });
  const open = () => act(async () => openWallet(page));
  await open();
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === name);
  return {
    createWallet,
    moved,
    server,
    open,
    close: () => act(async () => closeWallet("sheet")),
    timeUp: (ms = WAIT_MS) => act(async () => timers.get(ms)?.()),
    text: () => document.body.textContent ?? "",
    retry: () => button("Try again"),
    /** The page can be used: Bridge asks for the other wallet, Deposit shows the address. */
    ready: () => page === "bridge" ? isOff(button("Connect Base wallet") ?? null) === false : document.body.textContent?.includes(ADDRESS),
  };
}

for (const bridge of [true, false]) {
  test(`where Bridge is ${bridge ? "on, the wallet offers it" : "off, the wallet offers no way to it"}`, async (t) => {
    const wallet = await newAccount(t, "deposit", async (server) => { server.made = true; }, null, bridge);
    await waitFor(wallet.ready, "the page with its wallet");
    assert.equal(document.querySelectorAll('[role="tab"]').length, bridge ? 3 : 2);
    assert.equal(/Bridge/.test(wallet.text()), bridge);
  });
}

for (const page of ["bridge", "deposit"] as const) {
  test(`${page} opened first makes the new account's wallet, once`, async (t) => {
    const wallet = await newAccount(t, page, async (server) => { server.made = true; });
    await waitFor(wallet.ready, "the page with its wallet");
    assert.equal(wallet.createWallet.mock.callCount(), 1);
    assert.equal(wallet.retry(), undefined);
  });

  test(`${page} says the wallet could not be made, and Retry makes it`, async (t) => {
    let works = false;
    const wallet = await newAccount(t, page, async (server) => {
      if (!works) throw new Error("Privy is down");
      server.made = true;
    });
    await waitFor(wallet.retry, "the way to try again");
    assert.match(wallet.text(), /Your wallet address isn’t ready\. Try again\./);
    works = true;
    await act(async () => wallet.retry()?.click());
    await waitFor(wallet.ready, "the page with its wallet");
    assert.equal(wallet.createWallet.mock.callCount(), 2);
  });

  for (const again of ["Retry", "opening it again"]) test(`${page}: a wallet made though its answer was lost is found by ${again}, never made twice`, async (t) => {
    const wallet = await newAccount(t, page, async (server) => {
      server.made = true;
      throw new Error("connection lost");
    });
    await waitFor(wallet.retry, "the way to try again");
    if (again === "Retry") await act(async () => wallet.retry()?.click());
    else {
      await wallet.close();
      await wallet.open();
    }
    await waitFor(wallet.ready, "the page with its wallet");
    assert.equal(wallet.createWallet.mock.callCount(), 1);
  });

  test(`${page}: Retry replaces a wallet read that hangs`, async (t) => {
    const wallet = await newAccount(t, page, async (server) => { server.made = true; }, "wallet");
    await waitFor(() => wallet.server.reads === 1, "the first read");
    await wallet.timeUp();
    await waitFor(wallet.retry, "the way to try again");
    wallet.server.hangs = null;
    await act(async () => wallet.retry()?.click());
    await waitFor(wallet.ready, "the page with its wallet");
  });

  test(`${page}: Retry asks Privy again when its first answer hangs`, async (t) => {
    const wallet = await newAccount(t, page, async (server) => { server.made = true; }, "privy");
    await wallet.timeUp(PRIVY_WAIT_MS);
    await waitFor(wallet.retry, "the way to try again");
    assert.equal(wallet.createWallet.mock.callCount(), 0);
    wallet.server.hangs = null;
    await act(async () => wallet.retry()?.click());
    await waitFor(wallet.ready, "the page with its wallet");
    assert.equal(wallet.createWallet.mock.callCount(), 1);
  });

  test(`${page}: a wallet that takes too long says so, and neither Retry nor opening again makes a second`, async (t) => {
    const answer = Promise.withResolvers<void>();
    const wallet = await newAccount(t, page, () => answer.promise);
    await waitFor(() => wallet.createWallet.mock.callCount() === 1, "the wallet being made");
    assert.equal(wallet.retry(), undefined);
    await wallet.timeUp();
    assert.match(wallet.text(), /Your wallet is still loading\. Try again or reload\./);
    const { reads } = wallet.server;
    await act(async () => wallet.retry()?.click());
    await waitFor(() => wallet.server.reads > reads && !wallet.retry(), "another wait");
    await wallet.timeUp();
    await waitFor(wallet.retry, "the second wait ends too");
    await wallet.close();
    await wallet.open();
    wallet.server.made = true;
    await act(async () => answer.resolve());
    await waitFor(wallet.ready, "the page with its wallet");
    assert.equal(wallet.createWallet.mock.callCount(), 1);
  });
}

/** What the wallet holds, as the server says it. */
const suiHeld = (atoms: string) => ({ coin_type: SUI_COIN_TYPE, name: "Sui", symbol: "SUI", decimals: 9, atoms, usd_price: "3", value_usd: "15.00", icon_url: null, presale: null });

test("Deposit looks for new money while it is open, and every balance moves once when some landed", async (t) => {
  // Only Deposit's own timer is held here: the window's animations run on intervals of their own.
  const [start, stop] = [globalThis.setInterval, globalThis.clearInterval];
  const looks = new Map<unknown, () => void>();
  t.mock.method(globalThis, "setInterval", ((run: () => void, ms?: number) => {
    const timer = start(run, ms);
    if (ms === DEPOSIT_POLL_MS) looks.set(timer, run);
    return timer;
  }) as typeof setInterval);
  t.mock.method(globalThis, "clearInterval", ((timer?: NodeJS.Timeout) => {
    looks.delete(timer);
    stop(timer);
  }) as typeof clearInterval);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const wallet = await newAccount(t, "deposit", async (server) => { server.made = true; });
  await waitFor(wallet.ready, "the page with its wallet");
  const { server, moved } = wallet;
  const look = async (ms = DEPOSIT_POLL_MS) => {
    const { reads } = server;
    await act(async () => {
      t.mock.timers.tick(ms);
      for (const run of looks.values()) run();
    });
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
    return server.reads - reads;
  };

  assert.equal(await look(), 1);
  assert.equal(moved.mock.callCount(), 0, "nothing landed yet");
  server.coins = [suiHeld("5000000000")];
  await look();
  await waitFor(() => moved.mock.callCount() === 1, "the balances");
  await look();
  assert.equal(moved.mock.callCount(), 1, "the same money lands once");
  server.coins = [suiHeld("4000000000")];
  await look();
  assert.equal(moved.mock.callCount(), 1, "money that left is no deposit");

  await act(async () => openWallet("withdraw"));
  assert.equal(await look(), 0, "Withdraw does not look");
  await act(async () => openWallet("deposit"));
  assert.equal(await look(), 1);
  await wallet.close();
  assert.equal(await look(), 0, "nor does a closed wallet");
  await wallet.open();
  await look(DEPOSIT_POLL_LIMIT_MS);
  assert.equal(await look(), 0, "an address left open for ten minutes rests");
});

/** An account that holds 5 SUI, with Withdraw open and "1 SUI to a friend" typed. */
async function withdrawal(t: TestContext, frame: "desktop" | "phone" = "desktop") {
  t.after(() => { sonner.dismiss(); });
  const sui = suiHeld("5000000000");
  const wallet = await newAccount(t, "deposit", async () => undefined, null, true, frame);
  await waitFor(wallet.retry, "the way to read the wallet again");
  t.mock.method(globalThis, "fetch", async () => Response.json({ address: ADDRESS, signer: "wallet", fee: "sponsored", coins: [sui], as_of_ms: 1 }));
  await act(async () => wallet.retry()?.click());
  await waitFor(wallet.ready, "the page with its wallet");
  // The window focuses its picked tab a frame after it opens, and a focused tab is picked: before that, Deposit would come back.
  if (frame === "desktop") await waitFor(() => document.activeElement?.id === "ws-tab-deposit", "the window's first focus");
  const row = () => document.querySelector<HTMLButtonElement>('ul[aria-label="Your coins"] button');
  const fill = async () => {
    await act(async () => openWallet("withdraw"));
    await waitFor(row, "the coin");
    await act(async () => row()!.click());
    for (const [id, text] of [["ws-wd-amt", "1"], ["ws-wd-to", `0x${"b".repeat(64)}`]] as const) {
      const input = document.getElementById(id) as HTMLInputElement;
      await act(async () => { setInputValue(input, text); input.dispatchEvent(testEvent("input")); });
    }
  };
  await fill();
  const button = () => document.getElementById("ws-wd-go")!;
  /** Presses the button once it can be pressed, and answers what that press asked for. */
  const press = async () => {
    const before = presses.length;
    await waitFor(() => !isOff(button()), "the button");
    await act(async () => button().click());
    await waitFor(() => presses.length === before + 1, "the press");
    return presses.at(-1)!;
  };
  return { ...wallet, button, fill, press, row };
}

const toasts = () => sonner.getToasts() as ToastT[];
const pending = (): WithdrawResult => ({ status: "pending", digest: DIGEST, transfer: null });
const sent = (): WithdrawResult => ({ status: "sent", digest: DIGEST, transfer: null });

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: what is typed right after the coin is changed, and after one is picked, goes into the new step`, async (t) => {
    const { close, row } = await withdrawal(t, frame);
    const value = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)?.value;
    await pressAndType(document.querySelector<HTMLElement>('[aria-label="SUI. Change coin"]')!, "su");
    assert.equal(value("ws-wd-q"), "su");
    await pressAndType(row()!, "2");
    assert.equal(value("ws-wd-amt"), "2");
    await close();
  });
}

test("a withdrawal that was never sent is let go, so the next press is a new one", async (t) => {
  const { close, press } = await withdrawal(t);
  const [first, second] = [await press(), await press()];
  assert.equal(second.knownDigest, null);
  assert.notEqual(second.requestId, first.requestId);
  await close();
});

for (const [how, result, words] of [
  ["is not confirmed yet", pending(), /Sending 1 SUI.*Not confirmed yet.*View transaction/],
  ["failed on Sui", { status: "failed", message: "It failed on Sui.", digest: DIGEST }, /It failed on Sui\..*View transaction/],
  ["was refused", { status: "failed", message: "Withdrawals are paused.", digest: null }, /Withdrawals are paused\./],
  ["was cancelled by the trader", { status: "failed", message: "Cancelled.", digest: null, cancelled: true }, null],
] as const satisfies readonly (readonly [string, WithdrawResult, RegExp | null])[]) {
  test(`a withdrawal that ${how} after its window closed ${words ? "says so until it is read" : "stays quiet"}`, async (t) => {
    const answer = Promise.withResolvers<WithdrawResult>();
    answers.push(() => answer.promise);
    const { close, press } = await withdrawal(t);
    await press();
    await close();
    const before = new Set(toasts().map(({ id }) => id));
    await act(async () => answer.resolve(result));
    if (words === null) {
      assert.deepEqual(toasts().filter(({ id }) => !before.has(id)), []);
      return;
    }
    const said = await waitFor(() => toasts().find(({ id }) => !before.has(id)), "the message");
    assert.match(renderToString(said.jsx as ReactElement).replace(/<[^>]*>/g, " ").replace(/\s+/g, " "), words);
    assert.equal(said.duration, Infinity);
  });
}

for (const [late, checks] of [["by the next press", 0], ["only by a second check", 1]] as const) {
  test(`an equal withdrawal says that nothing new was sent, once the first has landed ${late}`, async (t) => {
    answers.push(...Array.from({ length: 1 + checks }, () => pending), sent, sent);
    const { button, close, fill, press, text } = await withdrawal(t);
    const first = await press();
    await waitFor(() => button().textContent === "Check withdrawal", "the way to check it");
    const receipt = () => toasts().find(({ id }) => id === `withdraw:${DIGEST}`)?.duration;
    assert.notEqual(receipt(), Infinity, "the form itself says it");
    await close();
    assert.equal(receipt(), Infinity, "with the form gone, its message stays until it is read");
    await fill();
    assert.equal(button().textContent, "Withdraw 1 SUI");
    const asked = { requestId: first.requestId, knownDigest: DIGEST };
    for (let check = 0; check < checks; check += 1) {
      assert.deepEqual(await press(), asked);
      await waitFor(() => /Your earlier withdrawal is still confirming, so nothing new was sent\./.test(text()), "that it is the first one");
      assert.equal(button().textContent, "Check withdrawal");
    }
    assert.deepEqual(await press(), asked, "it asks after the first one");
    await waitFor(() => /Your earlier withdrawal of 1 SUI went through, and nothing new was sent\./.test(text()), "what became of the first one");
    const next = await press();
    assert.equal(next.knownDigest, null);
    assert.notEqual(next.requestId, first.requestId);
    await close();
  });
}

test("coming back to Withdraw after a sent one starts a new one", async (t) => {
  answers.push(sent, sent);
  const { close, fill, press, text } = await withdrawal(t);
  const first = await press();
  await waitFor(() => /Sent/.test(text()) && !document.getElementById("ws-wd-go"), "the Sent screen");
  await act(async () => showWallet("deposit"));
  await act(async () => showWallet("withdraw"));
  await waitFor(() => document.querySelector('ul[aria-label="Your coins"] button'), "the coins to pick from");
  await fill();
  assert.notEqual((await press()).requestId, first.requestId);
  await close();
});

for (const [how, result] of [["landed", sent()], ["failed", { status: "failed", message: "Withdrawals are paused.", digest: null }]] as const satisfies readonly (readonly [string, WithdrawResult])[]) {
  test(`a withdrawal still on its way when its window closed is not sent beside itself, and once it has ${how} the next one goes`, async (t) => {
    const answer = Promise.withResolvers<WithdrawResult>();
    answers.push(() => answer.promise, sent, sent);
    const { button, close, fill, press, text } = await withdrawal(t);
    t.after(() => { early.on = false; });
    early.on = true;
    const first = await press();
    early.on = false;
    await close();
    await fill();
    const before = presses.length;
    await waitFor(() => !isOff(button()), "the button");
    await act(async () => button().click());
    await waitFor(() => presses.length > before || /Your earlier withdrawal is still being sent, so nothing new was sent\./.test(text()), "an answer to the second press");
    assert.equal(presses.length, before, "nothing was sent beside the first");
    const amount = document.getElementById("ws-wd-amt") as HTMLInputElement;
    const type = (value: string) => act(async () => { setInputValue(amount, value); amount.dispatchEvent(testEvent("input")); });
    await type("2");
    assert.notEqual((await press()).requestId, first.requestId, "another amount is another withdrawal");
    await close();
    await fill();
    await act(async () => answer.resolve(result));
    const next = await press();
    assert.deepEqual([next.knownDigest, next.requestId === first.requestId], [null, false], "once it has ended, the next press is a new one");
    await close();
  });
}
