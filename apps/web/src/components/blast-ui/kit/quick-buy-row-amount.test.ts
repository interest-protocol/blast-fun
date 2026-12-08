import assert from "node:assert/strict";
import { test } from "node:test";

import { rowAmount } from "./quick-buy-row-amount.ts";

test("the row pill's amount is four characters at most (or \"<0.01\") and never rounds up", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["35.025", "35"], ["70.05", "70"], ["105.075", "105"], ["140.1", "140"], ["12.5", "12.5"], ["19.99", "19.9"],
    ["1.234567", "1.23"], ["1.999999", "1.99"], ["7", "7"], ["0.09", "0.09"], ["0.0225", "0.02"], ["0.009", "<0.01"],
    ["999.999", "999"], ["1000", "1K"], ["1930.12", "1.9K"], ["9999", "9.9K"], ["12000", "12K"], ["999999", "999K"], ["1500000", "1.5M"], ["123456789", "123M"], ["1234567890", "1.2B"], ["999999999999", "999B"],
  ];
  for (const [amount, shown] of cases) assert.equal(rowAmount(amount), shown, amount);
});
