import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { now, row } = await import("#web/components/blast-ui/blocks/vesting/example-data.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { walletIdentityScope } = await import("../social/queries.ts");
const { SocialViewerProvider } = await import("../social/SignInGate.tsx");
const { useUnlocksShown } = await import("./unlocks-shown.ts");
const { VestingAlerts } = await import("./use-unlocks.ts");

const other = { ...row, schedule_id: "0x" + "6".repeat(64) };
const token = async () => "token";

function Page({ ids }: Readonly<{ ids: readonly string[] | null }>) {
  useUnlocksShown(ids);
  return null;
}

/** The notice over a page. `ids` is what the page lists, null while it loads, and undefined on a page without unlocks. */
async function over(t: TestContext) {
  localStorage.clear();
  t.mock.method(Date, "now", () => Number(now));
  t.mock.method(globalThis, "fetch", () => new Promise(() => undefined));
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  const wallet = row.beneficiary;
  client.setQueryData(queryKeys.me.walletIdentity(walletIdentityScope({ callsign: "kai" })), { address: wallet, signer: "privy", fee: "sponsored", coins: null, as_of_ms: Number(now) });
  client.setQueryData(["blast", "me", "vesting", wallet], { wallet, schedules: [row, other] });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); document.body.replaceChildren(); });
  return (ids?: readonly string[] | null) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider callsign="kai" getAccessToken={token} signedIn>
      <ToastProvider>{ids === undefined ? null : <Page ids={ids} />}<VestingAlerts /></ToastProvider>
    </SocialViewerProvider>)));
}
const says = () => document.body.textContent ?? "";

// The toast library draws a notice in a timer of its own, after the render that sent it: wait for it.
// A notice stays up between tests, so the ones that expect none come first.
test("a page that lists every unlock needs no notice, also after it is left", async (t) => {
  const show = await over(t);
  await show([row.schedule_id, other.schedule_id]);
  await show();
  assert.doesNotMatch(says(), /ready to claim/);
});

test("the notice waits for a page that is still loading, then leaves out what it lists", async (t) => {
  const show = await over(t);
  await show(null);
  assert.doesNotMatch(says(), /ready to claim/);
  await show([row.schedule_id]);
  await waitFor(() => /Vesting ready to claim/.test(says()), "the notice of the one a filter or a short list hides");
  assert.doesNotMatch(says(), /vestings ready to claim/, "nor did a page before it send one, drawn late");
});

test("a page without the unlocks hears of all of them, once", async (t) => {
  const show = await over(t);
  await show();
  await waitFor(() => /2 vestings ready to claim/.test(says()), "one notice of both");
});
