import assert from "node:assert/strict";
import test from "node:test";

import { sendAction, type IssueTarget } from "./send-action.ts";
import type { AirdropForm } from "./use-airdrop.tsx";

const READY = {
  viewer: { signedIn: true }, sender: "0xa", walletLoading: false, walletError: false, retryWallet: async () => {},
  coin: { coinType: "0x2::sui::SUI", symbol: "SUI" }, listKey: "2:77", parsed: { recipients: [{}, {}], issues: [], unwritten: [] },
  issue: null, estimate: { isError: false }, running: false, finished: false, unfinished: null, start: async () => {},
};
const actionOf = (change: object, goTo: (target: IssueTarget) => void = () => {}, signIn = () => {}) =>
  sendAction({ ...READY, ...change } as unknown as AirdropForm, goTo, signIn).action;

test("the button says what an airdrop waits for, and a press goes there", () => {
  const cases: [change: object, reason: string, target: IssueTarget | null][] = [
    [{ issue: "coin" }, "Choose a coin", "coin"],
    [{ issue: "amount" }, "Enter an amount", "amount"],
    [{ issue: "recipients" }, "Add a wallet", "rows"],
    [{ issue: "list", parsed: { recipients: [], issues: [1] } }, "Fix 1 row", "fix"],
    [{ issue: "list", parsed: { recipients: [], issues: Array(1_200) } }, "Fix 1,200 rows", "fix"],
    [{ issue: "unwritten", parsed: { unwritten: [4] } }, "Check 1 address", "check"],
    [{ issue: "unwritten", parsed: { unwritten: [4, 9, 700] } }, "Check 3 addresses", "check"],
    [{ issue: "too_many" }, "Up to 10,000 wallets at a time", null],
    [{ issue: "balance" }, "Not enough SUI", "coin"],
    [{ sender: null }, "Your Blast wallet isn’t ready yet", null],
    [{ sender: null, unfinished: { id: "kept" } }, "Your Blast wallet isn’t ready yet", null],
  ];
  for (const [change, reason, target] of cases) {
    const went: IssueTarget[] = [];
    const { block } = actionOf(change, (to) => went.push(to));
    assert.equal(block?.reason, reason);
    block?.goTo?.();
    assert.deepEqual(went, target ? [target] : [], reason);
  }
});

test("what did not load is read again from the button, the wallet before the draft", (t) => {
  const retryWallet = t.mock.fn(async () => {});
  const refetch = t.mock.fn(async () => {});
  const wallet = actionOf({ sender: null, walletError: true, retryWallet, issue: "coin" }).block;
  assert.equal(wallet?.reason, "Your wallet didn’t load. Try again");
  wallet?.fix?.();
  const gas = actionOf({ estimate: { isError: true, error: new Error("fetch failed"), refetch } }).block;
  assert.equal(gas?.reason, "Couldn’t estimate the gas. Try again");
  gas?.fix?.();
  for (const [message, reason] of [
    ["No valid gas coins found for the transaction.", "Not enough SUI for gas"],
    ["Insufficient balance of 0x2::pip::PIP for owner 0xa. Required: 9, Available: 1", "Not enough PIP"],
  ] as const) {
    const short = actionOf({ coin: { coinType: "0x2::pip::PIP", symbol: "PIP" }, estimate: { isError: true, error: new Error(message), refetch } }).block;
    assert.equal(short?.reason, reason);
    short?.goTo?.();
  }
  assert.deepEqual([retryWallet.mock.callCount(), refetch.mock.callCount()], [1, 3]);
});

test("Send, Resume and Send another each do their own thing, and nothing sends while an airdrop runs", (t) => {
  const start = t.mock.fn(async () => {});
  const signIn = t.mock.fn();
  const went: IssueTarget[] = [];
  const dismiss = t.mock.fn();
  const press = (change: object) => {
    const action = actionOf({ start, dismiss, ...change }, (to) => went.push(to), signIn);
    if (!action.block && !action.working && !action.waiting) action.onPress();
    return action.working ?? action.verb;
  };
  assert.equal(press({}), "Send airdrop");
  assert.equal(press({ unfinished: { id: "stopped" } }), "Resume");
  assert.equal(start.mock.callCount(), 2);
  assert.equal(press({ unfinished: { id: "sending" }, running: true }), "Sending…");
  assert.equal(press({ sender: "0xb", running: true }), "Sending…", "another wallet took over while the first one still sends");
  assert.equal(press({ walletLoading: true }), "Send airdrop");
  assert.equal(press({ finished: true }), "Send another");
  assert.equal(press({ viewer: { signedIn: false }, sender: null }), "Sign in");
  assert.deepEqual([start.mock.callCount(), signIn.mock.callCount(), dismiss.mock.callCount(), went], [2, 1, 1, ["rows"]]);
});

test("a press that began for another wallet, coin or list sends nothing", () => {
  const { terms } = actionOf({});
  for (const change of [{ sender: "0xb" }, { coin: { coinType: "0x3::pip::PIP" } }, { listKey: "2:78" }]) assert.notEqual(actionOf(change).terms, terms);
});
