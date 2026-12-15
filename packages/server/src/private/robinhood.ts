import { bcs } from "@mysten/sui/bcs";
import { normalizeStructTag, toHex } from "@mysten/sui/utils";
import { parseLaunchId } from "@blast/core/lib/launchpad/launch-id.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { ROBINHOOD_PATH } from "@blast/core/modules/backend-api/private/coin-page-contracts.ts";
import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { funding, releasedCampaigns, TARGET, type CampaignBinding, type CampaignStatus } from "@blast/core/modules/robinhood/campaign.ts";
import { configuredLaunchReadChain } from "@blast/server/modules/launchpad-coin/chain.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { coinPageDependencies } from "@blast/server/modules/launchpad-coin/runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

const Campaign = bcs.struct("Campaign", {
  id: bcs.Address,
  vault: bcs.Address,
  funds: bcs.u64(),
  settlement: bcs.option(bcs.struct("Settlement", {
    token: bcs.byteVector(),
    pool: bcs.byteVector(),
    evidence: bcs.byteVector(),
  })),
});

function identifier(bytes: Uint8Array, length: number) {
  if (bytes.length !== length || !bytes.some(Boolean)) throw new Error("Invalid settlement");
  return "0x" + toHex(bytes);
}

export function decodeCampaign(binding: CampaignBinding, type: string, content: Uint8Array): CampaignStatus {
  const expected = binding.packageId + "::blast_robinhood::Campaign<" + binding.meme + "," + USDC_COIN_TYPE + ">";
  if (normalizeStructTag(type) !== normalizeStructTag(expected)) throw new Error("Wrong campaign type");
  const data = Campaign.parse(content);
  if (data.id !== binding.campaignId || data.vault !== binding.vaultId ||
      !Buffer.from(Campaign.serialize(data).toBytes()).equals(content)) throw new Error("Invalid campaign object");
  if (data.settlement) {
    const token = identifier(data.settlement.token, 20);
    const pool = identifier(data.settlement.pool, 20);
    if (data.funds !== "0" || token === pool) throw new Error("Invalid settlement");
    return { state: "settled", raised: String(TARGET), token, pool, evidence: identifier(data.settlement.evidence, 32) };
  }
  return { state: funding(BigInt(data.funds)).funded ? "funded" : "funding", raised: data.funds };
}

async function readBoundCampaign(binding: CampaignBinding): Promise<CampaignStatus> {
  const { readFresh } = await coinPageDependencies();
  const fresh = await readFresh(binding.launchId);
  if (fresh.status !== "read" || fresh.launch.lifecycle !== "Migrated" || !fresh.route.supported ||
      binding.meme !== fresh.launch.memeType) throw new Error("Unverified market");
  const chain = await configuredLaunchReadChain();
  if (!chain) throw new Error("No released deployment");
  const { object } = await chain.client.core.getObject({
    objectId: binding.campaignId, include: { content: true }, signal: AbortSignal.timeout(4_000),
  });
  if (object.owner.$kind !== "Shared" || object.objectId !== binding.campaignId) throw new Error("Unexpected ownership");
  return decodeCampaign(binding, object.type, object.content);
}

async function status(launchId: string): Promise<CampaignStatus | null> {
  // Unknown IDs must never create cache entries or trigger arbitrary RPC fan-out.
  const binding = releasedCampaigns.find((entry) => entry.launchId === launchId);
  if (!binding) return null;
  return publicReadCache("market")(
    "robinhood:" + binding.campaignId,
    () => readBoundCampaign(binding),
    5_000,
  );
}

export function robinhoodHandler(read = status) {
  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "private, no-store" };
    const id = parseLaunchId(routeSegments(ROBINHOOD_PATH, new URL(request.url).pathname)?.launchId ?? "");
    if (!id) return Response.json({ error: { code: "invalid_launch_id" } }, { status: 400, headers });
    try {
      const campaign = await read(id);
      if (!campaign) return Response.json({ error: { code: "ineligible_launch" } }, { status: 404, headers });
      return Response.json({ launchId: id, campaign }, { headers });
    } catch {
      return Response.json({ error: { code: "campaign_unavailable" } }, { status: 503, headers });
    }
  };
}

const read = robinhoodHandler();
export const ROBINHOOD_HANDLERS = {
  "launchpad.robinhood.read": (request) => read(request),
} satisfies PrivateHandlers;
