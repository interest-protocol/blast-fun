import assert from "node:assert/strict";
import test from "node:test";

import { useQuery } from "@tanstack/react-query";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PhoneHomeRetry } = await import("./PhoneHomeRetry");

test("phone Home keeps a focused Retry through failure and removes it on success", async () => {
  const client = createTestQueryClient();
  const secondRead = Promise.withResolvers<string>();
  let attempts = 0;
  function Trending() {
    const read = useQuery({
      queryKey: ["phone-trending"],
      queryFn: async () => {
        attempts += 1;
        if (attempts === 1) throw Error("offline");
        if (attempts === 2) return secondRead.promise;
        return "loaded";
      },
    });
    return <PhoneHomeRetry failed={read.isError} fetching={read.fetchStatus !== "idle"} name="Trending" onRetry={read.refetch} />;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const btn = () => container.querySelector("button");
  try {
    await act(async () => root.render(withQueryClient(client, <Trending />)));
    const retry = await waitFor(btn, "Retry after the initial failure", 1_000);
    assert.equal(retry.getAttribute("aria-label"), "Retry Trending");
    retry.focus();
    await act(async () => retry.click());
    await waitFor(() => btn()?.getAttribute("aria-busy") === "true", "the second read to become pending", 1_000);
    assert.equal(client.getQueryState(["phone-trending"])?.status, "pending");
    assert.equal(btn(), retry);
    assert.equal(document.activeElement, retry);
    assert.equal(retry.getAttribute("aria-busy"), "true");
    assert.equal(retry.getAttribute("aria-label"), "Retry Trending (loading)");
    await act(async () => retry.click());
    assert.equal(attempts, 2, "the busy action does not start another read");
    await act(async () => secondRead.reject(Error("still offline")));
    await waitFor(() => retry.getAttribute("aria-busy") === "false", "the failed retry to become actionable", 1_000);
    assert.equal(document.activeElement, retry);
    assert.equal(retry.getAttribute("aria-label"), "Retry Trending");
    await act(async () => retry.click());
    await waitFor(() => !btn(), "a successful retry to clear the error action", 1_000);
    assert.equal(attempts, 3);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  }
});
