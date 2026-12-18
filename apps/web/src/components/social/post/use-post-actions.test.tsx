import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent, type TestElement } from "../../../../test/fixtures/social/test-dom.ts";

/**
 * A thesis's own actions as icons on its last line (Jose, 2026-12-18: no "..."
 * menu). Each icon has its name; the transaction opens the explorer; a
 * visitor's report goes through sign-in; the author's delete takes two taps.
 */

const { document } = installTestDom();

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { SocialViewerProvider } = await import("../SignInGate");
const { ThesisActions, ThesisProof } = await import("#web/components/blast-ui/blocks/coin/ThesisActions.tsx");
const { usePostActions } = await import("./use-post-actions");
type Kinds = Parameters<typeof usePostActions>[0]["items"];

function PostActions(props: Parameters<typeof usePostActions>[0]) {
  const { actions, txHref } = usePostActions(props);
  return <>{txHref ? <ThesisProof href={txHref} /> : null}<ThesisActions {...actions} /></>;
}

const DIGEST = "9xQ".padEnd(44, "1");
const TX = `https://suiscan.xyz/mainnet/tx/${DIGEST}`;

async function mount(t: TestContext, items: Kinds, viewer?: string): Promise<HTMLElement> {
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const actions = <PostActions items={items} postId="p-1" txDigest={DIGEST} whyId="w-1" />;
  await act(async () =>
    root.render(
      <PathnameContext value="/feed">
        {viewer ? <SocialViewerProvider signedIn callsign={viewer} getAccessToken={async () => "token"}>{actions}</SocialViewerProvider> : actions}
      </PathnameContext>,
    ),
  );
  t.after(async () => {
    await act(async () => root.unmount());
    container.parentNode?.removeChild(container);
  });
  return container as unknown as HTMLElement;
}

async function tap(element: TestElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(testEvent("click", { button: 0, detail: 1 } as never));
  });
}

test("§3.7: no More menu; the on-chain link, share and report, in that order", async (t) => {
  const root = await mount(t, ["copy-link", "transaction", "report-why"]);
  assert.equal(root.querySelector('[aria-label="More"]'), null, "no dots");
  const icons = [...root.querySelectorAll<HTMLElement>("button, a")];
  assert.deepEqual(icons.map((icon) => icon.getAttribute("aria-label")), ["On-chain: open this transaction in the explorer", "Share: copy the link to this thesis", "Report thesis. Sign in first"]);
  assert.equal(icons[0]!.textContent, "On-chain", "the proof link says what it is");
  assert.ok(icons.slice(1).every((icon) => icon.querySelector("svg") && icon.textContent === ""), "share and report are icons, named for screen readers");
  const tx = icons[0]!;
  assert.equal(tx.localName, "a");
  assert.equal(tx.getAttribute("href"), TX);
  assert.equal(tx.getAttribute("target"), "_blank");
  assert.equal(tx.getAttribute("rel"), "noopener noreferrer");
  // A visitor's report is the sign-in gate's link (§0.3).
  assert.equal(icons[2]!.getAttribute("data-gated"), "sign-in");
  assert.match(icons[2]!.getAttribute("href") ?? "", /^\/sign-in\?next=/);
});

test("§3.7 T-022: the author's bin turns red on the first tap and deletes only on the second", async (t) => {
  const requests: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(`${init?.method ?? "GET"} ${String(input)}`);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const root = await mount(t, ["copy-link", "delete-why"], "mirachen");
  const bin = () => root.querySelector<HTMLElement>('button[aria-label*="elete"]') as TestElement;
  assert.equal(bin().getAttribute("aria-label"), "Delete this thesis");
  await tap(bin());
  assert.equal(bin().getAttribute("aria-label"), "Press again to delete this thesis");
  assert.equal(bin().getAttribute("data-armed"), "true");
  assert.match(root.querySelector('[role="status"]')?.textContent ?? "", /Press again to delete/, "a screen reader hears it is armed");
  assert.equal(requests.length, 0, "the first tap sends nothing");
  await tap(bin());
  assert.equal(requests.length, 0, "a double-tap is not a decision: nothing is sent");
  assert.equal(bin().getAttribute("data-armed"), "true");
  now += 500;
  await tap(bin());
  assert.equal(bin().getAttribute("aria-label"), "Delete this thesis");
  assert.equal(requests.filter((request) => request.startsWith("DELETE")).length, 1, "the second tap deletes");
});

test("Share copies the link and shows Home's check; a blocked clipboard shows the link instead", async (t) => {
  const writes: string[] = [];
  let allow = true;
  const clipboard = { writeText: async (text: string) => { if (!allow) throw new Error("blocked"); writes.push(text); } };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
  t.after(() => { Reflect.deleteProperty(navigator, "clipboard"); });
  const root = await mount(t, ["copy-link"]);
  const share = () => root.querySelector<HTMLElement>("button") as TestElement;
  await tap(share());
  assert.equal(share().getAttribute("aria-label"), "Link copied");
  assert.match(writes[0] ?? "", /\/p\//);
  allow = false;
  await tap(share());
  assert.equal(writes.length, 1, "nothing more was copied");
});
