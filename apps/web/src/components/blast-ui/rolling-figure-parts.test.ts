import assert from "node:assert/strict";
import test from "node:test";

import { FIGURE_LOCALE, figureParts } from "./rolling-figure-parts.ts";

const written = (text: string) => {
  const parts = figureParts(text);
  return parts && parts.prefix + new Intl.NumberFormat(FIGURE_LOCALE, parts.format).format(parts.value) + parts.suffix;
};

test("a figure is written back exactly as the page formatted it", () => {
  for (const text of ["$2.1K", "$84.20K", "$4.68M", "$1,204", "$14,251", "$1,234,567.89", "$0,123", "$999999999999.999", "0.99999999999999", "$0.05", "$0.0₅265", "0.00012201", "<$1", "$999K", "38", "$0"]) {
    assert.equal(written(text), text);
  }
});

test("the small zeros of a tiny price stay whole, and only its digits are the number", () => {
  const parts = figureParts("$0.0₅265");
  assert.equal(parts?.prefix, "$0.0₅");
  assert.equal(parts?.value, 265);
});

test("cents keep their leading zero", () => {
  const parts = figureParts(".05");
  assert.equal(parts?.prefix, ".");
  assert.equal(parts?.value, 5);
  assert.equal(written(".05"), ".05");
});

test("a text with no number, or one a double cannot hold, stays text", () => {
  for (const text of ["—", "••••", "", "$12,34", "$1234,567", "$12,", "$1234567890.123456", "$0.12345678901234567891", "$123456789012345678901"]) assert.equal(figureParts(text), null, text);
});
