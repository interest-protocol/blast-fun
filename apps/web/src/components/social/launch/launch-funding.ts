import { exactText } from "@blast/core/web/exact-amount.ts";
import { INITIAL_LAUNCH_GAS_RESERVE_MIST, type LaunchFunding, type LaunchPostQuantumTerms } from "@blast/core/web/contracts/launch.ts";
import { PublicError } from "#web/lib/errors.ts";

const sui = (mist: bigint) => `${exactText({ n: mist, scale: 9 })} SUI`;

const launchGasLabel = sui(INITIAL_LAUNCH_GAS_RESERVE_MIST);

// The creator always signs create_launch. Registration may already be done.
// https://docs.sui.io/develop/transaction-payment/gas-in-sui#gas-budgets
const MIN_GAS_BUDGET_MIST = 2_000n;

export function launchShortfall(balance: bigint, own: bigint, quantum: LaunchPostQuantumTerms | undefined): string | null {
  // The worker pays only for publishing. Registration and launch gas are priced at signing.
  if (quantum) {
    const required = own + BigInt(quantum.fee_mist);
    if (balance < required) return `Add ${sui(required - balance)} to launch, plus gas.`;
    return balance < required + MIN_GAS_BUDGET_MIST ? "Add SUI for gas to launch." : null;
  }
  const total = INITIAL_LAUNCH_GAS_RESERVE_MIST + own;
  if (balance >= total) return null;
  const add = `Add ${sui(total - balance)}`;
  return own === 0n
    ? `${add} to cover the ${launchGasLabel} gas reserve.`
    : `${add} to launch. You need ${sui(total)} including the ${launchGasLabel} gas reserve.`;
}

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
    const have = balance === null ? "Wallet balance unavailable." : `You have ${sui(balance)}.`;
    let need = "The gas budget is unavailable. Check again before depositing.";
    if (feeOnly) need = `You need ${sui(launch)} for launch costs. Blast covers gas.`;
    else if (gas !== null) need = launch === 0n ? `You need ${sui(gas)} for the launch gas reserve.`
      : `You need ${sui(gas + launch)} in total. That includes a ${sui(gas)} gas reserve and ${sui(launch)} in launch costs.`;
    super(`${have} ${need}`, { code: "insufficient_gas", requestId });
    this.name = "LaunchFundingError";
    const title = short === null ? "Check your launch funds" : `Deposit ${sui(short)}`;
    this.deposit = { address, title, quoted: needed !== null };
  }
}
