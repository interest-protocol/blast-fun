import type { SocialSaleMetadata } from "@blast/core/web/contracts/sales.ts";

/** The project's own links by name, in the order every page shows them. */
export const saleLinkRows = (metadata: SocialSaleMetadata | null) => [
  { label: "Website", url: metadata?.site },
  { label: "X", url: metadata?.x_handle && `https://x.com/${metadata.x_handle}` },
  { label: "Telegram", url: metadata?.telegram && `https://t.me/${metadata.telegram}` },
  { label: "Docs", url: metadata?.docs_url },
  { label: "Audit", url: metadata?.audit_url },
].flatMap(({ label, url }) => url ? [{ label, url }] : []);
