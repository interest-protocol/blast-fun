import assert from "node:assert/strict";
import test from "node:test";

import { headerChange, headerDollars, headerToken } from "./header-figures.ts";

test("the header floors verified atom amounts before any display rounding", () => {
  assert.equal(headerToken(undefined, 9), "—");
  assert.equal(headerToken("", 6), "—");
  assert.equal(headerToken("0", 9), "0");
  assert.equal(headerToken("1", 9), "<1");
  assert.equal(headerToken("999999", 6), "<1");
  assert.equal(headerToken("10999999999", 9), "10");
  assert.equal(headerToken("5999999", 6), "5");
  assert.equal(headerToken("999999999999999", 9), "999,999");
});

test("dollars and moves truncate from the raw values, including near boundaries", () => {
  assert.equal(headerDollars(null), null);
  assert.equal(headerDollars(0), "$0");
  assert.equal(headerDollars(0.99999), "<$1");
  assert.equal(headerDollars(6.99999), "$6");
  assert.equal(headerChange(-6.58)?.text, "−6%");
  assert.equal(headerChange(-0.001)?.text, "−<1%");
  assert.equal(headerChange(0.9999)?.text, "+<1%");
  assert.equal(headerChange(0)?.text, "0%");
  assert.equal(headerChange(1.999)?.text, "+1%");
  assert.equal(headerChange(undefined), null);
});
