import { BLAST_DEPLOYMENTS, presaleDeployment, vaultDeployment } from "@interest-protocol/blast-sdk/deployments";
import { presaleVaultId } from "@interest-protocol/blast-sdk/presale";
import { decodeVaultObject } from "@interest-protocol/blast-sdk/vault";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { normalizeStructTag } from "@mysten/sui/utils";
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";

export async function saleVault(presaleId: string, coinType: string, quoteType: string) {
  const deployment = BLAST_DEPLOYMENTS.mainnet;
  if (!deployment) throw new Error("Missing mainnet deployment");
  const vault = vaultDeployment(deployment);
  const sale = presaleDeployment(deployment);
  const id = presaleVaultId(vault, sale, presaleId);
  const client = new SuiGrpcClient({ network: "mainnet", baseUrl: SUI_MAINNET_GRPC_URL, format: "text" });
  const { objects: [object] } = await client.core.getObjects({ objectIds: [id], include: { content: true } });
  if (!object || object instanceof Error || object.owner.$kind !== "Shared" || !object.content) throw new Error("Missing vault");
  const state = decodeVaultObject({
    objectId: object.objectId, initialSharedVersion: object.owner.Shared.initialSharedVersion,
    content: object.content, type: object.type,
  }, vault);
  if (state.objectId !== id || state.terms.origin !== presaleId ||
      normalizeStructTag(state.terms.packageWitness) !== normalizeStructTag(sale.originalPackageId + "::blast_presale_package::PackageWitness") ||
      normalizeStructTag(state.memeType) !== normalizeStructTag(coinType) || normalizeStructTag(state.quoteType) !== normalizeStructTag(quoteType)) {
    throw new Error("Unexpected vault");
  }
  const bps = (kind: "HolderRewards" | "Owner") => state.feeSplit.routes.find(route => route.destination.kind === kind)?.bps ?? BigInt(0);
  return { holders: bps("HolderRewards"), creator: bps("Owner"), rewardsMeme: state.rewardsMeme, rewardsQuote: state.rewardsQuote,
    ownerMeme: state.ownerMeme, ownerQuote: state.ownerQuote };
}
