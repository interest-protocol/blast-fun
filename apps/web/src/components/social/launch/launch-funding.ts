import { groupedExact } from "@blast/core/web/exact-amount.ts";
import type { LaunchFunding } from "@blast/core/web/contracts/launch.ts";
import { PublicError } from "#web/lib/errors.ts";

export function roundedShortfall(atoms: bigint, decimals: number) {
  const step = 10n ** BigInt(Math.max(0, decimals - 2));
  return groupedExact({ n: (atoms + step - 1n) / step * step, scale: decimals }, 2);
}

/** "Add 0.57 SUI": what a press on the main button does while the wallet is short. */
export const addFundsText = (atoms: bigint, decimals: number, symbol: string) => `Add ${roundedShortfall(atoms, decimals)} ${symbol}`;

export function shortfallText(atoms: bigint, decimals: number, symbol: string) {
  return `${addFundsText(atoms, decimals, symbol)} to continue.`;
}

/** The same line while balances are hidden: next to a known cost, the missing amount would give the balance away. */
export const HIDDEN_SHORTFALL = "Add funds to continue.";

/** The address belongs to the signer that attempted this step. */
export class LaunchFundingError extends PublicError {
  readonly deposit: Readonly<{ address: string; title: string; quoted: boolean }>;

  constructor(address: string, funding: LaunchFunding, requestId?: string) {
    const balance = funding.balance_mist === null ? null : BigInt(funding.balance_mist);
    const gas = funding.gas_mist === null ? null : BigInt(funding.gas_mist);
    const launch = BigInt(funding.launch_mist);
    const feeOnly = funding.kind === "creation_fee";
    const needed = feeOnly ? launch : gas === null ? null : gas + launch;
    const short = needed !== null && balance !== null && needed > balance ? needed - balance : null;
    let message = "Unused gas stays in your wallet.";
    if (needed === null) message = "Couldn’t check network gas. Try again.";
    else if (short === null) message = "Check your wallet balance and try again.";
    else if (feeOnly) message = "Add funds for the creation fee.";
    super(message, { code: "insufficient_gas", requestId });
    this.name = "LaunchFundingError";
    const title = short === null ? "Check your launch funds" : `Deposit ${roundedShortfall(short, 9)} SUI`;
    this.deposit = { address, title, quoted: needed !== null };
  }
}
