import { PublicError } from "#web/lib/errors.ts";

import assert from "node:assert/strict";
import test from "node:test";
import { SuiGrpcClient } from "@mysten/sui/grpc";

import { installTestDom, isOff, pasteText, pressDuring, recordAnimations, setInputValue, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { ODD_AMOUNTS } from "../../../../test/fixtures/social/odd-amounts.ts";
import { ACCESS_TOKEN, WALLET_FACTS, installWalletReads, walletReads } from "../../../../test/fixtures/social/commit/wallet-reads.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinSheet } = await import("./CoinSheet");
const { TokenPickerBody } = await import("./TokenPicker");
const { FIXTURE_COINS, FIXTURE_WALLET_ADDRESS } = await import("../../../../test/fixtures/social/coins/coins-fixture-model.ts");

const noop = () => undefined;
const trading = {
  signedIn: true,
  onSignIn: noop,
  requestQuote: () => new Promise<never>(() => undefined),
  listCoins: async () => [],
  trade: async () => ({ status: "traded" as const }),
};

test("a rejected withdrawal clears Sending and lets the same request be checked again", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  let attempts = 0;
  const onWithdraw = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("connection lost");
    return true;
  };
  await act(async () => root.render(<CoinSheet first={{ kind: "wd", key: "usdc" }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={onWithdraw} open session={1} trading={trading} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS }} />));
  await act(async () => {
    for (const [input, value] of [[container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!, "10"], [container.querySelector<HTMLInputElement>('input[aria-describedby$="-msg"]')!, `0x${"a3".repeat(32)}`]] as const) {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
  });
  const send = [...document.querySelectorAll("button")].find((button) => button.textContent === "Withdraw 10\u00a0USDC");
  assert.ok(send);
  await act(async () => send.click());
  assert.equal(isOff(send), false);
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /could not be confirmed/);
  await act(async () => send.click());
  assert.equal(attempts, 2);
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.equal(send.textContent, "Sending", "the phase stays in words");
  assert.ok(send.querySelector(".k-spin"));
  assert.equal(send.querySelector('[role="status"]'), null, "not the label the ring hides");
  assert.equal(isOff(send), true, "a completed send stays blocked until the host closes");
});

test("an odd amount typed in Withdraw stays on screen, marked, and its button is off", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const sent: bigint[] = [];
  const onWithdraw: Parameters<typeof CoinSheet>[0]["onWithdraw"] = async ({ atoms }) => { sent.push(atoms); return true; };
  await act(async () => root.render(<CoinSheet first={{ kind: "wd", key: "usdc" }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={onWithdraw} open session={1} trading={trading} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS }} />));
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const type = (input: HTMLInputElement, value: string) => act(async () => {
    setInputValue(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await type(container.querySelector<HTMLInputElement>('input[aria-describedby$="-msg"]')!, `0x${"a3".repeat(32)}`);
  const button = (words: string) => [...container.querySelectorAll("button")].find((each) => each.textContent === words);
  for (const [text, words] of ODD_AMOUNTS) {
    await type(amount, text);
    assert.deepEqual([amount.value, amount.getAttribute("aria-invalid"), isOff(button(words)!)], [text, "true", true], text);
    await act(async () => button(words)!.click());
  }
  assert.deepEqual(sent, []);
  // Astra, 2026-12-31: 1 234,56 went out as 123,456, and "1 USDC" pasted over an amount left that amount to be sent.
  for (const text of ["1 234,56", "1,234", "1,2 4", "1 USDC"]) {
    await type(amount, "10.123456");
    await act(async () => { amount.select(); pasteText(amount, text); });
    assert.equal(amount.value, "", text);
    assert.equal(button("Enter an amount")?.disabled, true, text);
  }
  await type(amount, "10.123456");
  assert.equal(amount.getAttribute("aria-invalid"), null);
  await act(async () => [...container.querySelectorAll("button")].find((each) => each.textContent!.startsWith("Withdraw 10"))!.click());
  assert.deepEqual(sent, [10_123_456n], "every decimal typed is sent");
});

// Astra, 2026-12-31: this button sent what the form held at the release, not at the press.
test("a press on Withdraw sends nothing when the amount or address changed before it lifts, and the button names every digit", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const sent: unknown[] = [];
  let press!: AbortSignal;
  const onWithdraw: Parameters<typeof CoinSheet>[0]["onWithdraw"] = async ({ atoms, recipient }, signal) => { sent.push([atoms, recipient]); press = signal; return false; };
  const render = (open: boolean) => act(async () => root.render(<CoinSheet inline first={{ kind: "wd", key: "usdc" }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={onWithdraw} open={open} session={1} trading={trading} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS }} />));
  await render(true);
  const [first, second] = [`0x${"a3".repeat(32)}`, `0x${"b4".repeat(32)}`];
  const type = (selector: string, value: string) => act(async () => {
    const input = container.querySelector<HTMLInputElement>(selector)!;
    setInputValue(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const [amount, to] = ['input[inputmode="decimal"]', 'input[aria-describedby$="-msg"]'];
  await type(to, first);
  await type(amount, "1.0004");
  const button = () => [...container.querySelectorAll("button")].find((each) => each.textContent.startsWith("Withdraw "))!;
  assert.equal(button().textContent, "Withdraw 1.0004\u00a0USDC");
  await pressDuring(button(), () => type(amount, "10"));
  await pressDuring(button(), () => type(to, second));
  assert.deepEqual(sent, []);
  await pressDuring(button(), async () => undefined);
  assert.deepEqual(sent, [[10_000_000n, second]]);
  assert.equal(press.aborted, false);
  await render(false);
  assert.equal(press.aborted, true, "a closed sheet sends nothing more");
});

test("a coin Sui has no decimals for is withdrawn as a whole, and Try again asks Sui once more", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  let status = "14";
  t.mock.method(globalThis, "fetch", async () => new Response(null, { headers: { "content-type": "application/grpc-web+proto", "grpc-status": status, "grpc-message": "no" } }));
  const coin = { ...FIXTURE_COINS[2]!, decimals: 0, metadataAvailable: false };
  const sent: unknown[] = [];
  const onWithdraw: Parameters<typeof CoinSheet>[0]["onWithdraw"] = async ({ atoms }) => { sent.push(atoms); return false; };
  await act(async () => root.render(<CoinSheet inline first={{ kind: "wd", key: coin.key }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={onWithdraw} open session={1} trading={trading} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: [...FIXTURE_COINS.filter(({ key }) => key !== coin.key), coin] }} />));
  const button = (text: string) => [...container.querySelectorAll("button")].find((each) => each.textContent === text);
  await act(async () => {
    const to = container.querySelector<HTMLInputElement>('input[aria-describedby$="-msg"]')!;
    setInputValue(to, `0x${"a3".repeat(32)}`);
    to.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await waitFor(() => button("KSTL’s details didn’t load. Try again"), "the way to try again", 5_000);
  assert.equal(container.querySelector('input[inputmode="decimal"]'), null, "no amount to type");
  status = "5";
  await act(async () => button("KSTL’s details didn’t load. Try again")!.click());
  await waitFor(() => button("Withdraw all KSTL"), "Sui's answer");
  assert.match(container.textContent, /All of it.*Exact amount unknown/);
  await act(async () => button("Withdraw all KSTL")!.click());
  assert.deepEqual(sent, [coin.atoms]);
});

// Astra, 2026-12-31: Back slides the form away first, and a withdrawal could still leave from it meanwhile.
test("Back ends the press as it starts, before the form has slid away", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const motion = recordAnimations();
  let press: AbortSignal | undefined;
  const onWithdraw: Parameters<typeof CoinSheet>[0]["onWithdraw"] = async (_ask, signal) => { press = signal; return false; };
  await act(async () => root.render(<CoinSheet first={{ kind: "pick", mode: "withdraw" }} listHoldings={async () => ({ coins: FIXTURE_COINS, total: FIXTURE_COINS.length, page: 1 })} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={onWithdraw} open session={1} trading={trading} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS }} />));
  const button = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((each) => name.test(each.getAttribute("aria-label") ?? each.textContent));
  await waitFor(() => button(/^USDC/), "the coin");
  await act(async () => button(/^USDC/)!.click());
  await act(async () => motion.finishAll());
  await act(async () => {
    for (const [selector, value] of [['input[inputmode="decimal"]', "1"], ['input[aria-describedby$="-msg"]', `0x${"a3".repeat(32)}`]] as const) {
      const input = document.querySelector<HTMLInputElement>(selector)!;
      setInputValue(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
  });
  await act(async () => button(/^Withdraw 1/)!.click());
  assert.equal(press?.aborted, false);
  await act(async () => button(/^Back/)!.click());
  assert.ok(button(/^Withdraw 1/), "the form is still drawn");
  assert.equal(press?.aborted, true);
});

// Astra, 2026-12-31: 5 typed beside USDC, which stood in while the wallet was read, became 5 of the coin that was asked for.
test("nothing can be typed until the coin that pays is known, and then it is that coin's amount", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const coin = FIXTURE_COINS.find(({ key }) => key === "kstl")!;
  const show = (wallet: Parameters<typeof CoinSheet>[0]["wallet"]) => act(async () => root.render(<CoinSheet first={{ kind: "trade", key: coin.key, out: "usdc" }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={async () => false} open session={1} trading={trading} wallet={wallet} />));
  await show({ status: "loading" });
  const amount = () => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const type = (value: string) => act(async () => {
    setInputValue(amount(), value);
    amount().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await type("5");
  assert.deepEqual([amount().readOnly, amount().value], [true, ""]);
  await show({ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS });
  assert.deepEqual([amount().readOnly, amount().value], [false, ""], "nothing typed before comes back");
  assert.ok(container.querySelector(`button[aria-label="Change sell token (${coin.symbol})"]`));
  await type("5");
  assert.equal(amount().value, "5");
});

test("a pending withdrawal stays checkable after its exact balance falls to zero", async (t) => {
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { SocialViewerProvider } = await import("../SignInGate");
  const { queryKeys } = await import("#web/lib/query/keys.ts");
  const reads = walletReads(FIXTURE_COINS);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = reads.wrap(originalFetch);
  const client = createTestQueryClient();
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    client.clear();
    container.remove();
  });
  const sent = { key: "one", requestId: "request", digest: "digest" };
  const requests: Parameters<Parameters<typeof CoinSheet>[0]["onWithdraw"]>[] = [];
  const onWithdraw: Parameters<typeof CoinSheet>[0]["onWithdraw"] = async (...request) => {
    requests.push(request);
    return requests.length === 1 ? sent : true;
  };
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={ACCESS_TOKEN}>
    <CoinSheet first={{ kind: "wd", key: "usdc" }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={onWithdraw} open session={1} trading={{ ...trading, walletAddress: FIXTURE_WALLET_ADDRESS }} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS }} />
  </SocialViewerProvider>)));
  const button = (text: string) => [...container.querySelectorAll("button")].find((each) => each.textContent === text);
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const destination = container.querySelector<HTMLInputElement>('input[aria-describedby$="-msg"]')!;
  await act(async () => {
    for (const [input, value] of [[amount, "10"], [destination, `0x${"a3".repeat(32)}`]] as const) {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    }
  });
  const ready = await waitFor(() => button("Withdraw 10\u00a0USDC"), "withdrawal is funded");
  await act(async () => ready.click());
  reads.state.coins = [];
  await act(async () => { await client.invalidateQueries({ queryKey: queryKeys.me.wallet() }); });
  await waitFor(() => container.textContent?.includes("Available 0\u00a0USDC"), "withdrawal balance has updated");
  assert.equal(amount.disabled, true);
  assert.equal(destination.disabled, true);
  const check = button("Check withdrawal")!;
  assert.equal(check.disabled, false);
  await act(async () => check.click());
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], [requests[0]![0], requests[1]![1], sent], "it asks after the very request and digest that were sent");
});

test("a withdrawal uses the current SuiNS destination and ignores a late result for an edited name", async (t) => {
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { SocialViewerProvider } = await import("../SignInGate");
  const reads = walletReads(FIXTURE_COINS);
  t.mock.method(globalThis, "fetch", reads.wrap(globalThis.fetch));
  const client = createTestQueryClient();
  const stale = Promise.withResolvers<{ address: string }>();
  const recipient = `0x${"a3".repeat(32)}`;
  const typedAddress = `0x${"b4".repeat(32)}`;
  const lookup = t.mock.method(SuiGrpcClient.prototype, "resolveNameServiceAddress", async ({ name }: { name: string }) =>
    name === "first.sui" ? stale.promise : { address: name === "kotaro.sui" ? recipient : null }
  );
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const sent: string[] = [];
  const onWithdraw: Parameters<typeof CoinSheet>[0]["onWithdraw"] = async ({ recipient }) => {
    sent.push(recipient);
    return true;
  };
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={ACCESS_TOKEN}>
    <CoinSheet first={{ kind: "wd", key: "usdc" }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={onWithdraw} open session={1} trading={{ ...trading, walletAddress: FIXTURE_WALLET_ADDRESS }} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: [] }} />
  </SocialViewerProvider>)));
  const to = container.querySelector<HTMLInputElement>('input[aria-describedby$="-msg"]')!;
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const edit = (input: HTMLInputElement, value: string) => {
    setInputValue(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  };
  await act(async () => {
    edit(amount, "10");
    to.focus();
    edit(to, "first.sui");
    to.blur();
  });
  const withdrawButton = () => [...container.querySelectorAll("button")].find((button) => /Withdraw 10/.test(button.textContent ?? ""));
  assert.ok(container.querySelector('[aria-label="Looking up SuiNS name"]'));
  assert.equal(withdrawButton(), undefined, "an unresolved name cannot be submitted");

  await act(async () => {
    to.focus();
    edit(to, typedAddress);
    stale.resolve({ address: `0x${"c5".repeat(32)}` });
  });
  assert.equal(to.value, typedAddress);

  // On Blast @kotaro is a trader, and kotaro.sui can belong to somebody else.
  await act(async () => {
    to.focus();
    edit(to, "@kotaro");
    to.blur();
  });
  assert.deepEqual([to.value, to.getAttribute("aria-invalid"), withdrawButton()], ["@kotaro", "true", undefined]);
  assert.match(container.textContent!, /Use a 0x address or name\.sui/);
  assert.equal(lookup.mock.callCount(), 1, "only first.sui was looked up");

  // `onBlur` is the only thing that starts a SuiNS lookup (`CoinSheet.tsx`), so this step owns the
  // focus it blurs, as the two steps above do. It used to rely on the focus the previous step left,
  // and the withdraw form takes that focus back: its mount effect calls `focusAfterDelay` on the
  // amount field with a 60 ms delay, which is a plain `setTimeout`, and `act` does not hold real
  // timers back. When that timer landed between the previous step and this one, `to.blur()` fired no
  // event, no lookup began, and the wait below sat on an idle sheet for its full 30 s while the DOM
  // read "Press Enter or leave the field to look up the name."
  await act(async () => {
    to.focus();
    edit(to, "KOTARO.SUI");
    to.blur();
  });
  await waitFor(() => to.value === recipient, "SuiNS resolves the edited destination");
  assert.equal(container.querySelector('.sr-only[role="status"]')?.textContent, `SuiNS name resolved to ${recipient}.`);
  const send = await waitFor(() => {
    const button = withdrawButton();
    return button && !button.disabled ? button : null;
  }, "exact balance and resolved recipient make the withdrawal actionable");
  await act(async () => send.click());
  assert.deepEqual(sent, [recipient]);
});

test("Fund keeps its layout mounted as the wallet loads and balances refresh", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const render = (wallet: Parameters<typeof CoinSheet>[0]["wallet"]) => <CoinSheet first={{ kind: "fund" }} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={async () => false} open session={1} trading={trading} wallet={wallet} />;
  await act(async () => root.render(render({ status: "loading" })));
  const pendingContent = document.querySelector("[data-coin-ready]");
  assert.ok(pendingContent);
  assert.ok(document.querySelector(".qrSkeleton"));
  const copy = document.querySelector('button[aria-label="Copy address"]');
  assert.equal(copy?.hasAttribute("disabled"), true);
  const ready = { status: "ready" as const, address: FIXTURE_WALLET_ADDRESS, fee: "sponsored" as const, coins: FIXTURE_COINS };
  await act(async () => root.render(render(ready)));
  const content = document.querySelector("[data-coin-ready]");
  assert.equal(content, pendingContent, "authentication updates the mounted layout");
  assert.equal(document.querySelector(".qrSkeleton"), null);
  assert.equal(document.querySelector('[aria-label="Loading your Blast wallet"]'), null);
  assert.equal(document.querySelector('button[aria-label="Copy address"]')?.hasAttribute("disabled"), false);
  await act(async () => root.render(render({ ...ready, coins: [...FIXTURE_COINS] })));
  assert.equal(document.querySelector("[data-coin-ready]"), content, "polling must not restart the entrance or reset focus");
});

test("coin search keeps skeletons until the answer arrives, then shows empty or failure copy", async (t) => {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  for (const fail of [false, true]) {
    const answer = Promise.withResolvers<readonly typeof FIXTURE_COINS[number][] | null>();
    await act(async () => root.render(<TokenPickerBody current={FIXTURE_COINS[0]!} hidden={false} key={String(fail)} listCoins={() => answer.promise} onPick={noop} pins={[]} wallet={FIXTURE_COINS} />));
    await act(async () => {
      const input = container.querySelector<HTMLInputElement>("input[role=combobox]")!;
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "xyz");
      input.dispatchEvent(new window.Event("input", {bubbles: true}));
    });
    assert.ok(container.querySelector('[aria-label="Loading more coins"]'));
    assert.doesNotMatch(container.textContent, /No coins match/);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 220)));
    await act(async () => { if (fail) answer.reject(new Error("offline")); else answer.resolve([]); });
    assert.equal(container.querySelector('[aria-label="Loading more coins"]'), null);
    assert.match(container.textContent, fail ? /More coins could not load\. Try searching again\. Code: service_unavailable\./ : /No coins match “xyz”/);
  }
});

test("picker keeps resolved coins, search, chips and known balances when a refresh fails", async (t) => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const coin = { ...FIXTURE_COINS[0]!, key: "remote", coinType: "remote", symbol: "REMOTE", name: "Remote coin" };
  const first = async () => [coin];
  const next = Promise.withResolvers<readonly typeof coin[] | null>();
  const second = () => next.promise;
  const render = (listCoins: typeof first | typeof second) => <TokenPickerBody current={FIXTURE_COINS[0]!} hidden={false} listCoins={listCoins} onPick={noop} pins={[]} wallet={FIXTURE_COINS} />;
  await act(async () => root.render(render(first)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  const input = container.querySelector("input");
  const chips = container.querySelector('[aria-label="Common coins"]');
  const results = container.querySelector(".tpResults");
  assert.match(results!.textContent!, /Remote coin/);
  await act(async () => root.render(render(second)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  await act(async () => { next.reject(new PublicError("More coins could not load. Try searching again.", { code: "service_unavailable", requestId: "more-coins-reference" })); });
  assert.equal(container.querySelector("input"), input);
  assert.equal(container.querySelector('[aria-label="Common coins"]'), chips);
  assert.equal(container.querySelector(".tpResults"), results);
  assert.match(results!.textContent!, /Remote coin/);
  assert.match(container.textContent, /More coins could not load\. Try searching again\. Code: service_unavailable\. Reference: more-coins-reference\./);
  assert.match(container.querySelector('[aria-label="Coins"]')!.textContent!, /USDC/);
});

test("a confirmed presale buy closes the coin window, and a failed read behind it says nothing on the way out", async (t) => {
  const { ALON_ID, ALON_NOW, ALON_READ, TSUI } = await import("../../../../test/fixtures/social/commit/alon.ts");
  t.mock.method(Date, "now", () => ALON_NOW);
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { SocialViewerProvider } = await import("../SignInGate");
  const { FeedOverlaysProvider } = await import("../feed-ui/shell-bridge");
  const { createCommitQuotes } = await import("../commit/commit-quote");
  const { commitSaleOf, commitViewerOf } = await import("../commit/commit-view");
  const wallet = installWalletReads([TSUI], FIXTURE_WALLET_ADDRESS);
  const client = createTestQueryClient();
  const sale = commitSaleOf(ALON_READ, { suiUsd: null })!;
  let refreshFailed = false;
  const facts = { detail: ALON_READ, sale, viewer: { ...commitViewerOf({ sale, wallet: null, entry: null, allowlist: null }), quoteBalance: 50 }, wallet: WALLET_FACTS, blockers: [], proof: null };
  const quotes = createCommitQuotes({ client, read: async () => { if (refreshFailed) throw new Error("offline"); return facts; } });
  const kit: import("../commit/commit-kit").CommitKit = { signedIn: true, quotes, quotePayment: async () => assert.fail("unexpected swap quote"), signIn: noop, deposit: noop,
    send: async (_facts, input, options) => {
      refreshFailed = true;
      assert.equal(input.quoteAtoms, "10000000001");
      assert.ok(options?.onConfirmed);
      options.onConfirmed();
      return { status: "sent", digest: "mock" };
    } };
  const coin: import("./coin-model").WalletCoinView = { ...TSUI, key: ALON_ID, coinType: ALON_READ.presale.sale_token, name: "alon", symbol: "ALON", atoms: 0n, amount: 0,
    presale: { presaleId: ALON_ID, inPresale: true, trading: false, venue: "bluefin", multiple: null, quoteType: TSUI.coinType, quoteSymbol: "TSUI" } };
  const container = document.createElement("div"); container.setAttribute("data-blast-ui", ""); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); quotes.dispose(); client.clear(); });
  let dismissed = 0;
  const render = (wallet: Parameters<typeof CoinSheet>[0]["wallet"], open = true) => withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><FeedOverlaysProvider value={{ commitKit: kit }}>
      <CoinSheet first={{ kind: "trade", key: TSUI.key, out: ALON_ID, focus: "buy" }} extraCoins={[TSUI, coin]} onClose={() => { dismissed++; }}
        onCopy={noop} onRetry={noop} onWithdraw={async () => false} open={open} session={1} trading={trading} wallet={wallet} />
    </FeedOverlaysProvider></SocialViewerProvider>);
  await act(async () => root.render(render({ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "wallet", coins: [TSUI] })));
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await waitFor(() => wallet.state.reads.length > 0 && client.isFetching() === 0, "the payment balance was read");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(amount, "10.000000001");
    amount.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () => container.querySelector<HTMLButtonElement>('[data-kind="commit"] [id^="go-"]')!.click());
  assert.equal(dismissed, 1, "a confirmed buy closes its window");
  await act(async () => root.render(render({ status: "error" }, false)));
  assert.equal(container.querySelector('[role="alert"]')?.textContent, undefined);
  assert.doesNotMatch(container.textContent!, /could not load|could not be confirmed|didn’t load|Not enough|Choose another coin/);
});

test("a searched holding outside the initial wallet page opens its withdrawal form", async (t) => {
  Object.assign(window, { reducedMotion: true });
  t.after(() => Reflect.deleteProperty(window, "reducedMotion"));
  const container = document.createElement("div"); container.setAttribute("data-blast-ui", ""); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const coin = { ...FIXTURE_COINS[0]!, key: "unseen", coinType: "unseen", symbol: "UNSEEN", name: "Unseen coin" };
  await act(async () => root.render(<CoinSheet first={{ kind: "pick", mode: "withdraw" }} listHoldings={async () => ({ coins: [coin], total: 1, page: 1 })} onClose={noop} onCopy={noop} onRetry={noop} onWithdraw={async () => false} open session={1} trading={trading} wallet={{ status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS }} />));
  await act(async () => new Promise(resolve => setTimeout(resolve, 30)));
  const row = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Unseen coin"))!;
  assert.ok(row);
  await act(async () => row.click());
  assert.match(container.textContent!, /Withdraw UNSEEN/);
  assert.ok(container.querySelector('input[aria-describedby$="-msg"]'), "the selected row remains available before a fresh wallet read");
});

test("a catalog miss waits for the same query in wallet holdings", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  type Loader = NonNullable<Parameters<typeof TokenPickerBody>[0]["listHoldings"]>;
  const holdings = Promise.withResolvers<Awaited<ReturnType<Loader>>>();
  const listHoldings: Loader = () => holdings.promise;
  await act(async () => root.render(<TokenPickerBody current={FIXTURE_COINS[0]!} hidden={false} listCoins={async () => []} listHoldings={listHoldings} onPick={noop} pins={[]} wallet={[]} />));
  const input = container.querySelector<HTMLInputElement>("input[role=combobox]")!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await type("xyz");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 220)));
  assert.ok(container.querySelector('[aria-label="Loading your coins"]'));
  assert.doesNotMatch(container.textContent, /No coins match/);
  await act(async () => holdings.resolve({ coins: [], total: 0, page: 1 }));
  assert.match(container.textContent, /No coins match/);
  await type("other");
  await type("xyz");
  assert.doesNotMatch(container.textContent, /No coins match/, "returning to a query must wait for its new reads");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Clear coin search"]')!.click());
  assert.equal(input.value, "");

});
