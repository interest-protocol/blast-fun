import { normalizeSuiAddress } from "@mysten/sui/utils";

import { isCreatorActionKind } from "../contracts/creator-earnings.ts";
import type { LaunchClaimKind } from "../contracts/launch-claims.ts";

import type { SocialClaimKind } from "../contracts/claims.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

/** The schedule is an immutable fact of a vesting attempt, bound by the log's existing key. */
export function claimIdempotencyKey(kind: SocialClaimKind, requestId: string, scheduleId?: string | null, vaultId?: string | null): string {
  const key = `${kind}:${requestId}`;
  if (isCreatorActionKind(kind)) {
    if (!vaultId || !SUI_OBJECT_ID_PATTERN.test(normalizeSuiAddress(vaultId))) throw new TypeError("A creator action requires a vault.");
    return `${key}:${normalizeSuiAddress(vaultId)}`;
  }
  if (kind !== "claim_vesting") return key;
  if (scheduleId === undefined || scheduleId === null) throw new TypeError("A vesting claim requires a schedule.");
  const normalized = normalizeSuiAddress(scheduleId);
  if (!SUI_OBJECT_ID_PATTERN.test(normalized)) throw new TypeError("A vesting claim requires a valid schedule.");
  return `${key}:${normalized}`;
}

/** Old keys cannot prove which schedule was signed; neither a replay nor the worker may infer it. */
export function vestingScheduleFromClaimKey(key: string, requestId: string): string | null {
  const prefix = `claim_vesting:${requestId}:`;
  if (!key.startsWith(prefix)) return null;
  const schedule = key.slice(prefix.length);
  return SUI_OBJECT_ID_PATTERN.test(schedule) ? schedule : null;
}

/** The immutable vault binding of a creator action. */
export function creatorVaultFromClaimKey(kind: string, key: string, requestId: string): string | null {
  if (!isCreatorActionKind(kind)) return null;
  const prefix = `${kind}:${requestId}:`;
  const id = key.startsWith(prefix) ? key.slice(prefix.length) : "";
  return SUI_OBJECT_ID_PATTERN.test(id) ? id : null;
}

/** A ledger a launch claim takes: the bonding curve's creator fees, or the migration vault's. */
export type LaunchClaimLeg = "curve" | "vault";

/**
 * What a launch claim attempt is bound to: its launch, for a vault or combined claim the vault,
 * and the ledgers its transaction takes (one for the single kinds; for `claim_launch_all_fees`
 * each ledger the server found fees in, so settlement asks for an event from every one).
 */
export type LaunchClaimBinding = Readonly<{ launchId: string; vaultId: string | null; legs: readonly LaunchClaimLeg[] }>;

/** The ledgers a combined claim's key can name, in the key's own short spelling (the log's key is at most 200 characters). */
const LEG_TOKENS: Readonly<Record<string, readonly LaunchClaimLeg[]>> = { curve: ["curve"], vault: ["vault"], both: ["curve", "vault"] };

function legToken(legs: readonly LaunchClaimLeg[] | undefined): string | null {
  const named = new Set(legs ?? []);
  if ([...named].some((leg) => leg !== "curve" && leg !== "vault")) return null;
  if (named.size === 2) return "both";
  if (named.size === 1) return [...named][0]!;
  return null;
}

/**
 * A launch claim's key, `<kind>:<request id>:<launch>`, for `claim_launch_lp_fees` `:<vault>`
 * after it, and for `claim_launch_all_fees` `:<vault>:<ledgers>` (`curve`, `vault` or
 * `both`): the facts the attempt was recorded for, so a replay cannot name another.
 */
export function launchClaimIdempotencyKey(
  kind: LaunchClaimKind,
  requestId: string,
  binding: Readonly<{ launchId: string; vaultId: string | null; legs?: readonly LaunchClaimLeg[] }>,
): string {
  const launchId = normalizeSuiAddress(binding.launchId);
  if (!SUI_OBJECT_ID_PATTERN.test(launchId)) throw new TypeError("A launch claim requires a launch.");
  if (kind === "claim_launch_fees") {
    if (binding.vaultId !== null) throw new TypeError("A curve fee claim names no vault.");
    return `${kind}:${requestId}:${launchId}`;
  }
  const vaultId = binding.vaultId === null ? "" : normalizeSuiAddress(binding.vaultId);
  if (!SUI_OBJECT_ID_PATTERN.test(vaultId)) throw new TypeError("A vault fee claim requires a vault.");
  if (kind === "claim_launch_lp_fees") return `${kind}:${requestId}:${launchId}:${vaultId}`;
  const legs = legToken(binding.legs);
  if (legs === null) throw new TypeError("A combined fee claim names the ledgers it takes.");
  return `${kind}:${requestId}:${launchId}:${vaultId}:${legs}`;
}

/** The launch (and vault, and ledgers) a launch claim's key binds, or null for a key of another shape. */
export function launchClaimBindingFromKey(kind: string, key: string, requestId: string): LaunchClaimBinding | null {
  const prefix = `${kind}:${requestId}:`;
  if (!key.startsWith(prefix)) return null;
  const [launchId, vaultId, legs, ...rest] = key.slice(prefix.length).split(":");
  if (rest.length > 0 || launchId === undefined || !SUI_OBJECT_ID_PATTERN.test(launchId)) return null;
  if (kind === "claim_launch_fees") return vaultId === undefined ? { launchId, vaultId: null, legs: ["curve"] } : null;
  if (vaultId === undefined || !SUI_OBJECT_ID_PATTERN.test(vaultId)) return null;
  if (kind === "claim_launch_lp_fees") return legs === undefined ? { launchId, vaultId, legs: ["vault"] } : null;
  if (kind === "claim_launch_all_fees") {
    const named = legs === undefined ? undefined : LEG_TOKENS[legs];
    return named ? { launchId, vaultId, legs: named } : null;
  }
  return null;
}
