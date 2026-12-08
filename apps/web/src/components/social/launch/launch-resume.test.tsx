import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { blankLaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import type { LaunchPageContext } from "@blast/core/web/contracts/launch.ts";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { Suspense, act, use } = await import("react");
const { createRoot } = await import("react-dom/client");
const { launchStore } = await import("./launch-store");
const { useLaunchLoad, useLaunchResume } = await import("./use-launch-draft");

const draftId = "00000000-0000-4000-8000-000000000101";
const rules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50,
  protocol_meme_bps: 250, protocol_quote_bps: 150, creation_fee: "0",
  protocol_fee_share_bps: 6500, pool_fee_meme_bps: 5000, pool_fee_quote_bps: 1500,
  quotes: ["0x2::sui::SUI"], cetus_tiers: null, bluefin_options: { status: "unavailable" as const },
};
const available: LaunchPageContext = { rules, publish: { available: true, reasons: [] } };
const off: LaunchPageContext = { rules: null, publish: { available: false, reasons: ["launch_config"] } };
const saved = {
  draft_id: draftId, version: 7, created_at_ms: 1, updated_at_ms: 2,
  draft: blankLaunchDraft("0x2::sui::SUI"), logo_url: null, cover: null, publishing: false,
  published_launch_id: null, issues: [], rules,
};

type Owner = Readonly<{ accountId: string; principal: string }>;
const privy = { accountId: "account-a", principal: "did:privy:a" };
const wallet = { accountId: "account-b", principal: "wallet" };

function mount(t: TestContext) {
  const box = dom.document.createElement("div");
  dom.document.body.append(box);
  const root = createRoot(box);
  const reads: { signal: AbortSignal; token: string | null; reply: (response: Response) => void }[] = [];
  let owner: Owner | null;
  let finishRules!: (context: LaunchPageContext) => void;
  const context = new Promise<LaunchPageContext>((resolve) => { finishRules = resolve; });

  const api = (signal?: AbortSignal) => ({
    getAccessToken: async () => owner?.principal.startsWith("did:privy:") ? owner.principal : null,
    signal,
    fetch: (_: RequestInfo | URL, init?: RequestInit): Promise<Response> => new Promise((reply) => {
      assert.equal(init?.cache, "no-store");
      assert.equal(init?.credentials, "same-origin");
      reads.push({ signal: init!.signal!, token: new Headers(init?.headers).get("authorization"), reply });
    }),
  });
  const render = (nextOwner: Owner | null) => act(async () => {
    owner = nextOwner;
    root.render(<Route current={nextOwner} />);
  });
  function Route({ current }: { current: Owner | null }) {
    const resume = useLaunchResume({ api, accountId: current?.accountId ?? null, principal: current?.principal });
    return <Suspense fallback={<p>Loading rules</p>}><Editor current={current} resume={resume} /></Suspense>;
  }
  function Editor({ current, resume }: { current: Owner | null; resume: ReturnType<typeof useLaunchResume> }) {
    useLaunchLoad({ context: use(context), signedIn: current !== null, sessionPending: !current, accountId: current?.accountId ?? null, resume });
    return <p>Rules ready</p>;
  }
  t.after(() => act(async () => {
    root.unmount();
    box.remove();
  }));
  return { render, reads, box, finishRules };
}

test("the verified Launch route starts one authenticated draft read before its rules settle", async (t) => {
  const { render, reads, box, finishRules } = mount(t);
  await render(null);
  assert.equal(reads.length, 0);
  await render(privy);
  assert.match(box.textContent ?? "", /Loading rules/);
  assert.equal(reads.length, 1);
  assert.equal(reads[0]!.token, "Bearer did:privy:a");
  await act(async () => reads[0]!.reply(Response.json({ draft: saved })));
  assert.match(box.textContent ?? "", /Loading rules/);
  await act(async () => finishRules(available));
  assert.equal(reads.length, 1);
  assert.equal(launchStore.get().accountId, privy.accountId);
  assert.equal(launchStore.get().draftId, draftId);
  assert.equal(launchStore.get().version, 7);
});

test("replacing a privileged principal aborts its pending read and keeps the new account's native refusal", async (t) => {
  const { render, reads, finishRules } = mount(t);
  await render(privy);
  await render(wallet);
  assert.equal(reads.length, 2);
  assert.equal(reads[0]!.signal.aborted, true);
  assert.equal(reads[1]!.token, null);
  await act(async () => {
    finishRules(available);
    reads[0]!.reply(Response.json({ draft: saved }));
    reads[1]!.reply(Response.json({ error: { code: "rate_limited" } }, { status: 429 }));
  });
  assert.equal(reads.length, 2);
  assert.equal(launchStore.get().accountId, wallet.accountId);
  assert.equal(launchStore.get().phase, "error");
  assert.equal(launchStore.get().draftId, null);
});

test("an unavailable Launch discards the in-flight pre-read and keeps its off state", async (t) => {
  const { render, reads, finishRules } = mount(t);
  await render(privy);
  assert.equal(reads.length, 1);
  await act(async () => finishRules(off));
  assert.equal(reads[0]!.signal.aborted, true);
  await act(async () => reads[0]!.reply(Response.json({ draft: saved })));
  assert.equal(launchStore.get().phase, "off");
  assert.equal(launchStore.get().draftId, null);
});

function hiddenDocument(t: TestContext) {
  let visible = false;
  t.mock.getter(dom.document, "visibilityState", () => visible ? "visible" : "hidden");
  return (next: boolean) => act(async () => {
    visible = next;
    dom.document.dispatchEvent(new dom.window.Event("visibilitychange"));
  });
}

test("a hidden Launch waits to start its early read and revealing it starts only one", async (t) => {
  const setVisible = hiddenDocument(t);
  const { render, reads, finishRules } = mount(t);
  await render(privy);
  assert.equal(reads.length, 0);
  await setVisible(true);
  assert.equal(reads.length, 1);
  assert.equal(reads[0]!.token, "Bearer did:privy:a");
  await setVisible(false);
  await setVisible(true);
  await act(async () => {
    finishRules(available);
    reads[0]!.reply(Response.json({ draft: saved }));
  });
  assert.equal(reads.length, 1);
  assert.equal(launchStore.get().version, 7);
});

test("a rules-ready hidden Launch takes its normal read, and a disabled Launch takes none", async (t) => {
  const setVisible = hiddenDocument(t);
  const { render, reads, finishRules } = mount(t);
  await render(privy);
  assert.equal(reads.length, 0);
  await act(async () => finishRules(available));
  assert.equal(reads.length, 1);
  await setVisible(true);
  assert.equal(reads.length, 1);
  await act(async () => reads[0]!.reply(Response.json({ draft: saved })));
  assert.equal(launchStore.get().version, 7);

  await setVisible(false);
  const disabled = mount(t);
  await disabled.render(privy);
  await act(async () => disabled.finishRules(off));
  await setVisible(true);
  assert.equal(disabled.reads.length, 0);
  assert.equal(launchStore.get().phase, "off");
});
