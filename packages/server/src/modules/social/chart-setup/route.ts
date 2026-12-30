import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  CHART_DRAWINGS_PATH,
  CHART_LAYOUT_PATH,
  CHART_LAYOUT_PREFIX,
  CHART_SETUP_BODY_BYTES,
  CHART_SETUP_PATH,
  chartCoinSchema,
  chartDrawingsWriteSchema,
  chartLayoutWriteSchema,
  chartSetupWriteSchema,
} from "@blast/core/modules/social/contracts/chart-setup.ts";
import { SOCIAL_REQUEST_ID_PATTERN } from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { followPathParameter, noContent } from "../follows/route.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter, socialSingle } from "../route-kit/validation.ts";
import { readChartSetup, removeChartLayout, saveChartDrawings, saveChartLayout, saveChartSetup } from "./store.ts";

const layoutIdOf = (request: Request) => followPathParameter(request, CHART_LAYOUT_PREFIX, SOCIAL_REQUEST_ID_PATTERN, "layout_id");

/** The account that is signed in, once the page agrees that it saves for that one. */
function ownerOf(context: SocialRequestContext, body: Readonly<{ owner: string }>): string {
  const accountId = context.account!.account_id;
  if (body.owner !== accountId) throw new SocialRouteError("invalid_request");
  return accountId;
}

/** The chart's settings, layouts and drawings (contract in `contracts/chart-setup.ts`). Private to the account, on the primary. */
export function createChartSetupRoutes({ kit, database }: Readonly<{ kit: SocialRouteKit; database: () => ReadableDatabase }>) {
  const write = (method: string, path: string) =>
    ({ name: `${method} ${path}`, auth: "account", account: "required", bucket: "social_chart_setup" }) as const;
  return Object.freeze({
    read: kit.route({ name: `GET ${CHART_SETUP_PATH}`, auth: "account", account: "required", bucket: "social_me_read", cache: "private" }, async (context) => {
      const coin = socialSingle(new URL(context.request.url).searchParams, "coin");
      return context.json(await readChartSetup(database(), context.account!.account_id,
        coin === null ? null : socialParameter(chartCoinSchema, coin, "coin")));
    }),
    save: kit.route(write("PUT", CHART_SETUP_PATH), async (context) => {
      const body = await readSocialJsonWithSchema(context.request, chartSetupWriteSchema, CHART_SETUP_BODY_BYTES);
      const owner = ownerOf(context, body);
      await context.transaction((social) => saveChartSetup(social, owner, body), { label: "social.chart_setup" });
      return noContent(context);
    }),
    saveLayout: kit.route(write("PUT", CHART_LAYOUT_PATH), async (context) => {
      const layoutId = layoutIdOf(context.request);
      const body = await readSocialJsonWithSchema(context.request, chartLayoutWriteSchema, CHART_SETUP_BODY_BYTES);
      const owner = ownerOf(context, body);
      await context.transaction((social) => saveChartLayout(social, owner, layoutId, body), { label: "social.chart_layout" });
      return noContent(context);
    }),
    removeLayout: kit.route(write("DELETE", CHART_LAYOUT_PATH), async (context) => {
      const layoutId = layoutIdOf(context.request);
      await context.transaction((social) => removeChartLayout(social, context.account!.account_id, layoutId), { label: "social.chart_layout_remove" });
      return noContent(context);
    }),
    saveDrawings: kit.route(write("PUT", CHART_DRAWINGS_PATH), async (context) => {
      const body = await readSocialJsonWithSchema(context.request, chartDrawingsWriteSchema, CHART_SETUP_BODY_BYTES);
      const owner = ownerOf(context, body);
      await context.transaction((social) => saveChartDrawings(social, owner, body), { label: "social.chart_drawings" });
      return noContent(context);
    }),
  });
}
