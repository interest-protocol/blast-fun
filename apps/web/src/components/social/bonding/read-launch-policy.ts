import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { defineBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { getLaunchConfig, getRuntimeConfig } from "@interest-protocol/blast-sdk/launchpad";
import { SuiGrpcClient } from "@mysten/sui/grpc";

/** Only a projection for live launches. A graduated pool can have its own policy. */
export async function readLaunchPolicy({ network, baseUrl, manifest }: SigningChainConfig) {
  const deployment = launchpadDeployment(defineBlastDeployment(manifest));
  const client = new SuiGrpcClient({ network, baseUrl, format: "text" });
  const [config, runtime] = await Promise.all([
    getLaunchConfig(client, deployment.launchConfig.objectId, deployment.originalPackageId),
    getRuntimeConfig(client, deployment.runtimeConfig.objectId, deployment.originalPackageId),
  ]);
  return {
    curve: { protocol_bps: String(runtime.protocolFeeShareBps) },
    lp: { quote_bps: String(config.protocolLpFees.quoteBps), meme_bps: String(config.protocolLpFees.memeBps) },
  };
}
