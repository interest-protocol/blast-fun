import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import { installTestDom, isOff, pressDuring, secondTap, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { WalletWithdrawInput, WithdrawalPreference } from "./use-wallet-withdraw.ts";
import type { WalletWithdrawView } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";

const lookups: { answer: (address: string | null) => void; fail: () => void }[] = [];
Object.assign(globalThis, { lookUpName: () => new Promise((resolve, reject) => lookups.push({ answer: resolve, fail: () => reject(new Error("offline")) })) });
const names = new URL("../../../../lib/sui-address-input.ts", import.meta.url).href;
const namesUrl = `data:text/javascript,${encodeURIComponent(`export { dotSuiName } from ${JSON.stringify(names)}; export const resolveSuiName = () => globalThis.lookUpName();`)}`;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "#web/lib/sui-address-input.ts" && context.parentURL?.endsWith("/use-wallet-withdraw.ts")) return { shortCircuit: true, url: namesUrl };
  return next(specifier, context);
} });

const { document, window } = installTestDom();
const { act } = await import("react");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { createRoot } = await import("react-dom/client");
const { useWalletWithdraw } = await import("./use-wallet-withdraw.ts");
const { closeWallet, openWallet } = await import("./wallet-store.ts");
const { WalletWithdraw } = await import("#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx");

async function ready(t: TestContext, initial: WithdrawalPreference = { status: "ready" }) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const recipient = "0x" + "b".repeat(64);
  const send = t.mock.fn<WalletWithdrawInput["send"]>(async () => ({ status: "sent", digest: "receipt" }));
  const told = t.mock.fn<WalletWithdrawInput["onResult"]>();
  let view!: WalletWithdrawView;
  const sui: WalletWithdrawInput["coins"] = [{ key: "sui", coinType: "0x2::sui::SUI", symbol: "SUI", name: "Sui", decimals: 9,
    atoms: 5_000_000_000n, amount: 5, price: 3, value: 15, iconUrl: null, round: true, presale: null }];
  function Form({ preference, own, coins }: Pick<WalletWithdrawInput, "preference" | "own" | "coins">) {
    view = useWalletWithdraw({ preference, own, coins, active: true, fee: "sponsored", send, onResult: told, onDone: () => undefined });
    return <WalletWithdraw view={view} />;
  }
  const render = (preference: WithdrawalPreference, own = "0x" + "a".repeat(64), coins = sui) => act(async () => root.render(<Form coins={coins} own={own} preference={preference} />));
  await render(initial);
  await act(async () => {
    assert.equal(view.step, "list");
    view.onPick("sui");
  });
  await act(async () => {
    assert.equal(view.step, "form");
    view.onAmount("2");
    view.onTo(recipient);
  });
  const form = () => {
    assert.equal(view.step, "form");
    return view;
  };
  const button = () => host.querySelector<HTMLButtonElement>("#ws-wd-go")!;
  /** A press through the button itself, and the frame in which it moves the focus. */
  const press = () => act(async () => {
    button().click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  return { button, form, host, press, render, send, told, view: () => view };
}

test("the withdraw list draws and says the check of a verified coin, with amounts hidden too", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  host.dataset.blastUi = "";
  const root = createRoot(host);
  t.after(async () => {
    setShellPref("amountsHidden", false);
    await act(async () => root.unmount());
    host.remove();
  });
  const held = { key: "a", coinType: "0x1::a::A", symbol: "AAA", name: "Coin A", decimals: 9, atoms: 5_000_000_000n, amount: 5, price: 3, value: 15, iconUrl: null, round: false, presale: null };
  const coins = [{ ...held, verifiedTeam: true as const }, { ...held, key: "b", coinType: "0x1::b::B", symbol: "BBB", value: 10 }];
  function List() {
    return <WalletWithdraw view={useWalletWithdraw({ preference: { status: "ready" }, own: "0x" + "a".repeat(64), active: true, fee: "sponsored", send: async () => ({ status: "sent", digest: "" }), onResult: () => undefined, onDone: () => undefined, coins })} />;
  }
  await act(async () => root.render(<List />));
  const rows = () => [...host.querySelectorAll('[aria-label="Your coins"] button')].map((row) => [row.getAttribute("aria-label"), row.querySelectorAll(".k-vb").length]);
  assert.deepEqual(rows(), [["AAA, Verified, 5, worth $15.00. Withdraw", 1], ["BBB, 5, worth $10.00. Withdraw", 0]]);
  await act(async () => setShellPref("amountsHidden", true));
  assert.deepEqual(rows(), [["AAA, Verified. Withdraw", 1], ["BBB. Withdraw", 0]]);
});

test("Withdraw starts immediately by default and ignores a second press before React renders", async (t) => {
  const { form, send, view } = await ready(t);
  await act(async () => {
    form().action.onPress();
    form().action.onPress();
    assert.equal(send.mock.callCount(), 1);
  });
  const done = view();
  assert.ok(done.step === "done");
  assert.equal(done.digest, "receipt", "the sent screen links the transaction that landed");
});

test("the whole address stands above the button for a typed address and for a name", async (t) => {
  const { form, host } = await ready(t);
  const line = () => host.querySelector("#ws-wd-line")!.textContent;
  assert.equal(line(), `Send 2 SUI ($6.00) to0x${"b".repeat(64)}Transfers can’t be reversed.`);
  const asked = lookups.length;
  await act(async () => form().onTo("pal.sui"));
  assert.equal(line(), "", "nothing to check until the name answers");
  await waitFor(() => lookups.length === asked + 1, "the lookup");
  await act(async () => lookups[asked]!.answer("0x" + "c".repeat(64)));
  assert.equal(line(), `Send 2 SUI ($6.00) to pal.sui0x${"c".repeat(64)}Transfers can’t be reversed.`);
});

test("a send that breaks off gives the button back, and says to check the wallet first", async (t) => {
  const { button, form, press, send, view } = await ready(t);
  send.mock.mockImplementationOnce(async () => { throw new Error("connection lost"); });
  await press();
  assert.equal(form().action.working, null, "the button no longer says Sending");
  assert.match(form().line.text, /Check your wallet before trying again/);
  assert.equal(form().line.err, true);
  assert.equal(button().textContent, "Withdraw 2 SUI");
  await press();
  assert.equal(send.mock.callCount(), 2);
  assert.equal(view().step, "done");
});

const attempt = { key: "all of it", requestId: "one", digest: "sent", earlier: false };
const pending = async () => ({ status: "pending" as const, message: "Still confirming.", attempt });

test("a pending withdrawal stays checkable after its exact balance falls to zero", async (t) => {
  const { button, form, host, press, render, send, view } = await ready(t);
  await act(async () => form().onPreset(100));
  const answer = Promise.withResolvers<Awaited<ReturnType<typeof pending>>>();
  send.mock.mockImplementationOnce(() => answer.promise);
  await press();
  await render({ status: "ready" }, undefined, []);
  assert.equal(form().amount, "5", "the form stays while the send is out and the coin has left");
  await act(async () => answer.resolve(await pending()));
  assert.match(host.textContent!, /Available 0\u00a0SUI/);
  assert.deepEqual(form().line, { text: "Still confirming.", address: null, err: false });
  await act(async () => { form().onAmount("1"); form().onTo("0x12"); form().onPreset(50); });
  assert.deepEqual([form().amount, form().to], ["5", "0x" + "b".repeat(64)]);
  assert.ok(host.querySelector<HTMLInputElement>("#ws-wd-amt")!.readOnly);
  // Sui says nothing, then the check itself breaks off, then it has landed.
  send.mock.mockImplementationOnce(pending, 1);
  send.mock.mockImplementationOnce(async () => { throw new Error("connection lost"); }, 2);
  for (let check = 1; check <= 3; check += 1) {
    assert.equal(button().textContent, "Check withdrawal");
    await press();
  }
  assert.equal(view().step, "done");
  assert.deepEqual(send.mock.calls.map(({ arguments: [, atoms, to, check] }) => [atoms, to, check]),
    [undefined, attempt, attempt, attempt].map((check) => [5_000_000_000n, "0x" + "b".repeat(64), check]), "every later press only asks after the one that was sent");
});

test("another coin can be withdrawn while one waits to be confirmed, and that one's message stays", async (t) => {
  const { button, form, host, press, send, told, view } = await ready(t);
  send.mock.mockImplementationOnce(pending);
  await press();
  assert.equal(button().textContent, "Check withdrawal");
  const change = host.querySelector<HTMLButtonElement>('[aria-label="SUI. Change coin"]')!;
  assert.equal(change.getAttribute("aria-disabled"), null);
  await act(async () => change.click());
  assert.deepEqual(told.mock.calls.at(-1)!.arguments, [await pending(), "2 SUI", false], "told as off the form, so its toast stays");
  await act(async () => { const list = view(); assert.ok(list.step === "list"); list.onPick("sui"); });
  await act(async () => form().onAmount("1"));
  assert.equal(button().textContent, "Withdraw 1 SUI");
  assert.equal(send.mock.callCount(), 1);
});

test("a send that lands after another wallet was chosen leaves that wallet's form alone", async (t) => {
  const { button, form, press, render, send, told } = await ready(t);
  const answer = Promise.withResolvers<Awaited<ReturnType<WalletWithdrawInput["send"]>>>();
  send.mock.mockImplementationOnce(() => answer.promise);
  await press();
  await render({ status: "ready" }, "0x" + "c".repeat(64));
  await act(async () => answer.resolve({ status: "sent", digest: "receipt" }));
  assert.deepEqual([form().amount, form().to], ["2", "0x" + "b".repeat(64)], "no Sent, and nothing it holds is cleared");
  assert.equal(button().textContent, "Withdraw 2 SUI");
  assert.deepEqual(told.mock.calls.map(({ arguments: [, amount, seen] }) => [amount, seen]), [["2 SUI", false]]);
});

test("a withdrawal that waits belongs to the wallet it left", async (t) => {
  const { button, form, press, render, send } = await ready(t);
  send.mock.mockImplementationOnce(pending);
  await press();
  await render({ status: "ready" }, "0x" + "c".repeat(64));
  assert.equal(button().textContent, "Withdraw 2 SUI");
  await act(async () => form().onAmount("1"));
  await render({ status: "ready" });
  assert.deepEqual([button().textContent, form().amount], ["Check withdrawal", "2"], "what was sent, not what the other wallet typed");
});

test("switching between opted-in accounts cancels the original timer and releases the form", async (t) => {
  const { form, render, send } = await ready(t, { status: "ready", undoAccount: "alice" });
  const clear = t.mock.method(window, "clearInterval");
  await act(async () => form().action.onPress());
  assert.equal(form().action.working, "Sending in 3");
  await render({ status: "ready", undoAccount: "bob" });
  assert.equal(clear.mock.callCount(), 1);
  assert.equal(form().counting, false);
  assert.equal(send.mock.callCount(), 0);
  await act(async () => form().action.onPress());
  assert.equal(form().action.working, "Sending in 3");
  await act(async () => form().onUndo());
  assert.equal(send.mock.callCount(), 0);
});

test("a late opt-in and a failed settings read never start an immediate send", async (t) => {
  const { button, form, press, render, send } = await ready(t, { status: "pending" });
  assert.equal(form().action.waiting, "Checking your settings");
  await press();
  const retry = t.mock.fn();
  await render({ status: "error", retry });
  assert.equal(button().textContent, "Settings couldn’t load. Try again");
  await press();
  assert.equal(retry.mock.callCount(), 1);
  assert.equal(send.mock.callCount(), 0);
  await render({ status: "ready", undoAccount: "alice" });
  assert.equal(button().textContent, "Withdraw 2 SUI");
  await press();
  assert.equal(button().textContent, "Sending in 3");
  assert.equal(send.mock.callCount(), 0);
});

test("a double tap on Undo stops the withdrawal and never starts it again", async (t) => {
  const { button, form, host, press, send } = await ready(t, { status: "ready", undoAccount: "alice" });
  await press();
  assert.equal(form().counting, true);
  const undo = [...host.querySelectorAll("button")].find((each) => each.textContent === "Undo")!;
  await act(async () => undo.click());
  assert.equal(button().textContent, "Withdraw 2 SUI");
  await act(async () => secondTap(button()));
  assert.equal(form().counting, false);
  await press();
  assert.equal(form().counting, true, "the next press counts");
  await act(async () => form().onUndo());
  assert.equal(send.mock.callCount(), 0);
});

test("leaving the page cancels an opted-in withdrawal", async (t) => {
  const { form, send } = await ready(t, { status: "ready", undoAccount: "alice" });
  await act(async () => form().action.onPress());
  assert.equal(form().counting, true);
  await act(async () => { window.dispatchEvent(new window.Event("pagehide")); });
  assert.equal(form().counting, false);
  assert.equal(send.mock.callCount(), 0);
});

test("a press on what is wrong goes to that field, and a ready button sends once", async (t) => {
  const { button, form, press, send } = await ready(t);
  await act(async () => form().onAmount("9"));
  assert.equal(button().textContent, "Not enough SUI");
  await press();
  assert.equal(document.activeElement?.id, "ws-wd-amt");
  assert.equal(document.activeElement?.getAttribute("aria-describedby"), button().id, "the field reads the reason");
  await act(async () => form().onAmount("2"));
  await act(async () => form().onTo("0x12"));
  await press();
  assert.equal(document.activeElement?.id, "ws-wd-to");
  assert.equal(document.activeElement?.getAttribute("aria-describedby"), button().id);
  assert.equal(send.mock.callCount(), 0);
  await act(async () => form().onTo("0x" + "b".repeat(64)));
  assert.equal(button().textContent, "Withdraw 2 SUI");
  await act(async () => secondTap(button()));
  assert.equal(send.mock.callCount(), 0, "the second tap of the press on the reason");
  await press();
  assert.equal(send.mock.callCount(), 1);
});

test("a name that did not load is looked up again from the button, and only a press begun after it answers sends", async (t) => {
  const { button, form, press, send } = await ready(t);
  const asked = lookups.length;
  await act(async () => form().onTo("pal.sui"));
  assert.ok(isOff(button()));
  await waitFor(() => lookups.length === asked + 1, "the first lookup");
  await act(async () => lookups[asked]!.fail());
  assert.equal(button().textContent, "That name couldn’t load. Try again");
  await press();
  assert.equal(button().textContent, "Withdraw 2 SUI");
  assert.ok(isOff(button()));
  await waitFor(() => lookups.length === asked + 2, "the second lookup");
  await pressDuring(button(), () => act(async () => lookups[asked + 1]!.answer("0x" + "c".repeat(64))));
  assert.ok(!isOff(button()));
  assert.equal(send.mock.callCount(), 0, "a press that began while the name was looked up");
  await press();
  assert.deepEqual(send.mock.calls.map(({ arguments: [coin, atoms, to] }) => [coin.symbol, atoms, to]), [["SUI", 2_000_000_000n, "0x" + "c".repeat(64)]]);
});

for (const [how, typed] of [["typed", ["pal.su", "pal.sui"]], ["pasted", ["pal.sui"]]] as const) {
  test(`a name ${how} again waits for its own answer, and never sends to the address it had before`, async (t) => {
    const { button, host, press, send } = await ready(t);
    const asked = lookups.length;
    const field = host.querySelector<HTMLInputElement>("#ws-wd-to")!;
    const enter = (name: string) => act(async () => { setInputValue(field, name); field.dispatchEvent(testEvent("input")); });
    await enter("pal.sui");
    await waitFor(() => lookups.length === asked + 1, "the first lookup");
    await act(async () => lookups[asked]!.answer("0x" + "c".repeat(64)));
    assert.ok(!isOff(button()));
    for (const name of typed) await enter(name);
    assert.ok(isOff(button()));
    await press();
    assert.equal(send.mock.callCount(), 0);
    await waitFor(() => lookups.length === asked + 2, "the second lookup");
    await act(async () => lookups[asked + 1]!.answer("0x" + "d".repeat(64)));
    await press();
    assert.deepEqual(send.mock.calls.map(({ arguments: [, , to] }) => to), ["0x" + "d".repeat(64)]);
  });
}

test("a press sends nothing when the amount, the address, the wallet or the Undo choice changed before it lifts", async (t) => {
  const { button, form, press, render, send } = await ready(t, { status: "ready", undoAccount: "alice" });
  const wallet = "0x" + "e".repeat(64);
  const changes = [
    () => act(async () => form().onPreset(50)),
    () => act(async () => form().onTo("0x" + "d".repeat(64))),
    () => render({ status: "ready", undoAccount: "alice" }, wallet),
    () => render({ status: "ready" }, wallet),
  ];
  for (const change of changes) {
    await pressDuring(button(), change);
    assert.match(button().textContent, /^Withdraw .+ SUI$/);
    assert.equal(form().counting, false);
    assert.equal(send.mock.callCount(), 0);
  }
  await press();
  assert.deepEqual(send.mock.calls.map(({ arguments: [, atoms, to] }) => [atoms, to]), [[2_500_000_000n, "0x" + "d".repeat(64)]], "the next press sends what is on screen");
});

test("Withdraw says no balance while balances are hidden", async (t) => {
  document.body.dataset.blastUi = "";
  document.body.dataset.amounts = "hidden";
  t.after(() => { delete document.body.dataset.blastUi; delete document.body.dataset.amounts; });
  const { host, form } = await ready(t);
  assert.match(host.textContent!, /Available ••••/);
  await act(async () => form().onChange());
  assert.match(host.querySelector("li")!.textContent!, /^SUI••••$/);
});

test("the form drawn again for another width goes on with what was typed, but never with what was sent", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  const coins: WalletWithdrawInput["coins"] = [{ key: "sui", coinType: "0x2::sui::SUI", symbol: "SUI", name: "Sui", decimals: 9, atoms: 5_000_000_000n, amount: 5, price: 3, value: 15, iconUrl: null, round: true, presale: null }];
  const sent = Promise.withResolvers<Awaited<ReturnType<WalletWithdrawInput["send"]>>>();
  let view!: WalletWithdrawView;
  function Form() {
    view = useWalletWithdraw({ preference: { status: "ready" }, own: "0x" + "a".repeat(64), coins, active: true, fee: "sponsored", send: () => sent.promise, onResult: () => undefined, onDone: () => undefined });
    return <WalletWithdraw view={view} />;
  }
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    closeWallet("sheet");
  });
  const draw = (frame: string) => act(async () => root.render(<Form key={frame} />));
  const form = () => { assert.ok(view.step === "form"); return view; };
  openWallet("withdraw");
  await draw("phone");
  await act(async () => { assert.ok(view.step === "list"); view.onPick("sui"); });
  await act(async () => { form().onAmount("2"); form().onTo("0x" + "b".repeat(64)); });
  await draw("desktop");
  assert.deepEqual([form().amount, form().to], ["2", "0x" + "b".repeat(64)]);
  await act(async () => form().action.onPress());
  await draw("phone again");
  assert.equal(view.step, "list", "a second press cannot send it twice");
  await act(async () => { assert.ok(view.step === "list"); view.onPick("sui"); });
  await act(async () => form().onAmount("3"));
  closeWallet("sheet");
  openWallet("withdraw");
  await draw("desktop again");
  assert.equal(view.step, "list", "each opening starts empty");
});

test("what an earlier withdrawal came to stays said when the form is drawn again, and only for its own wallet", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  const coins: WalletWithdrawInput["coins"] = [{ key: "sui", coinType: "0x2::sui::SUI", symbol: "SUI", name: "Sui", decimals: 9, atoms: 5_000_000_000n, amount: 5, price: 3, value: 15, iconUrl: null, round: true, presale: null }];
  let view!: WalletWithdrawView;
  function Form({ own }: Readonly<{ own: string }>) {
    view = useWalletWithdraw({ preference: { status: "ready" }, own: "0x" + own.repeat(64), coins, active: true, fee: "sponsored", send: async () => ({ status: "sent", digest: "D", earlier: true }), onResult: () => undefined, onDone: () => undefined });
    return <WalletWithdraw view={view} />;
  }
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    closeWallet("sheet");
  });
  const draw = (frame: string, own = "a") => act(async () => root.render(<Form key={frame} own={own} />));
  const form = () => { assert.ok(view.step === "form"); return view; };
  openWallet("withdraw");
  await draw("phone");
  await act(async () => { assert.ok(view.step === "list"); view.onPick("sui"); });
  await act(async () => { form().onAmount("2"); form().onTo("0x" + "b".repeat(64)); });
  await act(async () => form().action.onPress());
  assert.match(host.textContent!, /Your earlier withdrawal of 2 SUI went through/);
  await draw("desktop");
  assert.equal(form().amount, "2");
  assert.match(host.textContent!, /Your earlier withdrawal of 2 SUI went through/, "a press would send more, so it still says so");
  assert.ok(host.textContent!.includes("0x" + "b".repeat(64)), "and where a press sends it");
  await draw("other wallet", "c");
  assert.equal(view.step, "list", "another wallet starts empty");
});
