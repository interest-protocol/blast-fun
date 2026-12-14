/** Keep portfolio discovery and the active wallet's vesting list on the same indexed scope. */
export const VESTING_READY = `EXISTS(SELECT FROM chain_read_v1.projection_coverage WHERE pipeline='vesting' AND network='mainnet' AND fault_checkpoint IS NULL AND checkpoint IS NOT NULL)`;
export const COVERED = `EXISTS (SELECT FROM chain_read_v1.projection_coverage c WHERE c.pipeline = 'vesting' AND c.network = 'mainnet' AND c.fault_checkpoint IS NULL AND c.checkpoint >= s.applied_checkpoint)`;
export function walletScheduleWhere(wallet: "$1" | "$2"): string {
  return `(s.beneficiary=${wallet} OR s.creator=${wallet}) AND ${COVERED}`;
}
