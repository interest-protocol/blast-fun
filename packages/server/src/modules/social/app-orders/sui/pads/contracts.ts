import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { newestAppContracts, type AppPad } from "@blast/core/modules/sponsor/app-contracts.ts";

type Shared = Readonly<{ objectId: string; initialSharedVersion: string }>;

/**
 * One kind of curve on another launchpad, and the version of its contract that this code was written against. A launchpad
 * can publish a new version at any time: `upgradeCap` then names another package. Buying stops until it was read, unless
 * trades follow upgrades (`curve.ts`).
 */
export type PadKind = Readonly<{
  pad: AppPad;
  /** The curve object's type without its coins: it names the package that first defined it, not the one to call. */
  type: string;
  /** Whether the type names the coin the curve takes after the coin it sells. */
  namesQuote: boolean;
  /** The package and module to call. */
  packageId: string;
  module: string;
  upgradeCap: string;
}> & (
  | Readonly<{ pad: "popular"; shared: Readonly<Record<"config" | "treasury" | "referrals", Shared>> }>
  | Readonly<{ pad: "suipump"; prices: Shared; versions: readonly string[] }>
);

/** The newest list of the app names every contract we trade on, so the two can't differ. */
const LAUNCHPADS = newestAppContracts().sui.launchpads!;

/** A fixed shared object by its place in the launchpad's buy calls. */
function sharedOf(pad: AppPad, contract: string, name: string): Shared {
  const buy = LAUNCHPADS.find((launchpad) => launchpad.pad === pad)?.trade.find(({ target }) => target === `${contract}::buy`);
  const { object, shared_since: since } = buy?.arguments.find((argument) => argument.name === name) ?? {};
  if (!object || since === undefined) throw new Error(`The app's list has no ${name} for ${contract}.`);
  return { objectId: object, initialSharedVersion: String(since) };
}

export const PAD_KINDS: readonly PadKind[] = LAUNCHPADS.flatMap(({ pad, contracts }) => contracts.map(({ package: packageId, module, upgrade_cap: upgradeCap, curve }): PadKind => {
  const contract = `${packageId}::${module}`;
  const kind = { type: `${curve.defined_in}::${module}::${curve.name}`, namesQuote: curve.names_quote, packageId, module, upgradeCap };
  return pad === "popular"
    ? { ...kind, pad, shared: { config: sharedOf(pad, contract, "config"), treasury: sharedOf(pad, contract, "treasury"), referrals: sharedOf(pad, contract, "referrals") } }
    : { ...kind, pad, prices: sharedOf(pad, contract, "prices"), versions: curve.versions ?? [] };
}));

/** The kind of a curve object by its type, with its coins. Null for a kind or a paying coin that we don't trade. */
export function padKind(objectType: string): Readonly<{ kind: PadKind; coinType: string; quoteType: string }> | null {
  const type = normalizeStructTag(objectType);
  const kind = PAD_KINDS.find((known) => type.startsWith(`${known.type}<`));
  if (!kind) return null;
  const [coinType, quoteType = SUI_COIN_TYPE, ...more] = type.slice(kind.type.length + 1, -1).split(/,\s*/);
  if (!coinType || more.length > 0 || (kind.namesQuote ? quoteType !== USDC_COIN_TYPE : quoteType !== SUI_COIN_TYPE)) return null;
  return { kind, coinType, quoteType };
}

export const sameId = (one: string, other: string): boolean => normalizeSuiAddress(one) === normalizeSuiAddress(other);
