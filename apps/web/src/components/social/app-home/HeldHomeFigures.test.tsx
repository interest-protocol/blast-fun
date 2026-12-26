import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SEED_HOLD_MAX_MS, SEED_STALE_ATTRIBUTE } = await import("#web/lib/shared-copy.ts");
const { Publish } = await import("#web/components/blast-ui/service-notices.ts");
const { LAUNCHES_WINDOW } = await import("./app-home-model.ts");
const { HeldHomeFigures } = await import("./HeldHomeFigures.tsx");

const builtAt = 1_800_000_000_000;

test("only a read newer than the copy shows its figures; one still out at the limit says so until it lands", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const notices = new Map<string, string>();
  const publish = (id: string, message: string | null) => { if (message) notices.set(id, message); else notices.delete(id); };
  const root = createRoot(document.createElement("div"));
  const held = () => document.documentElement.hasAttribute(SEED_STALE_ATTRIBUTE);
  const answer = (updatedAt: number) => act(async () => { client.setQueryData(queryKeys.appHome(LAUNCHES_WINDOW), {}, { updatedAt }); t.mock.timers.tick(1); });
  document.documentElement.setAttribute(SEED_STALE_ATTRIBUTE, "");
  try {
    await act(async () => root.render(withQueryClient(client, <Publish value={publish}><HeldHomeFigures builtAt={builtAt} /></Publish>)));
    assert.equal(client.getQueryState(queryKeys.appHome(LAUNCHES_WINDOW)), undefined, "it starts no query of its own");
    await answer(builtAt);
    assert.equal(held(), true, "the stored rows are not an answer");
    await act(async () => { t.mock.timers.tick(SEED_HOLD_MAX_MS); });
    assert.match([...notices.values()].join(), /^Launches could not refresh/);
    await answer(builtAt + 1);
    assert.equal(held(), false);
    assert.equal(notices.size, 0);
  } finally {
    await act(async () => root.unmount());
    document.documentElement.removeAttribute(SEED_STALE_ATTRIBUTE);
  }
});
