import assert from "node:assert/strict";
import test from "node:test";

import { activityRequests } from "./activity-requests.ts";

for (const reason of ["timeout", "coin change"]) {
  test(reason + " cancels a pending activity response body after headers", async () => {
    const timeout = new AbortController();
    const headers = Promise.withResolvers<void>();
    const requests = activityRequests(async (_, init) => new Response(new ReadableStream({
      start(controller) {
        init!.signal!.addEventListener("abort", () => controller.error(new Error("aborted")));
      },
    })));
    const read = requests.read(async request => {
      const response = await request("/activity", { signal: timeout.signal });
      headers.resolve();
      return response.text();
    });
    await headers.promise;
    if (reason === "timeout") timeout.abort();
    else requests.cancel();
    await assert.rejects(read, /aborted/);
  });
}
