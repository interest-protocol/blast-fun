import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

/** Quick Buy waits on a restoring session only once the page is live; the server paint stays a guest's. */

installTestDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { useHomeWalletIdentity } = await import("./use-trading-portfolio");

function Pending() {
  return <i>{String(useHomeWalletIdentity().walletPending)}</i>;
}

function viewer(status: "loading" | "signed_out") {
  return <SocialViewerProvider sessionPending={status === "loading"} signedIn={false}>
    <SocialAccountContext value={{ status, account: null, refresh() {} }}>
      <Pending />
    </SocialAccountContext>
  </SocialViewerProvider>;
}

async function hydrated(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(withQueryClient(createTestQueryClient(), node)));
  const text = container.textContent;
  await act(async () => root.unmount());
  container.remove();
  return text;
}

test("a restoring session greys Quick Buy only after hydration, never on the server paint", async () => {
  assert.equal(renderToString(withQueryClient(createTestQueryClient(), viewer("loading"))), "<i>false</i>");
  assert.equal(await hydrated(viewer("loading")), "true");
  assert.equal(await hydrated(viewer("signed_out")), "false");
});
