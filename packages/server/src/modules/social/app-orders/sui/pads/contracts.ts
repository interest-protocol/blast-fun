import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { AppPad } from "@blast/core/modules/sponsor/app-contracts.ts";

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
  | Readonly<{ pad: "popular" }>
  | Readonly<{ pad: "suipump"; prices: Shared; versions: readonly string[] }>
);

/** Both launchpads' contracts on mainnet: protocol addresses, as `app-contracts/2.json` lists them for the app. */
const LAUNCHPADS = {
  popular: {
    packageId: "0x22dc1de10501589a17aebb98fc2e4f309b85a4e5de328e0d8447d09da5160e1f",
    upgradeCap: "0x875c36e46408bbb55127635773ceab5999ebe6d7175f021f3ec44b92cfed68ae",
    shared: {
      config: { objectId: "0xc5ebd57da4387a39b5af7cd149242d437c0d195471b4e0534c08d868e77e7015", initialSharedVersion: "1" },
      treasury: { objectId: "0x1468a17bb12c64ac7254d46c8b67a2cb77dca087ef14e49e9fafb93c53f756b8", initialSharedVersion: "1" },
      referrals: { objectId: "0x7c1f7b197496e639431852f4cef3a20c66c1cf52787c0ed064fee38afaba46ab", initialSharedVersion: "1" },
    },
    curves: [
      { type: "0x918d32f8a0b349584e96113ec425708374161d4798f8c28d63362602831b33ef::curve::Curve", namesQuote: false, module: "curve" },
      { type: "0xfe9f27187eff1c0d1bb236166df360d0c12be4c0bd99d40ce1d3a51771cbe428::qcurve::QCurve", namesQuote: true, module: "qcurve" },
    ],
  },
  suipump: [
    {
      type: "0x7b4163d17ce18b386ee50929ba48fa0a2ecb60304df4b07e26835aa18617cda2::bonding_curve::Curve",
      packageId: "0x29ee0307487a8ac89f613fbf34846b5fb474d6ff5ed71a62f7aba6db12fafd28", module: "bonding_curve", versions: ["1", "2"],
      upgradeCap: "0x699c2a75919e69927ca544eb62c1edf11020efeb4ab25fa61612f30d8243df98",
      prices: { objectId: "0xbc65b661e413cc59e06f44d9170a23dc30481cf7c9751ddbc6dc9552f09364ed", initialSharedVersion: "966926051" },
    },
    {
      type: "0xb205fea41ccedac051bc66498e6ca68cb802c4a6ea06da12e524bed09c80d9b0::bonding_curve::Curve",
      packageId: "0x80a6da2ecbdec7d1475a6b365b7b4776aa18113fbfe17b93fa257f69957bb9a6", module: "bonding_curve", versions: ["1", "2", "3"],
      upgradeCap: "0x635cb6b35891c23119328fb3d094f0131b738a0f025ce4a7751d4c533d818698",
      prices: { objectId: "0xaebff66fd224e4fefae2426b5cdb30c6e5c488dce5ec34a730246e8b91d44ff9", initialSharedVersion: "974716582" },
    },
    {
      type: "0x96a8523e464fdb6c1bb267404621cf47fcd3234d168b724b660995a420b439e3::curve::Curve",
      packageId: "0xe8743d7489cea4ec0397878c0a34d7836796c8d8e11a968e8ff076773588ba39", module: "curve", versions: ["3"],
      upgradeCap: "0x13b59671fa12f528a233485a25dca7221f4dcea500377e7aaa389620a3a7c5cf",
      prices: { objectId: "0xb3e2b3afaad92555a62b26559ab5ff69ee295fa618fdc1971d37f96dce51ddfc", initialSharedVersion: "1062525469" },
    },
  ],
} as const;

export const POPULAR_SHARED = LAUNCHPADS.popular.shared;

const popularKind = (curve: (typeof LAUNCHPADS.popular.curves)[number]): PadKind =>
  ({ ...curve, pad: "popular", packageId: LAUNCHPADS.popular.packageId, upgradeCap: LAUNCHPADS.popular.upgradeCap });
const suipumpKind = (family: (typeof LAUNCHPADS.suipump)[number]): PadKind => ({ ...family, pad: "suipump", namesQuote: false });
export const PAD_KINDS: readonly PadKind[] = [...LAUNCHPADS.popular.curves.map(popularKind), ...LAUNCHPADS.suipump.map(suipumpKind)];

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
