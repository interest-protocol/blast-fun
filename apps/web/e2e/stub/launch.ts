import { CREATE_QUOTES } from "@blast/core/modules/social/contracts/create.ts";
import { launchDraftResponseSchema, launchRulesSchema, type LaunchDraftResponse } from "@blast/core/modules/social/contracts/launch.ts";
import { json, type Route } from "./route.ts";

export const launchRules = launchRulesSchema.parse({
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250,
  protocol_quote_bps: 150, creation_fee: "0", protocol_fee_share_bps: 6500,
  pool_fee_meme_bps: 5000, pool_fee_quote_bps: 1500,
  quotes: CREATE_QUOTES.map(q => q.quote_type), cetus_tiers: {},
  bluefin_options: { status: "ready", min_tick: -443636, max_tick: 443636 },
});
// Blast's own launch price, as the server adds it to the contract's creation fee.
const launch_fee = "1000000000";
const pricedRules = { ...launchRules, creation_fee: launch_fee };
// Only editable drafts. The fixture has no publish endpoint or signing step.
let saved: LaunchDraftResponse | undefined;
export function resetLaunch() { saved = undefined; }

export const launchRoutes: Route[] = [
  { method: "GET", path: "/api/social/launch-context", handle: () => json({
    rules: pricedRules, launch_fee, publish: { available: true, reasons: [] },
    creator_x_available: true,
    post_quantum: { worker: "0x" + "9".repeat(64), fee_mist: "2500000000" },
  }) },
  { method: "GET", path: "/api/social/me/launches", handle() {
    if (!saved) return json({ drafts: [] });
    const { draft_id, version, updated_at_ms, logo_url, draft: { name, symbol } } = saved;
    return json({ drafts: [{ draft_id, version, updated_at_ms, logo_url, name, symbol }] });
  } },
  { method: "GET", path: "/api/social/me/launches/:id", handle: () => saved ? json(saved) : json({}, 404) },
  { method: "PUT", path: "/api/social/me/launches/:id", async handle({ request, params }) {
    const body = await request.json();
    const logo = body.show_images?.logo;
    saved = launchDraftResponseSchema.parse({
      draft_id: params.id, version: body.version + 1, draft: body.draft, rules: pricedRules, launch_fee,
      created_at_ms: saved?.created_at_ms ?? Date.now(), updated_at_ms: Date.now(),
      logo_url: logo === undefined ? saved?.logo_url ?? null : logo ? "/blast-ui/coins/v1-wheels.jpg" : null,
      cover: null, publishing: false, published_launch_id: null, issues: [],
    });
    return json(saved);
  } },
  { method: "PUT", path: "/api/social/me/launches/:id/logo", handle() {
    if (!saved) return json({}, 404);
    saved = { ...saved, version: saved.version + 1, logo_url: "/blast-ui/coins/v1-wheels.jpg" };
    return json(saved);
  } },
];
