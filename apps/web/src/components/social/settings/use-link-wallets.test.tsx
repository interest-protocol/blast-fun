import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { socialDAppKit, WALLET_SETTLE_CAP_MS } = await import("../../sign-in/sui-wallet-signer.ts");
const { loadLinkWalletDappKit, useLinkWallets } = await import("./use-link-wallets.ts");

test("Settings offers a retry when wallet discovery throws during subscription", async (t) => {
  await loadLinkWalletDappKit();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", async () => Response.json({
    id: "com.mystenlabs.suiwallet.web",
    walletName: "Slush",
    icon: "data:image/svg+xml;base64,PHN2Zy8+",
    enabled: true,
  }));
  const wallets = socialDAppKit().stores.$wallets;
  let attempts = 0;
  t.mock.method(wallets, "subscribe", (listener: Parameters<typeof wallets.subscribe>[0]) => {
    attempts++;
    if (attempts === 1) throw new Error("Cannot initialize the wallet list");
    listener([]);
    return () => undefined;
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(async () => root.unmount()));
  function Probe() {
    const { wallets, retry } = useLinkWallets(true);
    if (wallets === "unavailable") return <ButtonBase onClick={retry}>Try again</ButtonBase>;
    return <p>{wallets === null ? "Looking for wallets" : "Wallet list ready"}</p>;
  }

  await act(async () => root.render(<Probe />));
  const retry = await waitFor(() => container.querySelector("button"), "wallet discovery retry", 1000);
  assert.equal(retry.textContent, "Try again");
  await act(async () => retry.click());
  await waitFor(() => attempts === 2, "wallet discovery to retry", 1000);
  await act(async () => t.mock.timers.tick(WALLET_SETTLE_CAP_MS));
  assert.equal(container.textContent, "Wallet list ready");
});
