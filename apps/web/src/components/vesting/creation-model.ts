import {
  SUI_FEE_RESERVE_ATOMS,
} from "#web/components/social/coins/coin-model.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

export * from "#web/lib/vesting/creation-model.ts";

export function maxVestingAtoms(
  coinType: string,
  balance: bigint,
  sponsored = false,
): bigint {
  return !sponsored && coinType === SUI_COIN_TYPE
    ? balance > SUI_FEE_RESERVE_ATOMS
      ? balance - SUI_FEE_RESERVE_ATOMS
      : 0n
    : balance;
}

export function vestingPortionAtoms(
  coinType: string,
  balance: bigint,
  percent: 25 | 50 | 75,
  sponsored = false,
): bigint {
  return (
    (maxVestingAtoms(coinType, balance, sponsored) * BigInt(percent)) / 100n
  );
}
