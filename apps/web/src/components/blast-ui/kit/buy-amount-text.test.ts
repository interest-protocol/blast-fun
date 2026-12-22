import assert from "node:assert/strict";
import test from "node:test";

import { buyAmountText } from "./buy-amount-text.ts";

test("a Buy button's amount is short, rounded down, and left out below 1", () => {
  const shown: Record<string, string | null> = {
    "0.01": null, "0.999999": null, "1": "1", "1.0": "1", "1.23456789": "1.2", "12.39": "12.3", "99.99": "99.9",
    "999.999": "999", "1000": "1K", "1999.99": "1.9K", "12390": "12.3K", "999999.999999": "999K", "1234567": "1.2M", "99999999": "99.9M",
    "999999999.999999": "999M", "12345678901.123456789": "12.3B",
    ["9".repeat(40)]: null, "007": "7", "0.": null, "": null,
  };
  for (const [typed, text] of Object.entries(shown)) assert.equal(buyAmountText(typed), text, typed);
});
