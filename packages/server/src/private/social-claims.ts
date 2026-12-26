import { socialClaimRoutes } from "../modules/social/claims/runtime.ts";
import { creatorClaimRoutes } from "../modules/social/creator-claims/runtime.ts";
import { creatorEarningsRoute } from "../modules/social/creator-earnings/runtime.ts";
import { launchClaimRoutes } from "../modules/social/launch-claims/runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

export const SOCIAL_CLAIMS_HANDLERS = {
  "social.me.claim": (request, { client }) => socialClaimRoutes().claim(request, client),
  "social.me.creator-earnings": (request, { client }) => creatorEarningsRoute()(request, client),
  "social.me.creator-commitment": (request, { client }) => creatorClaimRoutes().commitment(request, client),
  "social.me.creator-caps.eligibility": (request, { client }) => creatorClaimRoutes().eligibility(request, client),
  "social.me.creator-caps": (request, { client }) => creatorClaimRoutes().caps(request, client),
  "social.me.creator-links.read": (request, { client }) => creatorClaimRoutes().readLinks(request, client),
  "social.me.creator-links": (request, { client }) => creatorClaimRoutes().writeLinks(request, client),
  "social.me.creator-banner.upload": (request, { client }) => creatorClaimRoutes().uploadBanner(request, client),
  "social.me.creator-banner.delete": (request, { client }) => creatorClaimRoutes().removeBanner(request, client),
  "social.me.launch-claims": (request, { client }) => launchClaimRoutes().claim(request, client),
} satisfies PrivateHandlers;
