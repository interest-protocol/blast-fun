import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { SocialViewerProvider } = await import("./SignInGate");
const { usePublishConfirmationToast } = await import("./use-publish-confirmation-toast");

test("a publish ends in one message, with every swap it made, however often it was resumed", async (t) => {
  const shown: unknown[] = [];
  let capture!: ReturnType<typeof usePublishConfirmationToast>;
  function Host() { capture = usePublishConfirmationToast(); return null; }
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<SocialViewerProvider signedIn getAccessToken={async () => "token"}>
    <ToastRoute show={(title, options) => { shown.push({ title, ...options }); }}><Host /></ToastRoute>
  </SocialViewerProvider>));

  const first = capture();
  first("publish_coin", "coin", "Fee: 4.10 USDC → 2 SUI");
  first("register_currency", "currency");
  assert.deepEqual(shown, [], "the steps show in the sheet that runs them");
  const resumed = capture();
  resumed("publish_coin", "coin", "Fee: 4.10 USDC → 2 SUI");
  resumed("create_presale", "presale");
  resumed("create_presale", "presale");
  assert.deepEqual(shown, [{ title: "Presale created", transaction: { digest: "presale", status: "confirmed" }, id: "publish:presale", sub: "Fee: 4.10 USDC → 2 SUI" }]);

  // A draft left after its first step, then another one from the start.
  capture()("publish_coin", "left", "Fee: 9 USDC → 4 SUI");
  const next = capture();
  next("publish_coin", "next");
  next("create_presale", "sale");
  assert.deepEqual(shown[1], { title: "Presale created", transaction: { digest: "sale", status: "confirmed" }, id: "publish:sale" });
});
