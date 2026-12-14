import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import { bcs, type BcsType } from "@mysten/sui/bcs";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";

import external from "./external-venues.mainnet.json" with { type: "json" };
import type { MarketEvent, Venue } from "./types.ts";

export const mainnet = getBlastDeployment("mainnet");
const blast = mainnet.packages.launchpad.originalPackageId;
export const pump = external.nativeSui.suipump.originalPackageId;
export const popular = external.nativeSui.popular.originalPackageId;
const origins = [blast, pump, popular];
if (
  external.chainIdentifier !== mainnet.chainIdentifier ||
  !origins.every(isSuiAddress) ||
  new Set(origins).size !== origins.length
)
  throw new Error("Invalid mainnet market deployment");

// Mainnet native-SUI layouts in blast-infra/src/external_launchpads.rs.
// Quote curves, bundle summaries and pool swaps are deliberately outside this feed's coverage.
const id = bcs.Address;
const amount = bcs.u64();
const pumpCreated = bcs.struct("CurveCreated", {
  id,
  creator: id,
  name: bcs.string(),
  symbol: bcs.string(),
  target: bcs.u8(),
  delay: bcs.u8(),
});
const trade = {
  id,
  trader: id,
  input: amount,
  output: amount,
  creator: amount,
  protocol: amount,
  airdrop: amount,
  lp: amount,
  referral: amount,
  referrer: bcs.option(id),
  reserve: amount,
  tokens: amount,
};
const purchased = bcs.struct("TokensPurchased", { ...trade, threshold: amount, refund: amount });
const sold = bcs.struct("TokensSold", trade);
const pumpMigration = bcs.struct("GraduatedToCetus", {
  id,
  pool: id,
  quote: bcs.string(),
  tick: bcs.u32(),
  joined: bcs.bool(),
  price: bcs.u128(),
  tokenFirst: bcs.bool(),
  quoteIn: amount,
  tokensIn: amount,
  burned: amount,
  locked: amount,
  proof: id,
});
const popularCreated = bcs.struct("Created", {
  id,
  creator: id,
  graduation: amount,
  window: amount,
  devSpend: amount,
  devTokens: amount,
  created: amount,
});
const traded = bcs.struct("Traded", {
  id,
  trader: id,
  buy: bcs.bool(),
  quote: amount,
  tokens: amount,
  fee: amount,
  rate: amount,
  referrer: bcs.option(id),
  x: amount,
  y: amount,
  timestamp: amount,
});
const popularMigration = bcs.struct("Graduated", {
  id,
  pool: id,
  vault: id,
  raised: amount,
  sui: amount,
  tokens: amount,
  creatorFee: amount,
  platformFee: amount,
  reward: amount,
  price: bcs.u128(),
  burned: amount,
  dust: amount,
});

type WireEvent = { venue: string; sender: string; type: string; bcs: string };
export type Metadata = {
  symbol?: string;
  creator?: string;
  coinType?: string;
  decimals?: number;
  target?: bigint;
  opening?: boolean;
  virtual?: bigint;
};
export type Observation = {
  venue: Venue;
  launchId: string;
  kind: MarketEvent["kind"];
  meta?: Metadata;
  wallet?: string;
  mist?: string;
  liquidityMist?: string;
  reserve?: bigint;
  settled?: boolean;
  bonded?: boolean;
};

function exact<I, T extends I>(schema: BcsType<T, I>, encoded: string): T {
  const bytes = Buffer.from(encoded, "base64");
  const value = schema.parse(bytes);
  if (!bytes.equals(schema.serialize(value).toBytes())) throw new Error("Noncanonical event");
  return value;
}

function readBlast({ type, bcs: bytes, sender }: WireEvent): Observation | undefined {
  const { name, typeParams } = parseStructTag(type);
  if (typeParams.length !== 2) throw new Error("Invalid Blast market event");
  const [coinType, quote] = typeParams.map(normalizeStructTag);
  if (quote !== SUI_COIN_TYPE || coinType === quote || !coinType || !COIN_TYPE.test(coinType))
    return;
  const meta = { coinType, symbol: parseStructTag(coinType).name };
  const venue = "blast";
  switch (name) {
    case "LaunchCreated": {
      const value = exact(launchpadEventBcs.LaunchCreated, bytes);
      return {
        venue,
        launchId: value.launch_id,
        kind: "created",
        meta: {
          ...meta,
          opening: value.opening_round_ms > 0n,
          target: value.graduation_target,
          virtual: value.virtual_quote,
        },
      };
    }
    case "LaunchShared":
      return {
        venue,
        launchId: exact(launchpadEventBcs.LaunchShared, bytes).launch_id,
        kind: "open",
        meta,
      };
    case "OpeningRoundSettled":
      return {
        venue,
        launchId: exact(launchpadEventBcs.OpeningRoundSettled, bytes).launch_id,
        kind: "open",
        meta,
        settled: true,
      };
    case "Migrated":
      return {
        venue,
        launchId: exact(launchpadEventBcs.Migrated, bytes).launch_id,
        kind: "migrated",
        meta,
      };
    case "Bought": {
      const value = exact(launchpadEventBcs.Bought, bytes);
      return {
        venue,
        launchId: value.launch_id,
        kind: "buy",
        wallet: sender,
        meta,
        mist: String(value.quote_in),
        liquidityMist: String(value.real_quote_reserve),
        reserve: value.meme_reserve,
      };
    }
    case "Sold": {
      const value = exact(launchpadEventBcs.Sold, bytes);
      const net = value.quote_out_gross - value.protocol_quote_fee - value.creator_quote_fee;
      if (net < 0n) throw new Error("Invalid sale");
      return {
        venue,
        launchId: value.launch_id,
        kind: "sell",
        wallet: sender,
        meta,
        mist: String(net),
        liquidityMist: String(value.real_quote_reserve),
        reserve: value.meme_reserve,
      };
    }
  }
}

// Bind each venue to its defining package before decoding any Move event.
// The signed venue label alone does not establish a type's origin.
const externalVenues = new Map([
  ["suipump", { prefix: pump + "::", decode: readPump }],
  ["popular", { prefix: popular + "::", decode: readPopular }],
]);

export function observe(event: WireEvent): Observation | undefined {
  const { venue, type, bcs: bytes } = event;
  if (venue === "blast" && type.startsWith(blast + "::events::")) return readBlast(event);
  const source = externalVenues.get(venue);
  if (!source || !type.startsWith(source.prefix)) return;
  return source.decode(type.slice(source.prefix.length), bytes);
}

function readPump(type: string, bytes: string): Observation | undefined {
  const venue = "suipump";
  if (type === "curve::CurveCreated") {
    const value = exact(pumpCreated, bytes);
    return {
      venue,
      launchId: value.id,
      kind: "created",
      meta: {
        creator: value.creator,
        ...(/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(value.symbol) ? { symbol: value.symbol } : {}),
      },
    };
  }
  if (type === "curve::GraduatedToCetus") {
    return { venue, launchId: exact(pumpMigration, bytes).id, kind: "migrated" };
  }
  if (type === "curve::TokensPurchased") {
    const value = exact(purchased, bytes);
    return {
      venue,
      launchId: value.id,
      kind: "buy",
      wallet: value.trader,
      mist: value.input,
      liquidityMist: value.reserve,
      bonded: BigInt(value.threshold) > 0n && BigInt(value.reserve) >= BigInt(value.threshold),
    };
  }
  if (type === "curve::TokensSold") {
    const value = exact(sold, bytes);
    return {
      venue,
      launchId: value.id,
      kind: "sell",
      wallet: value.trader,
      mist: value.output,
      liquidityMist: value.reserve,
    };
  }
}

function readPopular(type: string, bytes: string): Observation | undefined {
  const venue = "popular";
  if (type === "curve::Created") {
    const value = exact(popularCreated, bytes);
    return { venue, launchId: value.id, kind: "created", meta: { creator: value.creator } };
  }
  if (type === "curve::Traded") {
    const value = exact(traded, bytes);
    return {
      venue,
      launchId: value.id,
      kind: value.buy ? "buy" : "sell",
      wallet: value.trader,
      mist: value.quote,
    };
  }
  if (type === "graduation::Graduated") {
    return { venue, launchId: exact(popularMigration, bytes).id, kind: "migrated" };
  }
}
