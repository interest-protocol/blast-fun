import assert from "node:assert/strict";
import test from "node:test";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TokenPickerBody } = await import("./TokenPicker");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { emptyCoinView, publicPreferredCoins } = await import("./coin-model");
import type { WalletCoinView } from "./coin-model";
const UNLISTED: WalletCoinView = {
  ...publicPreferredCoins()[0]!,
  key: "unlisted",
  coinType: `0x${"a".repeat(64)}::coin::TOKEN`,
  name: "Unlisted coin",
  symbol: "TOKEN",
  decimals: 0,
  metadataAvailable: false,
  atoms: 9007199254740993n,
  amount: 9007199254740992,
  value: null,
  price: null,
  iconUrl: null,
  presale: {
    presaleId: "sale",
    venue: "",
    trading: false,
    inPresale: true,
    multiple: null,
  },
};

async function mount(
  t: import("node:test").TestContext,
  props: Parameters<typeof TokenPickerBody>[0],
) {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(<TokenPickerBody {...props} />));
  return container;
}
async function search(container: HTMLElement, value: string) {
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>(
      'input[role="combobox"]',
    )!;
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 220)));
}

test("vesting accepts unlisted, unpriced, metadata-free and presale coins with exact accessible balances", async (t) => {
  const picks: WalletCoinView[] = [];
  const twin = {
    ...UNLISTED,
    key: "twin",
    coinType: `0x${"b".repeat(64)}::coin::TOKEN`,
  };
  const container = await mount(t, {
    current: null,
    wallet: [UNLISTED, twin],
    balancesKnown: true,
    pins: [],
    hidden: false,
    listCoins: async () => [],
    onPick: (coin) => picks.push(coin),
    purpose: "vesting",
  });
  const rows = [
    ...container.querySelectorAll<HTMLElement>('[role="option"]'),
  ].filter((row) => row.textContent?.includes("TOKEN"));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row.getAttribute("aria-disabled") !== "true"));
  assert.ok(
    container.querySelector(
      '[aria-label="Exact balance: 9007199254740993 atoms TOKEN"]',
    ),
  );
  // The twins differ by address: in full on the copy's hover, short in its name and in the copied message.
  const copies = rows.map((row) => row.querySelector<HTMLButtonElement>('button[aria-label^="Copy TOKEN address"]')!);
  assert.deepEqual(copies.map((copy) => copy.title), [UNLISTED.coinType, twin.coinType]);
  assert.deepEqual(copies.map((copy) => copy.getAttribute("aria-label")), ["Copy TOKEN address 0xaaaa…aaaa::coin::TOKEN", "Copy TOKEN address 0xbbbb…bbbb::coin::TOKEN"]);
  assert.ok(copies.every((copy) => copy.tabIndex === -1), "the search input keeps the listbox's keyboard focus");
  const copied: string[] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  t.after(() => {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  await act(async () => {
    copies[0]!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    copies[0]!.click();
  });
  assert.deepEqual(copied, [UNLISTED.coinType]);
  assert.equal(picks.length, 0, "copying the address does not pick the coin");
  assert.equal(
    container
      .querySelector('input[role="combobox"]')
      ?.getAttribute("maxlength"),
    "512",
  );
  await act(async () => rows[0]!.click());
  assert.equal(picks[0]?.coinType, UNLISTED.coinType);
});
test("a verified coin wears the check, and a coin that only wears its ticker says it is unverified", async (t) => {
  const listed = (symbol: string) => emptyCoinView(coreCoin(listedType(symbol))!);
  const sent = (tail: string, symbol: string, name: string) => ({ ...UNLISTED, key: tail, coinType: `0x${tail.repeat(64)}::coin::COIN`, symbol, name, metadataAvailable: true, presale: null });
  const container = await mount(t, {
    current: null,
    wallet: [
      { ...listed("OLDIE"), atoms: 6n, value: 60 },
      { ...listed("BELL"), atoms: 5n, value: 50 },
      { ...listed("USDC"), atoms: 4n, value: 40 },
      { ...sent("a", "LEAF", "Checked by Blast"), value: 30, verifiedTeam: true },
      { ...sent("b", "$usdc", "USD Coin"), value: 20 },
      { ...sent("c", "FROG", "Frog"), value: 10 },
      { ...sent("d", "USD\u0421", "USD Coin"), value: 9 },
      { ...sent("e", "SUl", "Sui"), value: 8 },
    ],
    pins: [],
    hidden: false,
    listCoins: async () => [],
    onPick: () => {},
  });
  const mine = [...container.querySelectorAll('[role="option"]')].slice(0, 8);
  assert.deepEqual(mine.map((row) => row.querySelector(".unverified")?.getAttribute("title")).slice(4), [
    "This is not the USDC listed on Blast", undefined, "This ticker has a character that is not A to Z or a number", "This is not the SUI listed on Blast",
  ]);
  assert.deepEqual(mine.map((row) => [
    row.querySelector(".text > b")!.textContent,
    row.querySelector("svg[role='img']")?.getAttribute("aria-label"),
    row.querySelector(".text > span")!.textContent,
  ]), [
    ["OLDIE", "Verified", "Oldie"],
    ["BELL", "Verified community", "Bell"],
    ["USDC", undefined, "USD Coin"],
    ["LEAF", "Verified", "Checked by Blast"],
    ["$usdc", undefined, "Unverified · USD Coin"],
    ["FROG", undefined, "Frog"],
    ["USD\u0421", undefined, "Unverified · USD Coin"],
    ["SUl", undefined, "Unverified · Sui"],
  ]);
});
test("a held coin keeps the check the coin list gave it until a later answer takes it back", async (t) => {
  const held: WalletCoinView = { ...UNLISTED, coinType: `0x${"d".repeat(64)}::coin::MOSS`, symbol: "MOSS", name: "Moss", metadataAvailable: true, presale: null };
  const next = Promise.withResolvers<readonly WalletCoinView[]>();
  const container = await mount(t, {
    current: null,
    wallet: [held],
    pins: [],
    hidden: false,
    listCoins: async (query) => query === null ? [{ ...held, atoms: 0n, verifiedTeam: true }] : query === "mos" ? [{ ...held, atoms: 0n }] : next.promise,
    onPick: () => {},
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  const check = () => [...container.querySelectorAll('[role="option"]')].find((row) => row.textContent?.includes("Moss"))?.querySelector("svg[role='img']")?.getAttribute("aria-label");
  assert.equal(check(), "Verified");
  await search(container, "moss");
  assert.equal(check(), "Verified", "the search is still out");
  await act(async () => next.resolve([]));
  assert.equal(check(), "Verified", "an answer that does not name the coin takes nothing back");
  await search(container, "mos");
  assert.equal(check(), undefined, "a later answer that names it without the check takes the check back");
});
test("swap keeps its eligibility restrictions for the same coin", async (t) => {
  const container = await mount(t, {
    current: publicPreferredCoins()[0]!,
    wallet: [UNLISTED],
    pins: [],
    hidden: false,
    listCoins: async () => [],
    onPick: () => assert.fail("Unavailable coin selected"),
  });
  const row = [...container.querySelectorAll('[role="option"]')].find((row) =>
    row.textContent?.includes("TOKEN"),
  );
  assert.ok(row);
  assert.equal(row.getAttribute("aria-disabled"), "true");
});
test("a late remote response cannot replace the newest coin search", async (t) => {
  const older = Promise.withResolvers<readonly WalletCoinView[]>();
  const newer = Promise.withResolvers<readonly WalletCoinView[]>();
  const container = await mount(t, {
    current: null,
    wallet: [],
    pins: [],
    hidden: false,
    purpose: "vesting",
    onPick: () => {},
    listCoins: async (query) =>
      query === "old" ? older.promise : query === "new" ? newer.promise : [],
  });
  await search(container, "old");
  await search(container, "new");
  const newest = { ...UNLISTED, key: "new", symbol: "NEW", name: "New answer" };
  await act(async () => newer.resolve([newest]));
  assert.match(container.textContent ?? "", /New answer/);
  await act(async () =>
    older.resolve([{ ...UNLISTED, symbol: "OLD", name: "Old answer" }]),
  );
  assert.match(container.textContent ?? "", /New answer/);
  assert.doesNotMatch(container.textContent ?? "", /Old answer/);
});

test("the coin picker selects the highlighted row with the keyboard", async (t) => {
  const picks: WalletCoinView[] = [];
  const container = await mount(t, {
    current: null,
    wallet: [UNLISTED],
    pins: [],
    hidden: false,
    purpose: "vesting",
    onPick: (coin) => picks.push(coin),
    listCoins: async () => [],
  });
  const input = container.querySelector<HTMLInputElement>(
    'input[role="combobox"]',
  )!;
  await act(async () => {
    input.focus();
    input.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
  });
  await act(async () =>
    input.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    ),
  );
  assert.equal(picks.length, 1);
  assert.equal(picks[0]?.coinType, UNLISTED.coinType);
});

test("Ctrl or Command C in the search copies the highlighted coin's full type, and a toast says so", async (t) => {
  const picks: WalletCoinView[] = [];
  const toasts: [string, unknown][] = [];
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const copied: string[] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  await act(async () => root.render(
    <ToastRoute show={(title, options) => { toasts.push([title, options?.sub ?? options?.tone]); }}>
      <TokenPickerBody current={null} wallet={[UNLISTED]} pins={[]} hidden={false} purpose="vesting" onPick={(coin) => picks.push(coin)} listCoins={async () => []} />
    </ToastRoute>,
  ));
  const input = container.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  assert.equal(input.getAttribute("aria-keyshortcuts"), "Control+C Meta+C");
  assert.match(document.getElementById(input.getAttribute("aria-describedby")!.split(" ")[0]!)?.textContent ?? "", /copies the highlighted coin’s full address/);
  await act(async () => {
    input.focus();
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  const press = async (init: KeyboardEventInit) => {
    const event = new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    await act(async () => { input.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  assert.equal(await press({ key: "c", ctrlKey: true }), true);
  assert.equal(await press({ key: "c", metaKey: true }), true);
  assert.equal(await press({ key: "с", code: "KeyC", ctrlKey: true }), true, "a non-Latin layout still copies");
  assert.deepEqual(copied, [UNLISTED.coinType, UNLISTED.coinType, UNLISTED.coinType]);
  assert.deepEqual(toasts, Array(3).fill(["Copied TOKEN address", "0xaaaa…aaaa::coin::TOKEN"]), "every copy is shown, a repeat too");
  assert.equal(await press({ key: "j", code: "KeyC", ctrlKey: true }), false, "Dvorak's Ctrl+J is not a copy");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  assert.equal(await press({ key: "c", ctrlKey: true }), true);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
  assert.equal(await press({ key: "c", ctrlKey: true }), true);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.deepEqual(toasts.slice(3), [["Couldn’t copy the address.", "error"], ["Couldn’t copy the address.", "error"]], "a missing or refused clipboard is an error, never a tick");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "TOK");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  input.setSelectionRange(0, 3);
  assert.equal(await press({ key: "c", ctrlKey: true }), false, "selected text copies natively");
  assert.equal(copied.length, 3);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Copy TOKEN"]')!.click());
  assert.deepEqual(toasts.slice(5), [["Copied TOKEN address", "0xaaaa…aaaa::coin::TOKEN"]], "a phone has no hover: the row's copy says which coin it was");
  assert.equal(picks.length, 0, "copying does not pick the coin");
});

test("vesting resolves case-sensitive full types without Swap search normalization", async (t) => {
  const queries: (string | null)[] = [];
  const container = await mount(t, {
    current: null,
    wallet: [],
    pins: [],
    hidden: false,
    purpose: "vesting",
    onPick: () => {},
    listCoins: async (query) => {
      queries.push(query);
      return [];
    },
  });
  await search(container, "  0x2::sui::SUI  ");
  assert.equal(queries.at(-1), "0x2::sui::SUI");
  await search(container, "0x2::sui::sui");
  assert.equal(queries.at(-1), "0x2::sui::sui");
});


test("vesting catalog balances stay unavailable until a successful wallet read", async (t) => {
  const container = await mount(t, {
    current: null, wallet: [], pins: [], hidden: false,
    listCoins: async () => publicPreferredCoins(), onPick: () => {}, purpose: "vesting",
  });
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
  assert.match(container.textContent!, /Balance unavailable/);
  assert.equal(container.querySelector('[aria-label^="Exact balance:"]'), null);
});


test("hidden vesting balances never expose numeric text, titles or exact-balance labels", async t => {
  const picks: WalletCoinView[] = [];
  const container = await mount(t, {
    current: null, wallet: [UNLISTED], balancesKnown: true, pins: [], hidden: true,
    listCoins: async () => [], onPick: coin => picks.push(coin), purpose: "vesting",
  });
  assert.equal(container.querySelector('[aria-label^="Exact balance:"]'), null);
  assert.doesNotMatch(container.innerHTML, /900719925474099|9[,.]007/);
  assert.match(container.textContent!, /Balance hidden/);
  const row = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find(row => row.textContent?.includes("TOKEN"))!;
  await act(async () => row.click());
  assert.equal(picks[0]?.atoms, UNLISTED.atoms, "privacy changes presentation, not the selected coin balance");
});

test("the holders picker offers only the coins its list answers, with how many hold each, and says plainly when it has none", async (t) => {
  const held = { ...publicPreferredCoins()[0]!, key: "pip", coinType: `0x${"c".repeat(64)}::pip::PIP`, symbol: "PIP", name: "Pip", holders: 1_204 };
  const container = await mount(t, { current: null, wallet: [], pins: [], hidden: false, purpose: "holders", onPick: () => {}, listCoins: async (query) => (query === null ? [held] : []) });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const options = [...container.querySelectorAll('[role="option"]')].map((option) => option.textContent);
  assert.equal(options.length, 1);
  assert.match(options[0]!, /PIP.*1,204holders/);
  assert.equal(container.querySelector('[aria-label="Quick choices"]'), null, "no SUI or USDC to choose");
  await search(container, `0x${"d".repeat(64)}::x::X`);
  assert.match(container.textContent!, /We don’t have this coin’s holders\./);
});
