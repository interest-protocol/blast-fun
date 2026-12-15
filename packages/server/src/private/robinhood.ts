import { bcs } from "@mysten/sui/bcs";
import { deriveObjectID, normalizeStructTag, toHex } from "@mysten/sui/utils";
import { parseLaunchId } from "@blast/core/lib/launchpad/launch-id.ts";
import { ROBINHOOD_PATH } from "@blast/core/modules/backend-api/private/coin-page-contracts.ts";
import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { campaignTermsKey, funding, releasedCampaigns, type CampaignBinding, type CampaignStatus } from "@blast/core/modules/robinhood/campaign.ts";
import { configuredLaunchReadChain } from "@blast/server/modules/launchpad-coin/chain.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { coinPageDependencies } from "@blast/server/modules/launchpad-coin/runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

const Campaign = bcs.struct("Campaign", {
  id: bcs.Address,
  vault: bcs.Address,
  terms: bcs.struct("Terms", {
    chain: bcs.u16(),
    quoteToken: bcs.Address,
    minimum: bcs.u64(),
    liquidity: bcs.u64(),
    trading: bcs.u64(),
    serviceFee: bcs.u64(),
    worker: bcs.Address,
    verifier: bcs.Address,
    treasury: bcs.Address,
  }),
  funds: bcs.u64(),
  state: bcs.enum("State", {
    Funding: null,
    Dispatched: null,
    Settled: bcs.struct("Settled", { token: bcs.Address, pool: bcs.Address, evidence: bcs.byteVector() }),
  }),
});

function evmAddress(universal: string) {
  if (!/^0x0{24}[0-9a-f]{40}$/.test(universal) || BigInt(universal) === 0n) throw new Error("Invalid EVM address");
  return "0x" + universal.slice(-40);
}

export function decodeCampaign(binding: CampaignBinding, type: string, content: Uint8Array): CampaignStatus {
  const expected = binding.packageId + "::blast_expansion::Campaign<" + binding.meme + "," + binding.payment.type + ">";
  if (normalizeStructTag(type) !== normalizeStructTag(expected)) throw new Error("Wrong campaign type");
  const key = binding.packageId + "::blast_expansion::CampaignKey<" + binding.meme + ">";
  const derived = deriveObjectID(binding.registryId, key, bcs.u16().serialize(72).toBytes());
  if (binding.campaignId !== derived) throw new Error("Campaign registry mismatch");
  const data = Campaign.parse(content);
  if (data.id !== binding.campaignId || data.vault !== binding.vaultId ||
      !Buffer.from(Campaign.serialize(data).toBytes()).equals(content)) throw new Error("Invalid campaign object");
  const { terms, state, funds } = data;
  const { budget } = binding;
  const recipients = [terms.worker, terms.verifier, terms.treasury];
  if (terms.chain !== 72 || evmAddress(terms.quoteToken) !== binding.quoteToken ||
      terms.worker !== binding.worker || terms.verifier !== binding.verifier || terms.treasury !== binding.treasury ||
      new Set(recipients).size !== 3 || recipients.some((recipient) => BigInt(recipient) === 0n) ||
      BigInt(terms.minimum) !== budget.minimum || BigInt(terms.liquidity) !== budget.liquidity ||
      BigInt(terms.trading) !== budget.trading || BigInt(terms.serviceFee) !== budget.serviceFee) {
    throw new Error("Campaign terms differ from release");
  }
  const progress = funding(budget, BigInt(funds));
  const raised = String(progress.target);
  if (state.$kind === "Funding") return { state: progress.funded ? "funded" : "funding", raised: funds };
  if (state.$kind === "Dispatched") {
    if (BigInt(funds) !== budget.serviceFee) throw new Error("Incorrect retained fee");
    return { state: "dispatched", raised };
  }
  const token = evmAddress(state.Settled.token);
  const pool = evmAddress(state.Settled.pool);
  const evidence = state.Settled.evidence;
  if (funds !== "0" || token === pool || token === binding.quoteToken || pool === binding.quoteToken ||
      evidence.length !== 32 || !evidence.some(Boolean)) throw new Error("Invalid settlement");
  return { state: "settled", raised, token, pool, evidence: "0x" + toHex(evidence) };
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

async function status(launchId: string) {
  // Unknown IDs must never create cache entries or trigger arbitrary RPC fan-out.
  const binding = releasedCampaigns.find((entry) => entry.launchId === launchId);
  if (!binding) return null;
  const campaign = await publicReadCache("market")(
    "robinhood:" + binding.campaignId,
    () => readBoundCampaign(binding),
    5_000,
  );
  return { campaignId: binding.campaignId, termsKey: campaignTermsKey(binding), campaign };
}

export function robinhoodHandler(read = status) {
  return async (request: Request): Promise<Response> => {
    const headers = { "Cache-Control": "private, no-store" };
    const id = parseLaunchId(routeSegments(ROBINHOOD_PATH, new URL(request.url).pathname)?.launchId ?? "");
    if (!id) return Response.json({ error: { code: "invalid_launch_id" } }, { status: 400, headers });
    try {
      const result = await read(id);
      if (!result) return Response.json({ error: { code: "ineligible_launch" } }, { status: 404, headers });
      return Response.json({ launchId: id, campaignId: result.campaignId, termsKey: result.termsKey, campaign: result.campaign }, { headers });
    } catch {
      return Response.json({ error: { code: "campaign_unavailable" } }, { status: 503, headers });
    }
  };
}

const read = robinhoodHandler();
export const ROBINHOOD_HANDLERS = {
  "launchpad.robinhood.read": (request) => read(request),
} satisfies PrivateHandlers;
