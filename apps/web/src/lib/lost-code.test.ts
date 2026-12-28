import assert from "node:assert/strict";
import test from "node:test";

import { isLostCode } from "./lost-code.ts";

test("only a file that did not arrive asks for a reload", () => {
  assert.ok(isLostCode(Object.assign(new Error("x"), { name: "ChunkLoadError" })));
  assert.ok(isLostCode(new Error("Failed to load chunk /_next/static/chunks/a.js from module 1")));
  assert.ok(!isLostCode(new TypeError("broken module")));
  assert.ok(!isLostCode("Failed to load chunk"));
  assert.ok(!isLostCode(undefined));
});
