/**
 * Each launched coin's launcher and its dev now, the fee cap's owner, as a table to join. A cap sent to 0x0 is
 * nobody's, as the coin page reads it (`parseCoinSummary`): that address's balance is burned coins.
 */
export const LAUNCH_ROLES = `(SELECT coin_type, launcher, nullif(dev, '0x${"0".repeat(64)}') AS dev FROM chain_read_v1.launch_roles)`;
