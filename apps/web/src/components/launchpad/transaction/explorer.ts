import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { isLoopbackHostname } from "@blast/core/lib/loopback.ts";
import { explorerTransactionUrl as chosenExplorerUrl } from "@blast/core/lib/explorer.ts";
import type { SocialExplorer } from "@blast/core/modules/social/contracts/settings.ts";

/**
 * The explorer page of a completed transaction. On the production (mainnet)
 * deployment it opens on the explorer the viewer chose in Settings; a
 * non-production deployment keeps its configured explorer base
 * (`<base>/tx/<digest>`), since the chosen explorers link mainnet only. An
 * invalid base (on either) or digest yields no link rather than a guessed one. Plain
 * http is accepted only for a non-production explorer on a loopback host.
 */
export function explorerTransactionUrl(
  deployment: Pick<BlastDeployment, "environment" | "explorer">,
  digest: string,
  choice: SocialExplorer,
): string | null {
  if (!isValidTransactionDigest(digest)) return null;
  let base: URL;
  try {
    base = new URL(deployment.explorer.baseUrl);
  } catch {
    return null;
  }
  const secure = base.protocol === "https:";
  const localHttp =
    base.protocol === "http:" && deployment.environment === "non-production" && isLoopbackHostname(base.hostname);
  if ((!secure && !localHttp) || base.username || base.password || base.search || base.hash) return null;
  if (deployment.environment === "production") return chosenExplorerUrl(choice, digest);
  return `${base.origin}${base.pathname.replace(/\/+$/, "")}/tx/${digest}`;
}
