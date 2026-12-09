import assert from "node:assert/strict";
import test from "node:test";

import { blankLaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";

installTestDom();
const { launchStore, initialLaunchState } = await import("./launch-store");
const { runLaunch } = await import("./use-launch-draft");

const ADDRESS = `0x${"a".repeat(64)}`;
const draftId = "00000000-0000-4000-8000-000000000101";

test("the launch plan request carries fee: wallet, so the creator's wallet pays launch gas", async (t) => {
  Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: { request: async (_: string, __: unknown, run: (lock: object) => Promise<unknown>) => run({}) } });
  t.after(() => { Reflect.deleteProperty(globalThis.navigator, "locks"); });
  const base = initialLaunchState({ rules: null, publish: { available: true, reasons: [] } });
  launchStore.reset({ ...base, accountId: "account-a", draftId, version: 3, publishing: true, selfAddress: ADDRESS, draft: blankLaunchDraft("0x2::sui::SUI"), dirty: false });
  const bodies: Record<string, unknown>[] = [];
  const api = () => ({
    getAccessToken: async () => "token",
    fetch: async (_: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ address: ADDRESS, signer: "privy", fee: "sponsored", coins: [], as_of_ms: 0 });
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    },
  });
  const privy = { address: () => ADDRESS, createWallet: async () => {}, signer: () => ({ fee: "sponsored" as const, address: ADDRESS, signTransaction: async () => "signature" }) };

  await assert.rejects(runLaunch(api, async () => {}, privy, () => {}));
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0]!.fee, "wallet");
});
