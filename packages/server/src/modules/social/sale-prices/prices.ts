import { MIST_PER_SUI } from "@mysten/sui/utils";

import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { PRESALE_FEE_DEFAULT_SUI } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchPostQuantumTerms } from "@blast/core/modules/social/contracts/launch.ts";
import type { CoinNameSettings, PromotionSettings } from "@blast/server/config/runtime-config.ts";

/**
 * The prices the admin website sets (`mission_control_sale_price`, 0229), all in
 * whole SUI. Without a row a product costs what the service's settings say
 * (`BLAST_PROMOTION_PRICE_SUI`, `LAUNCH_POST_QUANTUM_FEE_MIST`), a presale
 * `PRESALE_FEE_DEFAULT_SUI`, and launching a coin nothing; a coin name is not
 * sold. Whether anything else is on sale, and to whom, stays with those
 * settings: a price here never opens a closed sale.
 */
export const SALE_PRODUCTS = ["coin_name", "boost", "presale", "coin_launch", "post_quantum"] as const;
export type SaleProduct = (typeof SALE_PRODUCTS)[number];
export const SALE_PRICE_MAX = 100_000;
/** Launching a coin is the one thing that may be free. */
export const salePriceMin = (product: SaleProduct): number => (product === "coin_launch" ? 0 : 1);

/** `version` goes on every order bought at this price (`price_version`). */
export type SalePrice = Readonly<{ amount: number; version: string }>;

const versionOf = (revision: number) => `admin-${revision}`;

/** The admin website's price of one product, or null while it has set none. A name's price from when names cost USDC is none. */
export async function readSalePrice(db: ReadableDatabase, product: SaleProduct): Promise<SalePrice | null> {
  const { rows: [row] } = await db.read<{ amount: number; revision: number }>(
    "SELECT amount, revision FROM mission_control_sale_price WHERE product = $1 AND (product <> 'coin_name' OR currency = 'SUI')",
    [product],
  );
  return row ? { amount: row.amount, version: versionOf(row.revision) } : null;
}

/** Sets one product's price. The same price again changes nothing, so its version stays. */
export async function setSalePrice(
  prices: ModuleTransaction<"launchpad-sale-prices">,
  request: Readonly<{ product: SaleProduct; amount: number }>,
): Promise<Readonly<{ before: SalePrice | null; after: SalePrice }>> {
  await prices.read("SELECT pg_advisory_xact_lock(hashtext('mission_control_sale_price:' || $1))", [request.product]);
  const before = await readSalePrice(prices, request.product);
  if (before?.amount === request.amount) return { before, after: before };
  const { rows: [row] } = await prices.write<{ amount: number; revision: number }>(
    "mission_control_sale_price",
    `INSERT INTO mission_control_sale_price AS price (product, amount, currency) VALUES ($1, $2, 'SUI')
     ON CONFLICT (product) DO UPDATE SET amount = excluded.amount, currency = excluded.currency, revision = price.revision + 1, updated_at = now()
     RETURNING amount, revision`,
    [request.product, request.amount],
  );
  if (!row) throw new Error("The price wrote no row");
  return { before, after: { amount: row.amount, version: versionOf(row.revision) } };
}

export type CoinNameTerms = CoinNameSettings & Readonly<{ priceMist: bigint; priceVersion: string }>;

/** What a name is sold at, or null while the admin website has set no price in SUI: names have no other. */
export function coinNamesAt(settings: CoinNameSettings, price: SalePrice | null): CoinNameTerms | null {
  if (price === null) return null;
  return { ...settings, priceMist: BigInt(price.amount) * MIST_PER_SUI, priceVersion: price.version };
}

/** The same for a day's boost. Who may buy stays with the settings (`promotionsFor`). */
export function promotionsAt(settings: PromotionSettings, price: SalePrice | null): PromotionSettings {
  if (price === null) return settings;
  return { ...settings, priceMist: BigInt(price.amount) * MIST_PER_SUI, priceVersion: price.version };
}

/** What creating a presale costs. */
export function presaleFeeMistAt(price: SalePrice | null): bigint {
  return BigInt(price?.amount ?? PRESALE_FEE_DEFAULT_SUI) * MIST_PER_SUI;
}

/** What launching a coin costs. A post-quantum coin pays its own price instead (`postQuantumTermsAt`). */
export function launchFeeMistAt(price: SalePrice | null): bigint {
  return BigInt(price?.amount ?? 0) * MIST_PER_SUI;
}

/** What publishing a post-quantum coin costs: the admin website's price, or the settings' own while it has set none. */
export function postQuantumTermsAt(terms: LaunchPostQuantumTerms, price: SalePrice | null): LaunchPostQuantumTerms {
  return price === null ? terms : { ...terms, fee_mist: String(BigInt(price.amount) * MIST_PER_SUI) };
}
