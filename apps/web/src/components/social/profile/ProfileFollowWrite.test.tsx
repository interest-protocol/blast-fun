import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient } = await import("@tanstack/react-query");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { SocialViewerProvider } = await import("../SignInGate");
const { ViewerStateStore } = await import("../viewer-state-store");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { ProfileFollow } = await import("#web/app/(app)/(social)/crew/_profile/ProfileFollow.tsx");

test("a follow never locks the button; a rejected one says so in a toast, moves nothing, and can be retried", async (t) => {
  const rejected = Promise.withResolvers<never>();
  const write = t.mock.method(ViewerStateStore.prototype, "setFollowing", () => rejected.promise);
  const toasts: string[] = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(
    <QueryProvider client={client}>
      <SocialViewerProvider callsign="viewer" signedIn>
        <ToastRoute show={title => toasts.push(title)}><ProfileFollow callsign="nova" followingHint={false} /></ToastRoute>
      </SocialViewerProvider>
    </QueryProvider>,
  ));
  const button = container.querySelector("button")!;
  const before = container.innerHTML;
  await act(async () => button.click());
  assert.equal(write.mock.callCount(), 1);
  assert.equal(button.hasAttribute("aria-busy"), false, "no busy lock while the write is on its way");
  await act(async () => rejected.reject(new Error("Unexpected write failure")));
  assert.equal(button.hasAttribute("aria-busy"), false);
  assert.match(toasts.join(), /You are not following it\. Try again/);
  assert.equal(container.innerHTML, before, "nothing beside the button appears or leaves");
  await act(async () => button.click());
  assert.equal(write.mock.callCount(), 2);
  assert.equal(button.hasAttribute("aria-busy"), false);
});
