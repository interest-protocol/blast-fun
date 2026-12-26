import assert from "node:assert/strict";
import test from "node:test";

import type { BridgeMainAction } from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import { bridgeInButton, bridgeOutButton, shortNote, type BridgeOutState } from "./bridge-button.ts";
import { bridgeAction, CHAINS, type ActionInput } from "./bridge-model.ts";

const USDC = CHAINS.base.tokens.find((token) => token.symbol === "USDC")!;

/** What the button says and what a press does: `says` marks a wait with "…". */
function reader() {
  const pressed: string[] = [];
  const press = (name: string) => () => { pressed.push(name); };
  function read({ verb, block, waiting, working, onPress }: BridgeMainAction): [string, string | null] {
    const run = working || waiting ? null : block ? block.fix ?? block.goTo ?? null : onPress;
    pressed.length = 0;
    run?.();
    const words = working ?? block?.reason ?? (waiting ? `${verb as string}…` : verb as string);
    return [words, pressed[0] ?? null];
  }
  return { press, read };
}

const READY_IN: ActionInput = {
  paused: false, signedIn: true, blastAddress: `0x${"ab".repeat(32)}`, sourceConnected: true, wrongChain: false, atoms: 1n, balanceReady: true, insufficient: false,
  quoting: false, quoteFailed: false, hasQuote: true, busy: false, needsApproval: false, rateChanged: false,
};

test("into Sui, the button names the next step or why there is none, in order", () => {
  const { press, read } = reader();
  const paths = { press: press("step"), focusAmount: press("amount"), retryBalance: press("balance") };
  const button = (change: Partial<ActionInput>, more: Partial<Parameters<typeof bridgeInButton>[1]> = {}) => {
    const input = { ...READY_IN, ...change };
    return bridgeInButton(bridgeAction(input), { chain: CHAINS.base, token: USDC, atoms: input.atoms, invalid: false, balanceFailed: false, working: null, ...more }, paths);
  };
  const cases: [Partial<ActionInput>, string, string | null, Parameters<typeof button>[1]?][] = [
    [{ paused: true, signedIn: false }, "Bridging is paused", null],
    [{ signedIn: false, sourceConnected: false }, "Sign in", "step"],
    [{ blastAddress: null }, "Bridge…", null],
    [{ blastAddress: null, sourceConnected: false }, "Connect Base wallet…", null],
    [{ sourceConnected: false, atoms: null }, "Connect Base wallet", "step"],
    [{ wrongChain: true }, "Switch to Base", "step"],
    [{ evmUnconfirmed: true, atoms: null }, "I checked, start over", "step"],
    [{ evmUnconfirmed: true, wrongChain: true }, "I checked, start over", "step"],
    [{ solanaPending: true }, "Check Solana transfer", "step"],
    [{ busy: true, needsApproval: true }, "Confirm in MetaMask…", null, { working: "Confirm in MetaMask…" }],
    [{ atoms: null }, "Enter an amount", "amount"],
    [{ atoms: null }, "Check the amount", "amount", { invalid: true }],
    [{ balanceReady: false }, "Bridge…", null],
    [{ balanceReady: false }, "Balance couldn’t load. Try again", "balance", { balanceFailed: true }],
    [{ insufficient: true }, "Not enough USDC", "amount"],
    [{ quoting: true }, "Bridge…", null],
    [{ hasQuote: false }, "Bridge…", null],
    [{ hasQuote: false, quoteFailed: true }, "Try again", "step"],
    [{ quoteFailed: true, quoting: true }, "Bridge…", null],
    [{ hasQuote: false, quoteRefused: true }, "Change the amount or the coin", "amount"],
    [{ hasQuote: false, quoteRefused: true, quoting: true }, "Bridge…", null],
    [{ needsApproval: true }, "Approve USDC", "step"],
    [{ rateChanged: true }, "Bridge at new rate", "step"],
    [{}, "Bridge", "step"],
  ];
  for (const [change, words, does, more] of cases) assert.deepEqual(read(button(change, more)), [words, does], JSON.stringify(change));
  assert.equal(button({ blastAddress: null }).waiting, "Loading your account");
  assert.equal(button({ balanceReady: false }).waiting, "Loading your balance");
  assert.equal(button({ hasQuote: false }).waiting, "Getting a price");
});

const READY_OUT: BridgeOutState = {
  signedIn: true, connected: true, signs: true, wrongChain: false, chain: "Solana", unsettled: false, accountReady: true, symbol: "SUI", atoms: 1n, invalid: false,
  balance: { status: "ready", atoms: 1n }, short: false, quoteIssue: null, ready: true, reviewing: false, repriced: false, working: null,
};

test("out of Sui, the wallet comes first, then the amount, then its price", () => {
  const { press, read } = reader();
  const paths = {
    signIn: press("sign in"), connect: press("connect"), switchChain: press("switch"), checkLastSend: press("check"), requote: press("requote"), send: press("send"),
    focusAmount: press("amount"),
  };
  const button = (change: Partial<BridgeOutState>) => bridgeOutButton({ ...READY_OUT, ...change }, paths);
  const blank = { atoms: null, ready: false };
  const cases: [Partial<BridgeOutState>, string, string | null][] = [
    [{ unsettled: true, quoteIssue: { retry: true } }, "Check your last send", "check"],
    [{ signedIn: false, ready: false, quoteIssue: { retry: true } }, "Try again", "requote"],
    [{ signedIn: false, connected: false, ...blank }, "Sign in", "sign in"],
    [{ connected: false, ...blank }, "Connect Solana wallet", "connect"],
    [{ wrongChain: true, ...blank }, "Switch to Solana", "switch"],
    [{ signs: false, ready: false }, "Use a wallet that signs messages", "connect"],
    [blank, "Enter an amount", "amount"],
    [{ ...blank, invalid: true }, "Check the amount", "amount"],
    [{ short: true, quoteIssue: { retry: false }, ready: false }, "Not enough SUI", "amount"],
    [{ quoteIssue: { retry: false }, ready: false }, "Change the amount or the coin", "amount"],
    [{ accountReady: false, balance: { status: "loading" }, ready: false }, "Bridge…", null],
    [{ balance: { status: "unavailable", retry: press("balance") } }, "Balance couldn’t load. Try again", "balance"],
    [{ balance: { status: "unavailable", retrying: true, retry: press("balance") } }, "Bridge…", null],
    [{ balance: { status: "loading" } }, "Bridge…", null],
    [{ ready: false }, "Bridge…", null],
    [{ reviewing: true }, "Bridge…", null],
    [{ working: "Preparing bridge…" }, "Preparing bridge…", null],
    [{ repriced: true }, "Bridge at new rate", "send"],
    [{}, "Bridge", "send"],
  ];
  for (const [change, words, does] of cases) assert.deepEqual(read(button(change)), [words, does], JSON.stringify(change));
  assert.deepEqual(read(bridgeOutButton({ ...READY_OUT, balance: { status: "unavailable", retry: null } }, paths)), ["Balance couldn’t load", null]);
});

test("the amount says it is too much only while the button speaks of something else", () => {
  const paths = { press() {}, focusAmount() {}, retryBalance: null };
  const button = (change: Partial<ActionInput>) =>
    bridgeInButton(bridgeAction({ ...READY_IN, insufficient: true, ...change }), { chain: CHAINS.base, token: USDC, atoms: 1n, invalid: false, balanceFailed: false, working: null }, paths);
  assert.equal(shortNote(true, button({}), "USDC"), null);
  assert.equal(shortNote(true, button({ wrongChain: true }), "USDC"), "Not enough USDC.");
  assert.equal(shortNote(false, button({ wrongChain: true }), "USDC"), null);
});
