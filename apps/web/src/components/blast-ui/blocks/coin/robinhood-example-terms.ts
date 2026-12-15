// Example values only. Released campaigns read their own independently checked snapshot.
const USDC = 1_000_000n;
export const exampleTerms = {
  payment: { symbol: "USDC", decimals: 6 },
  budget: { minimum: USDC, liquidity: 200n * USDC, trading: 100n * USDC, serviceFee: 25n * USDC },
};
export const PRESETS = [USDC, 5n * USDC, 25n * USDC];
