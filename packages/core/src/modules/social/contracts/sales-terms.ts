// What a page needs of `sales.ts` without building its checks: names, paths, limits and plain figures.

const SOCIAL_SALES_PATH = "/api/social/sales";
export const SOCIAL_SALE_METADATA_READ_ROUTE = "GET /api/social/sales/{presale_id}/metadata";
export const SOCIAL_SALE_METADATA_ROUTE = "PUT /api/social/sales/{presale_id}/metadata";
export const SOCIAL_SALE_COVER_UPLOAD_ROUTE = "POST /api/social/sales/{presale_id}/cover";
export const SOCIAL_SALE_COVER_DELETE_ROUTE = "DELETE /api/social/sales/{presale_id}/cover";

/** `/api/social/sales/{presale_id}/metadata`. */
export function socialSaleMetadataPath(presaleId: string): string {
  return `${SOCIAL_SALES_PATH}/${encodeURIComponent(presaleId)}/metadata`;
}

/** `/api/social/sales/{presale_id}/cover`. */
export function socialSaleCoverPath(presaleId: string): string {
  return `${SOCIAL_SALES_PATH}/${encodeURIComponent(presaleId)}/cover`;
}

/** The longest tagline, in Unicode code points. */
export const SALE_TAGLINE_MAX = 120;
/** The longest stored link. */
export const SALE_LINK_MAX = 512;
/** X handles: 1 to 15 of `[A-Za-z0-9_]`. */
export const SALE_X_HANDLE_MAX = 15;
/** Telegram names: 5 to 32 of `[A-Za-z0-9_]`. */
export const SALE_TELEGRAM_MIN = 5;
export const SALE_TELEGRAM_MAX = 32;

/** The six fields a creator writes (the request's whole vocabulary: no term is one of them). */
export const SALE_METADATA_FIELDS = ["tagline", "site", "x_handle", "telegram", "docs_url", "audit_url"] as const;
export type SaleMetadataField = (typeof SALE_METADATA_FIELDS)[number];
/** The three link fields stored as URLs. */
export const SALE_LINK_FIELDS = ["site", "docs_url", "audit_url"] as const satisfies readonly SaleMetadataField[];
export type SaleLinkField = (typeof SALE_LINK_FIELDS)[number];

export const SALE_COVER_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
/** The largest cover upload (the gate's `Use an image under 4 MB`). */
export const SALE_COVER_MAX_BYTES = 4_000_000;
/** The stored cover: a 3:1 WebP. */
export const SALE_COVER_WIDTH = 1_536;
export const SALE_COVER_HEIGHT = 512;
/** The multipart field that carries the cover file. */
export const SALE_COVER_FIELD = "cover";
export const SALE_COVER_REJECTIONS = ["type", "undecodable", "animated", "dimensions"] as const;
export type SaleCoverRejection = (typeof SALE_COVER_REJECTIONS)[number];

/** The size, in pixels after its EXIF orientation, of the image a cover was made from. */
export type SaleCoverSource = Readonly<{ width: number; height: number }>;

/**
 * A stored cover: the 3:1 WebP's URL and size, and the size of the upload it
 * came from (`source`). The server always sends `source`: null for a cover
 * stored before uploads were measured (0137). It is optional only so a page
 * rendered from an older response still reads.
 */
export type SocialSaleCover = Readonly<{ url: string; width: number; height: number; source?: SaleCoverSource | null }>;
