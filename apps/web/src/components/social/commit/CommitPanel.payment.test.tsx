import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, isOff, pasteText, pressDuring, setInputValue, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { ODD_AMOUNTS } from "../../../../test/fixtures/social/odd-amounts.ts";
import { ALON_NOW, ALON_READ, TSUI } from "../../../../test/fixtures/social/commit/alon.ts";
import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { ACCESS_TOKEN, WALLET_ADDRESS, installWalletReads } from "../../../../test/fixtures/social/commit/wallet-reads.ts";
import { commitSaleOf } from "./commit-view";
import type { CommitPanelProps } from "./CommitPanel";
import { publicPreferredCoins } from "../coins/coin-model";

const dom = installTestDom();
Object.assign(dom.document, { oninput: null });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { CommitPanel } = await import("./CommitPanel");
const sale = commitSaleOf(ALON_READ, { suiUsd: null })!;
const usdc = FIXTURE_COINS[0]!;
const wallet = installWalletReads([TSUI, usdc]);
/** The percents under the amount: 25%, 50%, 75%, Max. */
const PRESETS = '[aria-label="Amount presets"] button';
/** The form's main button. */
const goOf = (container: Element) => container.querySelector<HTMLButtonElement>('[id^="go-"]')!;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
const props: CommitPanelProps = {
  detail: ALON_READ, sale, viewer: { usdc: 0, sui: 0, suiUsd: null, committed: 0, allowlist: null, quoteCoin: "TSUI", quoteBalance: 50 },
  walletCoins: [TSUI], walletAddress: WALLET_ADDRESS, blockers: [], nowMs: ALON_NOW,
  onBlast: async () => assert.fail("preview interactions must not submit"), onDeposit: () => assert.fail("preview must not deposit"), place: "page",
};

test("presale payments can select each zero-balance preferred coin without enabling purchase", async (t) => {
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  wallet.state.coins = publicPreferredCoins();
  t.after(async () => { wallet.state.coins = [TSUI, usdc]; await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} walletCoins={publicPreferredCoins()} /></SocialViewerProvider>)));
  for (const coin of publicPreferredCoins()) {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"][aria-label^="Pay with"]')!.click());
    const row = [...dom.document.querySelectorAll<HTMLElement>('[role="option"]')].find(row => row.querySelector("b")?.textContent === coin.symbol);
    assert.ok(row, `${coin.symbol} remains available at zero`);
    assert.notEqual(row.getAttribute("aria-disabled"), "true");
    await act(async () => row.click());
    await settle();
    assert.ok(container.querySelector(`[aria-label="Pay with ${coin.symbol}"]`));
    assert.match(container.querySelector(".balance")?.textContent ?? "", /Balance 0/);
    const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
    await act(async () => { setInputValue(amount, "10"); amount.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
    await waitFor(() => goOf(container).textContent === `Not enough ${coin.symbol}`, "the reason on the button");
    assert.ok(isOff(goOf(container)));
  }
});

test("wallet setup guidance requires a settled signed-in session without hiding sale blockers", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const render = async (signedIn: boolean, sessionPending = false, blockers: CommitPanelProps["blockers"] = ["wallet_missing"]) => { await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn={signedIn} sessionPending={sessionPending} callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} draft={{ coinType: TSUI.coinType, amount: "10", why: "" }} blockers={blockers} /></SocialViewerProvider>))); await settle(); };
  const primary = () => goOf(container);
  const amount = () => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await render(false);
  assert.equal(amount().value, "10");
  const said = () => primary().textContent;
  assert.equal(said(), "Sign in");
  assert.equal(isOff(primary()), false);
  assert.equal(amount().getAttribute("aria-describedby"), null);
  for (const signedIn of [false, true]) {
    await render(signedIn, true);
    assert.doesNotMatch(container.textContent!, /Setting up your wallet/);
    assert.ok(isOff(primary()));
  }
  await render(true);
  assert.match(container.textContent!, /Setting up your wallet/);
  assert.ok(isOff(primary()));
  await render(true, false, ["wallet_missing", "allowlist_unavailable"]);
  assert.equal(said(), "Setting up your wallet…", "the wallet comes first: its allowlist place is read with it");
  await render(true, false, ["presale_not_deployed", "wallet_missing"]);
  assert.equal(said(), "Not open yet");
  await render(true, false, []);
  assert.equal(isOff(primary()), false);
});

test("the terms are rows on screen before anything is typed, and the button holds the sale's limits", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  let submitted: Parameters<CommitPanelProps["onBlast"]>[0] | undefined;
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} onBlast={async (input) => { submitted = input; return { ok: true }; }} /></SocialViewerProvider>)));
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const action = goOf(container);
  assert.equal(amount.value, "");
  assert.equal(action.textContent, "Enter an amount");
  assert.ok(isOff(action));
  assert.match(container.textContent!, /You pay.*You get.*Thesis.*Filled now.*Locked.*Tokens unlock.*If target missedFull refund.*Network fee.*Details/s);
  await act(async () => { setInputValue(amount, "1"); amount.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  assert.match(action.textContent!, /^Minimum is /, "the existing minimum still applies");
  assert.ok(isOff(action));
  await act(async () => { setInputValue(amount, "25"); amount.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  await waitFor(() => !isOff(action), "a ready button");
  assert.match(container.textContent!, /≈/);
  await act(async () => action.click());
  assert.equal(submitted?.quoteAtoms, "25000000000");
  assert.equal(submitted?.payWith, "TSUI");
});

test("an odd amount stays on screen, marked, and a press commits nothing", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const sent: (string | undefined)[] = [];
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} onBlast={async (input) => { sent.push(input.quoteAtoms); return { ok: true }; }} /></SocialViewerProvider>)));
  const field = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const type = (value: string) => act(async () => { setInputValue(field, value); field.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  for (const [text, words] of [...ODD_AMOUNTS.filter(([, reason]) => reason !== "Use fewer decimals"), ["20.0000000001", "Use fewer decimals"]] as const) {
    await type(text);
    assert.deepEqual([field.value, field.getAttribute("aria-invalid"), goOf(container).textContent], [text, "true", words]);
    await act(async () => goOf(container).click());
  }
  assert.deepEqual(sent, []);
  // Astra, 2026-12-31: "1 SUI" pasted over an amount left that amount to be sent.
  for (const text of ["1 234,56", "1,234", "1,2 4", "1 SUI"]) {
    await type("20.5");
    await act(async () => { field.select(); pasteText(field, text); });
    assert.equal(field.value, "", text);
    await act(async () => goOf(container).click());
  }
  assert.deepEqual(sent, []);
  await type("20.5");
  await waitFor(() => !isOff(goOf(container)), "a ready button");
  await act(async () => goOf(container).click());
  assert.deepEqual(sent, ["20500000000"]);
});

test("a press sends the amount it began on, or nothing", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const sent: (string | undefined)[] = [];
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} onBlast={async (input) => { sent.push(input.quoteAtoms); return { ok: true }; }} /></SocialViewerProvider>)));
  const field = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const type = (value: string) => act(async () => { setInputValue(field, value); field.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  const ready = () => waitFor(() => !isOff(goOf(container)), "a ready button");
  await pressDuring(goOf(container), async () => { await type("10"); await ready(); });
  assert.deepEqual(sent, [], "the press began on a button that was off");
  await pressDuring(goOf(container), async () => { await type("20"); await ready(); });
  assert.deepEqual(sent, [], "the press began on another amount");
  await act(async () => goOf(container).click());
  assert.deepEqual(sent, ["20000000000"]);
});

test("a press never outlives a change of person or wallet, though the name is the same or the first person is back", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const sent: string[] = [];
  t.after(() => { wallet.state.address = WALLET_ADDRESS; });
  const render = async (person: string, walletAddress = WALLET_ADDRESS) => {
    wallet.state.address = walletAddress;
    await act(async () => root.render(withQueryClient(client,
      <SocialViewerProvider signedIn callsign="kai" sessionIdentity={person} getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} walletAddress={walletAddress} draft={{ coinType: TSUI.coinType, amount: "10", why: "" }} onBlast={async () => { sent.push(person); return { ok: true }; }} /></SocialViewerProvider>)));
    await waitFor(() => !isOff(goOf(container)), "a ready button");
  };
  await render("first");
  await pressDuring(goOf(container), () => render("second"));
  assert.deepEqual(sent, [], "it began for someone else");
  await pressDuring(goOf(container), async () => { await render("first"); await render("second"); });
  assert.deepEqual(sent, [], "it began before the account went away and came back");
  await pressDuring(goOf(container), () => render("second", `0x${"cd".repeat(32)}`));
  assert.deepEqual(sent, [], "it began for another wallet");
  await act(async () => goOf(container).click());
  assert.deepEqual(sent, ["second"]);
});

test("a coin that cannot pay leads to the coin list", async (t) => {
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} initialPayCoin={`0x${"c".repeat(64)}::old::OLD`} /></SocialViewerProvider>)));
  await waitFor(() => goOf(container).textContent === "Pay with another coin", "the coin cannot be swapped");
  const list = () => [...dom.document.querySelectorAll("dialog, [role=dialog]")].find((each) => each.textContent?.includes("Select payment coin"));
  assert.ok(list() === undefined);
  await act(async () => goOf(container).click());
  await waitFor(list, "the coin list");
});

test("every payment selector opens the shared modal and remains honest about unavailable holdings", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const render = (patch: Partial<CommitPanelProps> = {}) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} {...patch} /></SocialViewerProvider>)));
  await render();
  assert.equal(container.querySelector("select"), null);
  const badge = container.querySelector('[aria-label="Pay with TSUI"]');
  assert.match(badge?.textContent ?? "", /TSUI/);
  assert.equal(badge?.getAttribute("aria-haspopup"), "dialog");
  assert.equal(badge?.closest(".k-amt-row")?.querySelector("input")?.id, container.querySelector("label")?.htmlFor);
  assert.doesNotMatch(container.textContent!, /Paid in|swap route|This presale accepts|Pay directly/);
  assert.equal(container.querySelector("textarea")?.closest("[inert], [hidden]") !== null, true, "the optional thesis starts closed");
  await render({ walletCoins: [TSUI, usdc] });
  const selector = container.querySelector<HTMLButtonElement>('button[aria-label="Pay with TSUI"]')!;
  assert.ok(selector && !selector.disabled);
  assert.equal(selector.getAttribute("aria-haspopup"), "dialog");
  assert.equal(container.querySelector("select"), null);
  assert.ok(selector.closest(".k-amt-row")?.querySelector("input"));
  assert.doesNotMatch(container.textContent!, /This presale accepts|check a swap route/);
  const amount = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await act(async () => { setInputValue(amount, "60"); amount.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  await waitFor(() => goOf(container).textContent === "Add TSUI", "a known shortfall leads to a deposit");
  await act(async () => { setInputValue(amount, ""); amount.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  for (const unavailable of [{ ...usdc, metadataAvailable: false }, { ...usdc, atoms: 0n }]) {
    await render({ walletCoins: [TSUI, unavailable] });
    assert.equal(container.querySelector("select"), null);
    assert.doesNotMatch(container.textContent!, /swap route/);
  }
  await render({ walletCoins: [TSUI, { ...usdc, metadataAvailable: false }] });
  assert.ok(container.querySelector('button[aria-label="Pay with TSUI"][aria-haspopup="dialog"]'));
  await render({ walletCoinsState: "loading" });
  assert.doesNotMatch(container.querySelector(".balance")?.textContent ?? "", /\d/, "no figure before the wallet is read");
  await render({ walletCoinsState: "unavailable" });
  assert.match(container.textContent!, /Balance didn’t load/);
  assert.doesNotMatch(container.textContent!, /swap route/);
  await render({ active: false });
  assert.ok(goOf(container).closest("[inert]"), "a dismissing modal cannot submit");
});

test("the presets are 25%, 50%, 75% and Max of the balance, and Max stops at what the wallet may still commit", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} sale={{ ...sale, walletCap: 30 }} viewer={{ ...props.viewer, committed: 10 }} /></SocialViewerProvider>)));
  await settle();
  const input = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const preset = (label: string) => [...container.querySelectorAll<HTMLButtonElement>(PRESETS)].find(button => button.textContent === label)!;
  await act(async () => preset("50%").click());
  assert.equal(input.value, "25", "half of the 50 TSUI balance");
  assert.equal(preset("50%").getAttribute("aria-pressed"), "true");
  await act(async () => preset("Max").click());
  assert.equal(input.value, "20", "a 30 TSUI wallet cap with 10 already in leaves 20");
  assert.equal(preset("Max").getAttribute("aria-pressed"), "true");
  assert.equal(preset("50%").getAttribute("aria-pressed"), "false");
});

test("presets, Max, decimal precision, estimates and empty/minimum safeguards survive the combined amount control", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} /></SocialViewerProvider>)));
  await settle();
  const input = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const primary = () => goOf(container);
  const type = (value: string) => act(async () => { setInputValue(input, value); input.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  assert.equal(input.value, ""); assert.ok(isOff(primary()));
  const presets = [...container.querySelectorAll<HTMLButtonElement>(PRESETS)];
  assert.deepEqual(presets.map(preset => preset.textContent), ["25%", "50%", "75%", "Max", "Edit"], "the trade tickets' presets, of the balance");
  await type("10");
  assert.equal(input.value, "10"); assert.equal(isOff(primary()), false);
  assert.match(container.textContent!, /≈ 90,000/);
  await act(async () => presets[3]!.click());
  assert.equal(input.value, "50");
  await type("10.0000000019");
  assert.equal(input.value, "10.0000000019", "every digit typed stays");
  assert.equal(primary().textContent, "Use fewer decimals");
  await type("1");
  assert.equal(input.getAttribute("aria-invalid"), "true"); assert.ok(isOff(primary()));
  await type("60");
  assert.equal(input.getAttribute("aria-invalid"), "true"); assert.equal(primary().textContent, "Add TSUI");
  assert.equal(container.querySelector(".balance")?.getAttribute("data-tone"), "down");
  assert.doesNotMatch(container.textContent!, /Choose another coin/);
  await type("invalid");
  assert.equal(input.value, "invalid"); assert.ok(isOff(primary()));
  await type("0"); assert.ok(isOff(primary()));
});

test("a second dollar coin's checkout can add funds after a verified shortfall with no holdings list", async (t) => {
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  const buck = publicPreferredCoins().find((coin) => coin.symbol === "BUCK")!;
  wallet.state.coins = [{ ...buck, atoms: 95_240_600n }];
  let deposits = 0;
  t.after(async () => { wallet.state.coins = [TSUI, usdc]; await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}>
      <CommitPanel {...props}
        sale={{ ...sale, quoteType: buck.coinType, quoteCoin: buck.symbol, quoteDecimals: buck.decimals, quoteUsd: 1 }}
        walletCoins={[]}
        walletFee="sponsored"
        draft={{ coinType: buck.coinType, amount: "100", why: "" }}
        onDeposit={() => deposits++}
      />
    </SocialViewerProvider>)));
  const add = await waitFor(() => [...container.querySelectorAll("button")].find((button) => button.textContent === "Add BUCK"), "the exact BUCK shortfall enables Add funds");
  await act(async () => add.click());
  assert.equal(deposits, 1);
});

test("Max pays the exact spendable SUI for the current fee mode and requires sign-in", async (t) => {
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  const sui = { ...FIXTURE_COINS.find((coin) => coin.key === "sui")!, atoms: 25_123_456_789n };
  wallet.state.coins = [sui];
  t.after(async () => {
    wallet.state.coins = [TSUI, usdc];
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const render = (signedIn: boolean, walletFee: CommitPanelProps["walletFee"]) => act(async () => {
    root.render(withQueryClient(client,
      <SocialViewerProvider signedIn={signedIn} callsign="kai" getAccessToken={ACCESS_TOKEN}>
        <CommitPanel {...props} sale={{ ...sale, quoteCoin: "SUI", quoteType: sui.coinType, quoteDecimals: 9 }} walletCoins={[sui]} walletFee={walletFee} />
      </SocialViewerProvider>));
  });
  const max = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Max")!;
  const amount = () => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value;

  await render(false, "wallet");
  assert.equal(max().disabled, true);

  await render(true, "wallet");
  await act(async () => { await settleQueries(client); });
  await act(async () => max().click());
  assert.equal(amount(), "25.103456789");
  assert.equal(max().getAttribute("aria-pressed"), "true");

  await render(true, "sponsored");
  assert.equal(max().getAttribute("aria-pressed"), "false");
  await act(async () => max().click());
  assert.equal(amount(), "25.123456789");
  assert.equal(max().getAttribute("aria-pressed"), "true");
  const field = container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await act(async () => { setInputValue(field, "25.123456790"); field.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  assert.equal(field.getAttribute("aria-invalid"), "true", "one atom above the exact balance is insufficient");
  assert.equal(goOf(container).textContent, "Add SUI");
});

test("an invalid restored thesis is said on its line and on the button, which leads to it", async (t) => {
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  await act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} draft={{coinType: TSUI.coinType, amount: "10", why: "https://example.com"}} /></SocialViewerProvider>)));
  const message = container.querySelector<HTMLTextAreaElement>("textarea")!;
  const thesis = [...container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((each) => each.textContent?.includes("Thesis"))!;
  assert.match(thesis.textContent!, /Check thesis/, "the closed line says what is wrong with it");
  assert.equal(thesis.getAttribute("aria-expanded"), "false");
  await waitFor(() => goOf(container).textContent === "Fix your thesis", "the reason on the button");
  assert.ok(isOff(goOf(container)));
  await act(async () => goOf(container).click());
  assert.equal(thesis.getAttribute("aria-expanded"), "true");
  assert.equal(dom.document.activeElement?.id, message.id);
});

test("a hundred payment coins use a searchable picker and preserve the chosen coin", async (t) => {
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const coins = Array.from({ length: 100 }, (_, index) => ({ ...usdc, key: `payment-${index}`, coinType: `0x${String(index + 100).padStart(64, "0")}::coin::C${index}`, name: `Payment coin ${index}`, symbol: `PAY${index}`, atoms: 100000000n, amount: 100, value: index }));
  wallet.state.coins = [TSUI, ...coins];
  t.after(() => { wallet.state.coins = [TSUI, usdc]; });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} walletCoins={[TSUI, ...coins]} /></SocialViewerProvider>)));
  assert.equal(container.querySelector("select"), null);
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Pay with TSUI"]')!.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  const search = dom.document.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
  assert.ok(search);
  const pickerText = dom.document.querySelector('[role="dialog"]')?.textContent ?? "";
  assert.match(pickerText, /SUI.*USDC.*BUCK/);
  assert.equal(dom.document.querySelectorAll('[role="option"]').length <= 23, true);
  await act(async () => { setInputValue(search, "PAY99"); search.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
  const option = [...dom.document.querySelectorAll<HTMLElement>('[role="option"]')].find(row => row.textContent?.includes("PAY99"))!;
  assert.ok(option, "search finds a coin outside the first twenty");
  await act(async () => option.click());
  assert.match(container.querySelector('[aria-label="Pay with PAY99"]')?.textContent ?? "", /PAY99/);
});


test("balance stays compact without a disclosure and preserves the payment currency", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const atoms = 123456789123456789n;
  const heldNow = async (held: typeof TSUI[]) => { wallet.state.coins = held; await client.invalidateQueries({ queryKey: queryKeys.me.wallet() }); await settle(); };
  t.after(() => { wallet.state.coins = [TSUI, usdc]; });
  wallet.state.coins = [{ ...TSUI, atoms }];
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} walletCoins={[{ ...TSUI, atoms }]} /></SocialViewerProvider>)));
  await settle();
  const disclosure = container.querySelector(".balance")!;
  assert.match(disclosure.textContent!, /Balance 123\.45M\sTSUI/);
  assert.equal(disclosure.tagName, "SPAN");
  assert.doesNotMatch(disclosure.textContent!, /Exact balance/);
  assert.doesNotMatch(disclosure.textContent!, /\$/);
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} walletCoins={[{ ...TSUI, atoms: 1n }]} /></SocialViewerProvider>)));
  await heldNow([{ ...TSUI, atoms: 1n }]);
  assert.match(container.querySelector(".balance")!.textContent!, /Balance 0\.000000001\sTSUI/);
  assert.doesNotMatch(container.querySelector(".balance")!.textContent!, /Exact balance/);
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} walletCoins={[TSUI]} /></SocialViewerProvider>)));
  await heldNow([TSUI]);
  assert.equal(container.textContent!.match(/Full refund/g)?.length, 1, "the refund is said once");
});

test("#1012: a fresh commit box starts empty, holds exactly what is typed, and never refills itself", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container); const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const render = (quoteUsd: number | null) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn callsign="kai" getAccessToken={ACCESS_TOKEN}><CommitPanel {...props} place="sheet" viewer={{ ...props.viewer, quoteBalance: 5_000, quoteUsd }} /></SocialViewerProvider>)));
  const amount = () => container.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const type = (value: string) => act(async () => { setInputValue(amount(), value); amount().dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  await render(null);
  assert.equal(amount().value, "", "no amount the person did not type");
  await render(0.7);
  assert.equal(amount().value, "", "a price arriving late fills nothing in");
  await type("3000");
  assert.equal(amount().value, "3000");
  await type("");
  await render(0.71);
  assert.equal(amount().value, "", "a cleared box stays empty");
});
