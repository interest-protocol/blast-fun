import {
  resolveDefaultSuiName,
  resolveSuiName,
} from "#web/lib/sui-address-input";

// Never print a stale reverse record or use a name to grant sharing rights.
export async function confirmedName(wallet: string) {
  const name = await resolveDefaultSuiName(wallet);
  return name && (await resolveSuiName(name)) === wallet ? name : null;
}
