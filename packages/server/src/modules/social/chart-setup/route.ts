import type { z } from "zod";

import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  CHART_DRAWINGS_PATH,
  CHART_LAYOUT_PATH,
  CHART_LAYOUT_PREFIX,
  CHART_SETUP_BODY_BYTES,
  CHART_SETUP_PATH,
  chartCoinSchema,
  chartDrawingsWriteSchema,
  chartLayoutRemoveSchema,
  chartLayoutWriteSchema,
  chartSetupWriteSchema,
  type ChartWrite,
} from "@blast/core/modules/social/contracts/chart-setup.ts";
import { SOCIAL_REQUEST_ID_PATTERN } from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { followPathParameter, noContent } from "../follows/route.ts";
import { readSocialJsonWithSchema, type SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter, socialSingle } from "../route-kit/validation.ts";
import { readChartSetup, removeChartLayout, saveChartDrawings, saveChartLayout, saveChartSetup, startChartWrite } from "./store.ts";

const layoutIdOf = (request: Request) => followPathParameter(request, CHART_LAYOUT_PREFIX, SOCIAL_REQUEST_ID_PATTERN, "layout_id");

/** The chart's settings, layouts and drawings (contract in `contracts/chart-setup.ts`). Private to the account, on the primary. */
export function createChartSetupRoutes({ kit, database }: Readonly<{ kit: SocialRouteKit; database: () => ReadableDatabase }>) {
  const write = <Body extends ChartWrite>(
    name: string,
    schema: z.ZodType<Body>,
    save: (social: ModuleTransaction<"social">, accountId: string, body: Body, request: Request) => Promise<void>,
  ) => kit.route({ name, auth: "account", account: "required" }, async (context) => {
    // Counted on the account, so its sign-ins share the allowance.
    await context.consumeAccount("social_chart_setup");
    const body = await readSocialJsonWithSchema(context.request, schema, CHART_SETUP_BODY_BYTES);
    const accountId = context.account!.account_id;
    if (body.owner !== accountId) throw new SocialRouteError("invalid_request");
    await context.transaction(async (social) => {
      await startChartWrite(social, accountId, body);
      await save(social, accountId, body, context.request);
    }, { label: "social.chart_setup" });
    return noContent(context);
  });
  return Object.freeze({
    read: kit.route({ name: `GET ${CHART_SETUP_PATH}`, auth: "account", account: "required", bucket: "social_me_read", cache: "private" }, async (context) => {
      const coin = socialSingle(new URL(context.request.url).searchParams, "coin");
      return context.json(await readChartSetup(database(), context.account!.account_id,
        coin === null ? null : socialParameter(chartCoinSchema, coin, "coin")));
    }),
    save: write(`PUT ${CHART_SETUP_PATH}`, chartSetupWriteSchema, saveChartSetup),
    saveLayout: write(`PUT ${CHART_LAYOUT_PATH}`, chartLayoutWriteSchema,
      (social, accountId, body, request) => saveChartLayout(social, accountId, layoutIdOf(request), body)),
    removeLayout: write(`DELETE ${CHART_LAYOUT_PATH}`, chartLayoutRemoveSchema,
      (social, accountId, { at }, request) => removeChartLayout(social, accountId, layoutIdOf(request), at)),
    saveDrawings: write(`PUT ${CHART_DRAWINGS_PATH}`, chartDrawingsWriteSchema, saveChartDrawings),
  });
}
