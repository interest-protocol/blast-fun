import { isTestMarket } from "@blast/core/modules/social/read-model/test-markets.ts";
import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import {
  decodeLaunchObject, memeAtomicSupply, previewBuy, previewSell, type BuyPreview, type LaunchState, type SellPreview,
} from "@interest-protocol/blast-sdk/launchpad";
import { GrpcTypes, SuiGrpcClient } from "@mysten/sui/grpc";
import { parseStructTag, SUI_DECIMALS } from "@mysten/sui/utils";
import { z } from "zod";

import { minimumOut } from "@blast/core/lib/bps.ts";
import { exactDecimal, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { parseLaunchId } from "@blast/core/lib/launchpad/launch-id.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";

export type Market = Readonly<{
  launchId: string;
  symbol: string;
  coinType: string;
  lifecycle: LaunchState["lifecycle"];
  decimals: number;
  checkpoint: string;
  asOf: string;
  launch: LaunchState;
}>;

export type Quote = Readonly<{ input: string; output: string; minimum: string; fee: string }>;

class TelegramMarketError extends Error {
  override readonly name = "TelegramMarketError";
}

const deployment = getBlastDeployment("mainnet");
const observation = z.object({
  "x-sui-chain-id": z.literal(deployment.chainIdentifier),
  "x-sui-checkpoint-height": z.string().regex(/^[1-9]\d{0,19}$/),
  "x-sui-timestamp": z.iso.datetime(),
});

function fresh(asOf: string) {
  return Math.abs(Date.now() - Date.parse(asOf)) <= 15_000;
}

// Same canonical billion-token supply as the web curve adapter. Stop before u64 overflow.
function decimalsOf(supply: bigint) {
  for (let decimals = 0; decimals <= 10; decimals++) {
    if (memeAtomicSupply(decimals) === supply) return decimals;
  }
  throw new TelegramMarketError();
}

async function readMarket(client: SuiGrpcClient, launchId: string): Promise<Market> {
  // Core.getObject drops the checkpoint headers. Fetch both the bytes and provenance in one read.
  const { headers, response } = await client.ledgerService.getObject({
    objectId: launchId,
    readMask: { paths: ["object_id", "owner", "object_type", "contents"] },
  });
  const meta = observation.safeParse(headers);
  const object = response.object;
  if (!meta.success || !fresh(meta.data["x-sui-timestamp"]) ||
      object?.objectId !== launchId || object.owner?.kind !== GrpcTypes.Owner_OwnerKind.SHARED ||
      !object.owner.version || !object.objectType || !object.contents?.value) throw new TelegramMarketError();

  const launch = decodeLaunchObject({
    objectId: launchId,
    initialSharedVersion: object.owner.version.toString(),
    mutable: true,
    type: object.objectType,
    content: object.contents.value,
  }, deployment.packages.launchpad.originalPackageId);
  if (isTestMarket(launch.memeType) || launch.quoteType !== SUI_COIN_TYPE || !COIN_TYPE.test(launch.memeType) ||
      launch.memeType === SUI_COIN_TYPE || launch.publicStartMs === null) throw new TelegramMarketError();
  return {
    launchId,
    symbol: parseStructTag(launch.memeType).name,
    coinType: launch.memeType,
    lifecycle: launch.lifecycle,
    decimals: decimalsOf(launch.atomicSupply),
    checkpoint: meta.data["x-sui-checkpoint-height"],
    asOf: meta.data["x-sui-timestamp"],
    launch,
  };
}

function feeText({ decimals, symbol }: Market, preview: BuyPreview | SellPreview) {
  const tokens = (n: bigint) => exactText({ n, scale: decimals }) + " " + symbol;
  const fees = [];
  if (preview.quoteFee) fees.push(exactText({ n: preview.quoteFee, scale: SUI_DECIMALS }) + " SUI");
  if (preview.memeFee) fees.push(tokens(preview.memeFee));
  if (!fees.length) fees.push("0 SUI");
  if ("pendingBurnDelta" in preview && preview.pendingBurnDelta) fees.push(tokens(preview.pendingBurnDelta) + " burned");
  return fees.join(" + ");
}

function quote(market: Market, side: "buy" | "sell", amount: string): Quote {
  const { launch, decimals } = market;
  if (!fresh(market.asOf) || launch.lifecycle !== "Live" || launch.quoteType !== SUI_COIN_TYPE ||
      (side !== "buy" && side !== "sell") || amount.length > 32) throw new TelegramMarketError();

  const inputScale = side === "buy" ? SUI_DECIMALS : decimals;
  const scale = side === "buy" ? decimals : SUI_DECIMALS;
  const value = exactDecimal(amount.startsWith(".") ? "0" + amount : amount);
  if (!value || !value.n || value.scale > inputScale) throw new TelegramMarketError();
  const atoms = unitsAt(value, inputScale, "floor");

  try {
    const preview = side === "buy" ? previewBuy(launch, atoms) : previewSell(launch, atoms, launch.sellBurnBps);
    // The compact quote has no refund line. Never present a capped buy as fully spent.
    if ("quoteRefund" in preview && preview.quoteRefund > 0n) throw new TelegramMarketError();
    const output = "memeOutNet" in preview ? preview.memeOutNet : preview.quoteOutNet;
    if (output <= 0n) throw new TelegramMarketError();
    return {
      input: exactText(value),
      output: exactText({ n: output, scale }),
      minimum: exactText({ n: minimumOut(output, 100n), scale }),
      fee: feeText(market, preview),
    };
  } catch {
    // Includes dust, insufficient real reserves and out-of-range u64s.
    throw new TelegramMarketError();
  }
}

export function createBlastMarket(baseUrl: string) {
  const client = new SuiGrpcClient({ network: "mainnet", baseUrl, format: "text", fetch: boundedFetch(4_000) });
  const pending = new Map<string, Promise<Market>>();
  async function read(launchId: string): Promise<Market> {
    if (!parseLaunchId(launchId)) throw new TelegramMarketError();
    const current = pending.get(launchId);
    if (current) return current;
    const request = readMarket(client, launchId)
      .catch(() => { throw new TelegramMarketError(); })
      .finally(() => pending.delete(launchId));
    pending.set(launchId, request);
    return request;
  }
  return { read, quote };
}
