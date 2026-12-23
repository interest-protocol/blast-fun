import type { CreatePageContext } from "@blast/core/modules/social/create/context.ts";
import { settledAll } from "@blast/server/lib/settled-all.ts";
import { presaleDeploymentGate } from "@blast/server/modules/presale/deployment/runtime.ts";
import { publishAvailability } from "./chain.ts";
import { presaleCoinTemplate } from "./coin-template.ts";
import { createFeePolicy, createQuoteOptions, readPresaleFee } from "./runtime.ts";
import { optionalSource } from "../optional-source.ts";

type Asked = Readonly<{ catalog: boolean; presaleFee: boolean }>;

/** The price for a page that asks: null while the fee cannot be paid or read. */
async function askedPresaleFee(asked: boolean): Promise<Pick<CreatePageContext, "presaleFeeMist">> {
  if (!asked) return {};
  const fee = await optionalSource("presale_price", readPresaleFee, null);
  return { presaleFeeMist: fee?.amountMist.toString() ?? null };
}

export async function createPageContext(asked: Asked): Promise<CreatePageContext> {
  const [fees, { policyUnavailable, ...quoteOptions }, presaleFee] = await settledAll([
    createFeePolicy(),
    createQuoteOptions(asked.catalog),
    askedPresaleFee(asked.presaleFee),
  ]);
  const availability = publishAvailability({ state: presaleDeploymentGate().state, template: presaleCoinTemplate, draft: null });
  const publish = availability.available && quoteOptions.quotes.length === 0
    ? { available: false, reasons: [policyUnavailable ? "creation_policy" : "quote_unavailable"] } as const
    : availability;
  return { fees, publish, ...quoteOptions, ...presaleFee };
}
