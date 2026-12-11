import { exactText } from "@blast/core/web/exact-amount.ts";
import type { LaunchFunding } from "@blast/core/web/contracts/launch.ts";
import { PublicError } from "#web/lib/errors.ts";

const sui = (mist: bigint) => `${exactText({ n: mist, scale: 9 })} SUI`;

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
