import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";

export function canExpand(page: CoinPage, enabled: boolean) {
  return enabled &&
    page.confirmed && !page.conflict && page.availability.kind === "venue" &&
    page.fresh.status === "read" && page.fresh.launch.lifecycle === "Migrated" &&
    page.curve.state === "available" && Boolean(page.curve.data.launch.migration?.poolKey) &&
    page.curve.data.launch.coinType === page.fresh.launch.memeType;
}
