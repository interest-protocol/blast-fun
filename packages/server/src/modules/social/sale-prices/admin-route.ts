import type { Pool } from "pg";
import { z } from "zod";

import { publicJson } from "@blast/core/lib/http-errors.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { PRESALE_FEE_DEFAULT_SUI } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchPostQuantumTerms } from "@blast/core/modules/social/contracts/launch.ts";
import { runtimeConfig, type RuntimeConfig } from "@blast/server/config/runtime-config.ts";
import { ADMIN_CONSOLE_OPERATOR } from "@blast/server/modules/mission-control/operator/auth.ts";
import { appendSocialOperatorLog } from "@blast/server/modules/social/operator/framework.ts";
import { readSalePrice, SALE_PRICE_MAX, SALE_PRODUCTS, salePriceMin, setSalePrice, type SaleProduct } from "./prices.ts";

/**
 * The admin website's prices (Jose 2026-12-22): what a coin name, a boost, a
 * presale, launching a coin and a post-quantum coin cost, all in SUI.
 *
 *   GET                              today's price of each, how long it lasts, whether it is on sale, and its last changes
 *   POST {product, amount, currency, reason}   sets one price for the next buyers
 *
 * An order already made keeps its own price, and a buyer whose screen shows the
 * old one is told that the price changed. Neither method opens or closes a sale,
 * except that a coin name is not sold before its first price.
 */
const HEADERS = { "Cache-Control": "no-store" };
const HISTORY_LIMIT = 10;
/** What every price is in. Said in each answer, because a coin name cost USDC until 2026-12-23. */
const CURRENCY = "SUI";

const changeSchema = z.strictObject({
  product: z.enum(SALE_PRODUCTS),
  /** Whole SUI. */
  amount: z.number().int().max(SALE_PRICE_MAX),
  /** The coin the operator's page showed. */
  currency: z.literal(CURRENCY).optional(),
  reason: z.string().trim().min(1).max(500).refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
}).refine(({ product, amount }) => amount >= salePriceMin(product));

/** A page from before 2026-12-23 asks for a name's price in USDC and says no coin. */
const isInOldCoin = ({ product, currency }: z.infer<typeof changeSchema>) => product === "coin_name" && currency === undefined;

function failure(status: number, code: string, message: string): Response {
  return publicJson({ error: { code, message } }, { status, headers: HEADERS });
}

type SaleSettings = Pick<RuntimeConfig, "coinNames" | "coinNamesRead" | "promotions" | "promotedSpotsRead">
  & Readonly<{
    social: Pick<RuntimeConfig["social"], "presaleFeeTreasury" | "launchFeeTreasury">;
    launchPostQuantum: Readonly<{ terms: LaunchPostQuantumTerms }> | null;
  }>;

type ProductSettings = Readonly<{ amount: number | null; hours: number | null; onSale: boolean }>;

/** What the service's settings say about one product; `amount` and `hours` are null while they sell none of it. A presale and a launch have no end. */
function settingsOf(config: SaleSettings, product: SaleProduct): ProductSettings {
  if (product === "coin_name") {
    const { coinNames } = config;
    return {
      amount: null,
      hours: coinNames && coinNames.days * 24,
      onSale: coinNames !== null && config.coinNamesRead,
    };
  }
  if (product === "presale") return { amount: PRESALE_FEE_DEFAULT_SUI, hours: null, onSale: config.social.presaleFeeTreasury !== null };
  if (product === "coin_launch") return { amount: 0, hours: null, onSale: config.social.launchFeeTreasury !== null };
  if (product === "post_quantum") {
    const terms = config.launchPostQuantum?.terms;
    return { amount: terms ? Number(terms.fee_mist) / 1e9 : null, hours: null, onSale: terms !== undefined };
  }
  const { promotions } = config;
  return {
    amount: promotions && Number(promotions.priceMist / 1_000_000_000n),
    hours: promotions && promotions.hours,
    onSale: promotions !== null && promotions.spots > 0 && config.promotedSpotsRead,
  };
}

type HistoryRow = Readonly<{ target: string; before_amount: number | null; after_amount: number; currency: string; reason: string; acted_at: Date }>;

async function list(pool: Pool, config: SaleSettings): Promise<Response> {
  const prices = autocommitReader(pool, "launchpad-sale-prices", { label: "admin.prices" });
  const log = autocommitReader(pool, "social", { label: "admin.price_history" });
  const products = await Promise.all(SALE_PRODUCTS.map(async (product) => {
    const [price, { rows }] = await Promise.all([
      readSalePrice(prices, product),
      log.read<HistoryRow>(
        // A row that names no coin is from before 2026-12-23, when a coin name was the one thing priced in USDC.
        `SELECT target, (before ->> 'amount')::float8 AS before_amount, (after ->> 'amount')::int AS after_amount, reason, acted_at,
                COALESCE(after ->> 'currency', CASE WHEN target = 'coin_name' THEN 'USDC' ELSE 'SUI' END) AS currency
           FROM social_operator_log
          WHERE action = 'price.set' AND target = $1
          ORDER BY acted_at DESC
          LIMIT $2`,
        [product, HISTORY_LIMIT],
      ),
    ]);
    const settings = settingsOf(config, product);
    const amount = price?.amount ?? settings.amount;
    return {
      product,
      amount,
      currency: CURRENCY,
      hours: settings.hours,
      on_sale: settings.onSale && amount !== null,
      history: rows.map((row) => ({
        from: row.before_amount, to: row.after_amount, currency: row.currency, reason: row.reason, changed_at: row.acted_at.toISOString(),
      })),
    };
  }));
  return publicJson({ products }, { headers: HEADERS });
}

async function change(request: Request, pool: () => Pool, config: () => SaleSettings): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return failure(415, "CONTENT_TYPE_INVALID", "Expected JSON.");
  }
  const parsed = changeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return failure(400, "ADMIN_REQUEST_INVALID", `Enter a whole number from 1 to ${SALE_PRICE_MAX} (0 makes launching a coin free) and a reason (1 to 500 characters).`);
  }
  if (isInOldCoin(parsed.data)) return failure(409, "ADMIN_PAGE_OUTDATED", "Coin names cost SUI now. Reload the page and enter the price again.");
  const { product, amount, reason } = parsed.data;
  const changed = await withTransaction(pool(), async (transaction) => {
    const { before, after } = await setSalePrice(transaction.forModule("launchpad-sale-prices"), { product, amount });
    if (before?.version === after.version) return false;
    // The first change here replaces the settings' own price, so the history starts from that.
    const from = before?.amount ?? settingsOf(config(), product).amount;
    await appendSocialOperatorLog(transaction.forModule("social"), ADMIN_CONSOLE_OPERATOR, {
      action: "price.set", target: product, before: from === null ? null : { amount: from }, after: { amount, currency: CURRENCY },
    }, reason);
    return true;
  }, { label: "admin.price_set" });
  if (changed) recordMetric("admin.price", { operator: "admin-console", product, amount });
  return publicJson({ product, amount, changed }, { headers: HEADERS });
}

/** Called only by the admin website's server; its bearer never reaches the browser. */
export function createAdminPricesRoute(pool: () => Pool, config: () => SaleSettings = runtimeConfig) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method === "GET") return await list(pool(), config());
      if (request.method === "POST") return await change(request, pool, config);
      return publicJson(
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST for this request." } },
        { status: 405, headers: { ...HEADERS, Allow: "GET, POST" } },
      );
    } catch {
      return failure(503, "ADMIN_UNAVAILABLE", "Prices are unavailable. Refresh to check the saved price.");
    }
  };
}
