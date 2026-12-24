import assert from "node:assert/strict";
import test from "node:test";
import { entryPrice, graduationNote, graduationPrice, highestPrice } from "./key-levels.ts";

test("graduation shows the same quote target as the bonding bar and omits an unknown target", () => {
  assert.equal(graduationNote("1,420 SUI"), "1,420 SUI raised");
  assert.equal(graduationNote(null), undefined);
});

test("the graduation price is the curve's quote side over the coins left when the raise completes", () => {
  // k = 1,000 × (100 + 0) = 100,000. At the 300 target the quote side is 400 and 250 coins are left: 400/250 = 1.6.
  assert.equal(graduationPrice({ memeReserve: 1_000n, virtualQuote: 100n, quoteReserve: 0n, graduationTarget: 300n }), "1.6");
  // The coins left round up, as the contract rounds: k = 1,001 × 100 → 250.25 → 251 coins; 400/251.
  assert.match(graduationPrice({ memeReserve: 1_001n, virtualQuote: 100n, quoteReserve: 0n, graduationTarget: 300n })!, /^1\.593625498/);
  // Halfway there, the same curve projects the same end.
  assert.equal(graduationPrice({ memeReserve: 400n, virtualQuote: 100n, quoteReserve: 150n, graduationTarget: 300n }), "1.6");
});

test("a sell's burn leaves fewer coins on the curve, so the projected graduation price rises", () => {
  // A sell with a 5% burn returns 95% of the coins sold to the curve: the reserve is lower than a burn-free sell would leave.
  const burnFree = graduationPrice({ memeReserve: 500n, virtualQuote: 100n, quoteReserve: 100n, graduationTarget: 300n })!;
  const burned = graduationPrice({ memeReserve: 475n, virtualQuote: 100n, quoteReserve: 100n, graduationTarget: 300n })!;
  assert.ok(Number(burned) > Number(burnFree), `${burned} > ${burnFree}`);
});

test("no graduation line once the target is reached or a reserve is unknown", () => {
  assert.equal(graduationPrice({ memeReserve: 250n, virtualQuote: 100n, quoteReserve: 300n, graduationTarget: 300n }), null);
  assert.equal(graduationPrice({ memeReserve: null, virtualQuote: 100n, quoteReserve: 0n, graduationTarget: 300n }), null);
  assert.equal(graduationPrice(null), null);
});

test("the highest price compares exactly, not as floats", () => {
  assert.equal(highestPrice(["0.000000000000000001", "0.0000000000000000011", "0.000000000000000000999"]), "0.0000000000000000011");
  assert.equal(highestPrice([]), null);
});

test("an entry is the cost per coin atom in quote atoms at today's rate, and unknown without a cost", () => {
  // $6 for 1,000 coin atoms at $3 per quote coin (9 decimals): 2 quote coins = 2e9 atoms for 1,000 → 2,000,000 per atom.
  assert.equal(entryPrice("6", 1_000n, "3", 9), "2000000");
  assert.equal(entryPrice(null, 1_000n, "3", 9), null);
  assert.equal(entryPrice("6", 0n, "3", 9), null);
  assert.equal(entryPrice("6", 1_000n, null, 9), null);
});
