import {
  decodeLaunchObject,
  formatPrice,
  memeAtomicSupply,
} from "@interest-protocol/blast-sdk/launchpad";
import { GrpcTypes, SuiGrpcClient } from "@mysten/sui/grpc";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";

import { mainnet, popular, pump, type Metadata, type Observation } from "./source-codec.ts";
import type { MarketEvent } from "./types.ts";

export type Row = Observation & Pick<MarketEvent, "id" | "at" | "checkpoint">;

// Only immutable metadata may be read at a later checkpoint. Never substitute
// a later balance, lifecycle or spot price for the event-time observation.
async function hydrate(client: SuiGrpcClient, row: Row): Promise<Metadata | undefined> {
  const { headers, response } = await client.ledgerService.getObject({
    objectId: row.launchId,
    readMask: {
      paths: ["object_id", "object_type", "owner", ...(row.venue === "blast" ? ["contents"] : [])],
    },
  });
  const object = response.object;
  if (
    headers["x-sui-chain-id"] !== mainnet.chainIdentifier ||
    object?.objectId !== row.launchId ||
    !object.objectType ||
    object.owner?.kind !== GrpcTypes.Owner_OwnerKind.SHARED ||
    !object.owner.version
  )
    return;
  if (row.venue !== "blast") {
    const origin = row.venue === "suipump" ? pump : popular;
    const type = normalizeStructTag(object.objectType);
    const coinType = type.slice(type.indexOf("<") + 1, -1);
    if (
      type !== origin + "::curve::Curve<" + coinType + ">" ||
      !COIN_TYPE.test(coinType) ||
      coinType === SUI_COIN_TYPE
    )
      return;
    return { coinType, symbol: parseStructTag(coinType).name };
  }
  if (!object.contents?.value) return;
  const launch = decodeLaunchObject(
    {
      objectId: row.launchId,
      initialSharedVersion: String(object.owner.version),
      mutable: true,
      type: object.objectType,
      content: object.contents.value,
    },
    mainnet.packages.launchpad.originalPackageId,
  );
  if (launch.quoteType !== SUI_COIN_TYPE || launch.memeType !== row.meta?.coinType) return;
  const creator = launch.creatorRecipient;
  for (let decimals = 0; decimals <= 10; decimals++) {
    if (memeAtomicSupply(decimals) === launch.atomicSupply) {
      return {
        decimals,
        virtual: launch.virtualQuote,
        target: launch.graduationTarget,
        opening: launch.openingRoundMs > 0n,
        ...(creator?.kind === "address" ? { creator: creator.address } : {}),
      };
    }
  }
}

function project(row: Row, meta: Metadata): MarketEvent[] {
  const { venue, launchId, id, at, checkpoint, kind, wallet, mist, liquidityMist, reserve } = row;
  const { coinType, creator, decimals, virtual, target } = meta;
  // Popular omits a symbol. An ID fragment cannot equal a ticker.
  const symbol = meta.symbol ?? launchId.slice(0, 8) + "…" + launchId.slice(-4);
  const base = {
    id,
    venue,
    launchId,
    at,
    checkpoint,
    symbol,
    ...(coinType ? { coinType } : {}),
    ...(creator ? { creator } : {}),
  };
  if (kind === "open") {
    if (!row.settled && meta.opening !== false) return [];
    return [{ ...base, kind }];
  }
  if (kind !== "buy" && kind !== "sell") return [{ ...base, kind }];
  const event: MarketEvent = {
    ...base,
    kind,
    mist,
    ...(wallet ? { wallet } : {}),
    ...(liquidityMist ? { liquidityMist } : {}),
  };
  if (reserve && liquidityMist && virtual !== undefined && decimals !== undefined) {
    event.price = formatPrice({
      numerator: (virtual + BigInt(liquidityMist)) * 10n ** BigInt(decimals),
      denominator: reserve * 1_000_000_000n,
    });
  }
  if (
    kind === "buy" &&
    (row.bonded || (target && liquidityMist && BigInt(liquidityMist) >= target))
  ) {
    return [event, { ...base, id: id + ":bonded", kind: "bonded" }];
  }
  return [event];
}

function resolved(row: Row, cached?: Metadata) {
  return row.venue === "blast" ? cached?.decimals !== undefined : !!cached?.coinType;
}

export function createProjection(baseUrl?: string) {
  const client = baseUrl
    ? new SuiGrpcClient({ network: "mainnet", baseUrl, format: "text", fetch: boundedFetch(750) })
    : undefined;
  const cache = new Map<string, Metadata>();
  const key = (row: Row) => row.venue + ":" + row.launchId;

  function remember(k: string, meta: Metadata) {
    cache.delete(k);
    cache.set(k, meta);
    if (cache.size > 4096) cache.delete(cache.keys().next().value!);
  }

  function startLookups(rows: Row[]) {
    const lookups = new Map<string, Promise<Metadata | undefined>>();
    if (!client) return lookups;
    for (const row of rows) {
      if (lookups.size >= 8) break;
      const k = key(row);
      if (lookups.has(k) || resolved(row, cache.get(k))) continue;
      lookups.set(
        k,
        hydrate(client, row).catch(() => undefined),
      );
    }
    return lookups;
  }

  return async function projectCheckpoint(rows: Row[]) {
    const lookups = startLookups(rows);
    await Promise.all(lookups.values());
    const events: MarketEvent[] = [];
    let complete = true;
    const suppressOpen = new Set<string>();
    for (const row of rows) {
      const k = key(row);
      const meta = { ...cache.get(k), ...row.meta, ...(await lookups.get(k)) };
      remember(k, meta);
      // Check the merged evidence, including cache hits. A skipped or failed
      // lookup may still leave useful trades, but cannot prove a full window.
      if (!resolved(row, meta)) complete = false;
      // A settled pot may already have reached the bonding target. Never
      // infer ordinary trading opened when that comparison was unavailable.
      if (row.venue === "blast" && row.kind === "buy" && meta.target === undefined)
        suppressOpen.add(k);
      if (row.kind === "open" && suppressOpen.has(k)) continue;
      for (const event of project(row, meta)) {
        if (event.kind === "bonded") suppressOpen.add(k);
        events.push(event);
      }
    }
    return { events, complete };
  };
}
