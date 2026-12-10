import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SocialAccountContext } = await import("../use-social-account.ts");
const { useOwnWallets } = await import("./use-own-wallets.ts");

const ADDRESS = `0x${"a".repeat(64)}`;

/** Only the account's wallets matter here; the rest of its read is not what this hook looks at. */
async function read(account: unknown) {
  let wallets!: ReadonlySet<string>;
  function Probe() {
    wallets = useOwnWallets();
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(
    createElement(SocialAccountContext.Provider, { value: { account, status: "ready", refresh: () => {} } as never }, createElement(Probe)),
  ));
  await act(async () => root.unmount());
  container.remove();
  return wallets;
}

test("the viewer's wallets come through as the account reports them", async () => {
  assert.deepEqual([...await read({ wallets: [{ address: ADDRESS }] })], [ADDRESS]);
});

test("no account means no wallets, so nothing is treated as the viewer's own", async () => {
  assert.equal((await read(null)).size, 0);
});

test("an account with no wallets yet means no wallets", async () => {
  assert.equal((await read({})).size, 0);
});
