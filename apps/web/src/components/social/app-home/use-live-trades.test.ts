import assert from "node:assert/strict";
import { test } from "node:test";

import { PublicError } from "#web/lib/errors.ts";
import { NAMES_EVERY_MS, readAgainInMs, SHARED_MS } from "./use-live-trades.ts";

const NOW = 1_800_000_000_000;
const state = (over: object) => ({ state: { status: "success" as const, error: null, dataUpdatedAt: 0, errorUpdatedAt: 0, errorUpdateCount: 0, ...over } });
const refusal = (retryAfterSeconds: number | null) => new PublicError("Busy", { code: "rate_limited", httpStatus: 429, retryAfterSeconds });

test("a trade that lands has the server's list read again, at most once a minute", () => {
  const read = state({ dataUpdatedAt: NOW - 1_000 });
  assert.equal(readAgainInMs(undefined, 0, NOW), 0);
  assert.equal(readAgainInMs(read, 0, NOW), SHARED_MS - 1_000, "the first trade of a quiet market waits only for an answer that can have it");
  assert.equal(readAgainInMs(read, NOW - 1_000, NOW), NAMES_EVERY_MS - 1_000, "the next ones share a read");
  assert.equal(readAgainInMs(state({ dataUpdatedAt: NOW - 600_000 }), NOW - 600_000, NOW), 0);
  const failed = (error: Error, ago: number) => readAgainInMs(state({ status: "error", error, dataUpdatedAt: NOW - 600_000, errorUpdatedAt: NOW - ago, errorUpdateCount: 1 }), 0, NOW);
  assert.equal(failed(refusal(null), 1_000), NAMES_EVERY_MS - 1_000, "a refusal is not an invitation to ask again at the next trade");
  assert.equal(failed(refusal(300), 1_000), 299_000, "nor before the time the server named");
  assert.equal(failed(new PublicError("No", { code: "refused", httpStatus: 400 }), 0), NAMES_EVERY_MS);
});
