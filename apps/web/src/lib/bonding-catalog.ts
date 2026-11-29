import type { BondingSort } from "@blast/core/modules/launchpad-discovery/bonding.ts";

export const BONDING_CATALOG_PAGE_SIZE = 12;

export function bondingCatalogPath(
  stage: "bonding" | "graduated",
  sort: BondingSort,
  search: string,
  cursor: string | null,
  limit = BONDING_CATALOG_PAGE_SIZE,
): string {
  const params = new URLSearchParams({ catalog: stage, sort, q: search, limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  return `/api/launchpad/discovery?${params}`;
}
