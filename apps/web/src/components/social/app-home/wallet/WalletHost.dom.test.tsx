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

import { answers, DIGEST, early, presses, signals } from "../../../../../test/fixtures/social/coins/never-sent-withdraw.ts";
import { installTestDom, isOff, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom("https://dev.blast.fun/");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { toast: sonner } = await import("sonner");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { PrivySessionContext, PrivySourceWalletsContext, privySessionValue } = await import("#web/components/auth/privy-session.ts");
const { PrivySourceWalletsStore } = await import("#web/components/presale/providers/privy-start.ts");
const { BridgeProvider } = await import("../../bridge/bridge-context.tsx");
const { SocialViewerProvider } = await import("../../SignInGate.tsx");
const { SocialAccountContext } = await import("../../use-social-account.ts");
const { WalletHost } = await import("./WalletHost.tsx");
const { closeWallet, openWallet } = await import("./wallet-store.ts");

const ADDRESS = `0x${"ab".repeat(32)}`;
const EMBEDDED = { type: "wallet", chainType: "sui", connectorType: "embedded", walletClientType: "privy", imported: false, id: "embedded", recoveryMethod: "privy-v2", address: ADDRESS };
const WAIT_MS = 20_000;
const PRIVY_WAIT_MS = 15_000;
let accounts = 0;

type Page = "bridge" | "deposit";
/** `hangs`: which answer never comes, the wallet read or Privy's own account. */
type Server = { made: boolean; reads: number; hangs: "wallet" | "privy" | null };

/** A signed-in account without a wallet. `create` is Privy's answer; `made` is whether the server finds a wallet now. */
async function newAccount(t: TestContext, page: Page, create: (server: Server) => Promise<unknown>, hangs: Server["hangs"] = null, bridge = true) {
  const server: Server = { made: false, reads: 0, hangs };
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
    return Response.json({ address: server.made ? ADDRESS : null, signer: "privy", fee: "sponsored", coins: server.made ? [] : null, as_of_ms: 1 });
  });
  const createWallet = t.mock.fn(() => create(server));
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
  const client = createTestQueryClient();
  const render = (sessionIdentity: string) => act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router}>
      <PathnameContext value="/">
        <PrivySessionContext value={privySessionValue(runtime, true, async () => runtime, () => () => undefined)}>
          <PrivySourceWalletsContext value={store}>
            <SocialViewerProvider getAccessToken={runtime.getAccessToken} sessionIdentity={sessionIdentity} signedIn>
              <SocialAccountContext value={{ status: "ready", account: null, refresh: () => undefined } as never}>
                <BridgeProvider enabled={bridge}><WalletHost frame="desktop" /></BridgeProvider>
              </SocialAccountContext>
            </SocialViewerProvider>
          </PrivySourceWalletsContext>
        </PrivySessionContext>
      </PathnameContext>
    </AppRouterContext>,
  )));
  await render(user.id);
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
    server,
    open,
    /** Another account takes this page over. */
    switchAccount: () => render(`did:privy:new-${accounts += 1}`),
    close: () => act(async () => closeWallet("sheet")),
    timeUp: (ms = WAIT_MS) => act(async () => timers.get(ms)?.()),
    text: () => document.body.textContent ?? "",
    retry: () => button(page === "bridge" ? "Try again" : "Retry"),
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

/** An account that holds 5 SUI, with Withdraw open and "1 SUI to a friend" typed. */
async function withdrawal(t: TestContext) {
  t.after(() => { sonner.dismiss(); });
  const sui = { coin_type: SUI_COIN_TYPE, name: "Sui", symbol: "SUI", decimals: 9, atoms: "5000000000", usd_price: "3", value_usd: "15.00", icon_url: null, presale: null };
  const wallet = await newAccount(t, "deposit", async () => undefined);
  await waitFor(wallet.retry, "the way to read the wallet again");
  t.mock.method(globalThis, "fetch", async () => Response.json({ address: ADDRESS, signer: "wallet", fee: "sponsored", coins: [sui], as_of_ms: 1 }));
  await act(async () => wallet.retry()?.click());
  await waitFor(wallet.ready, "the page with its wallet");
  // The window focuses its picked tab a frame after it opens, and a focused tab is picked: before that, Deposit would come back.
  await waitFor(() => document.activeElement?.id === "ws-tab-deposit", "the window's first focus");
  const fill = async (amount = "1") => {
    await act(async () => openWallet("withdraw"));
    const row = () => document.querySelector<HTMLButtonElement>('ul[aria-label="Your coins"] button');
    await waitFor(row, "the coin");
    await act(async () => row()!.click());
    for (const [id, text] of [["ws-wd-amt", amount], ["ws-wd-to", `0x${"b".repeat(64)}`]] as const) {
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
  return { ...wallet, button, fill, press };
}

const toasts = () => sonner.getToasts() as ToastT[];
const toastText = ({ jsx }: ToastT) => renderToString(jsx as ReactElement).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const pending = (): WithdrawResult => ({ status: "pending", digest: DIGEST, transfer: null });
const sent = (): WithdrawResult => ({ status: "sent", digest: DIGEST, transfer: null });

test("a withdrawal that was never sent is let go, so the next press is a new one", async (t) => {
  const { close, press } = await withdrawal(t);
  const [first, second] = [await press(), await press()];
  assert.equal(second.knownDigest, null);
  assert.notEqual(second.requestId, first.requestId);
  await close();
});

test("what a stopped withdrawal said goes once the next one starts", async (t) => {
  const answer = Promise.withResolvers<WithdrawResult>();
  answers.push(() => answer.promise, sent);
  const { close, fill, press } = await withdrawal(t);
  await press();
  await close();
  await act(async () => answer.resolve({ status: "failed", message: "Cancelled.", digest: null, cancelled: true }));
  const said = () => toasts().some(({ id }) => id === "withdraw:not-sent");
  assert.equal(said(), true);
  await fill();
  await press();
  assert.equal(said(), false);
  await close();
});

// Astra, 2026-12-31: "Press again to send it" stayed on screen after the repeat had gone through, and one more press pays twice.
test("that an earlier withdrawal was never sent goes as soon as it is sent again", async (t) => {
  const repeat = Promise.withResolvers<WithdrawResult>();
  const left = { status: "failed", message: "Press again to send it.", digest: null, neverSent: true } as const;
  answers.push(pending, () => left, () => repeat.promise);
  const { button, close, press } = await withdrawal(t);
  const ids = () => toasts().map(({ id }) => id);
  await press();
  await waitFor(() => button().textContent === "Check withdrawal", "the way to check it");
  await press();
  await waitFor(() => ids().includes("withdraw:not-sent"), "that it was never sent");
  assert.ok(!ids().includes(`withdraw:${DIGEST}`), "it is no longer said to be on its way");
  await press();
  assert.ok(!ids().includes("withdraw:not-sent"), "gone while the repeat is on its way");
  await act(async () => repeat.resolve(sent()));
  assert.ok(!ids().includes("withdraw:not-sent"));
  await close();
});

// Astra, 2026-12-31: a check that ended late brought "Press again to send it" back while another withdrawal was on its way.
for (const [how, result, words] of [
  ["was never sent", { status: "failed", message: "Press again to send it.", digest: null, neverSent: true }, /Your earlier 1 SUI was not sent.*Your coins did not move\./],
  ["was refused", { status: "failed", message: "Withdrawals are paused.", digest: null }, /Your earlier 1 SUI did not go through.*Withdrawals are paused\./],
  ["was sent", sent(), /Your earlier 1 SUI was sent/],
] as const satisfies readonly (readonly [string, WithdrawResult, RegExp])[]) {
  test(`one that ${how} says so late as an earlier one, beside what the newer one said`, async (t) => {
    const late = Promise.withResolvers<WithdrawResult>();
    const next = Promise.withResolvers<WithdrawResult>();
    answers.push(pending, () => late.promise, () => next.promise);
    const { button, close, fill, press } = await withdrawal(t);
    await press();
    await waitFor(() => button().textContent === "Check withdrawal", "the way to check it");
    await press();
    await close();
    await fill("2");
    await press();
    await close();
    await act(async () => next.resolve({ status: "failed", message: "Too many withdrawals for now.", digest: null }));
    const newer = () => toastText(toasts().find(({ id }) => id === "withdraw:not-sent")!);
    assert.match(newer(), /Too many withdrawals for now\./);
    await act(async () => late.resolve(result));
    const said = await waitFor(() => toasts().find((each) => words.test(toastText(each))), "how the earlier one ended");
    assert.doesNotMatch(toastText(said), /Press again/);
    assert.match(newer(), /Too many withdrawals for now\./, "the newer one's words stay");
  });
}

// Astra, 2026-12-31: the next withdrawal took this warning away, and the first one may have gone out.
test("that nobody knows whether a withdrawal was sent stays on screen when another one starts", async (t) => {
  const lost = Promise.withResolvers<WithdrawResult>();
  answers.push(() => lost.promise, sent);
  early.on = true;
  t.after(() => { early.on = false; });
  const { close, fill, press } = await withdrawal(t);
  await press();
  await close();
  await act(async () => lost.reject(new Error("connection lost")));
  const said = await waitFor(() => toasts().find((each) => /1 SUI is not confirmed.*We can’t tell if this was sent\. Check your wallet/.test(toastText(each))), "the warning");
  assert.equal(said.duration, Infinity);
  await fill("2");
  await press();
  assert.ok(toasts().includes(said));
  await close();
});

test("closing the wallet ends a withdrawal that waits for a signature", async (t) => {
  answers.push(() => new Promise(() => undefined));
  early.on = true;
  t.after(() => { early.on = false; });
  const { close, press } = await withdrawal(t);
  await press();
  assert.equal(signals.at(-1)!.aborted, false);
  await close();
  assert.equal(signals.at(-1)!.aborted, true);
});

for (const [how, result, words] of [
  ["is not confirmed yet", pending(), /Sending 1 SUI.*Not confirmed yet.*View transaction/],
  ["failed on Sui", { status: "failed", message: "It failed on Sui.", digest: DIGEST }, /It failed on Sui\..*View transaction/],
  ["was refused", { status: "failed", message: "Withdrawals are paused.", digest: null }, /Withdrawals are paused\./],
  ["was stopped by that", { status: "failed", message: "Cancelled.", digest: null, cancelled: true }, /Cancelled\./],
] as const satisfies readonly (readonly [string, WithdrawResult, RegExp])[]) {
  test(`a withdrawal that ${how} after its window closed says so`, async (t) => {
    const answer = Promise.withResolvers<WithdrawResult>();
    answers.push(() => answer.promise);
    const { close, press } = await withdrawal(t);
    await press();
    await close();
    const before = new Set(toasts().map(({ id }) => id));
    await act(async () => answer.resolve(result));
    const said = await waitFor(() => toasts().find(({ id }) => !before.has(id)), "the message");
    assert.match(toastText(said), words);
    assert.equal(said.duration === Infinity, how !== "was stopped by that", "one the trader stopped goes by itself");
  });
}

for (const [late, checks] of [["by the next press", 0], ["only by a second check", 1]] as const) {
  test(`an equal withdrawal says that nothing new was sent, once the first has landed ${late}`, async (t) => {
    answers.push(...Array.from({ length: 1 + checks }, () => pending), sent, sent);
    const { button, close, fill, press, text } = await withdrawal(t);
    const first = await press();
    await waitFor(() => button().textContent === "Check withdrawal", "the way to check it");
    await close();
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

test("another account sees nothing of a withdrawal, neither what was said nor what comes later", async (t) => {
  const late = Promise.withResolvers<WithdrawResult>();
  answers.push(pending, () => late.promise);
  const { button, press, switchAccount, text } = await withdrawal(t);
  await press();
  const about = () => sonner.getToasts().filter(({ id }) => id === `withdraw:${DIGEST}`);
  await waitFor(() => about().length === 1, "that it is not confirmed yet");
  await waitFor(() => button()?.textContent === "Check withdrawal", "the way to check it");
  await press();
  await switchAccount();
  assert.deepEqual(about(), []);
  await act(async () => late.resolve(sent()));
  assert.deepEqual(about(), []);
  await waitFor(() => !/1 SUI|0xbbb/.test(text()) && !document.querySelector<HTMLInputElement>("#ws-wd-amt")?.value, "nothing of the first account's form");
});

test("an answer that comes late never takes back that a withdrawal was sent", async (t) => {
  const late = Promise.withResolvers<WithdrawResult>();
  answers.push(() => late.promise, sent);
  const { button, close, fill, press, text } = await withdrawal(t);
  const first = await press();
  await close();
  await fill();
  assert.deepEqual(await press(), { requestId: first.requestId, knownDigest: DIGEST });
  await waitFor(() => /Your earlier withdrawal of 1 SUI went through/.test(text()), "that it was sent");
  await act(async () => late.resolve(pending()));
  assert.equal(button().textContent, "Withdraw 1 SUI", "nothing waits any more");
  const next = await press();
  assert.equal(next.knownDigest, null);
  assert.notEqual(next.requestId, first.requestId);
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
