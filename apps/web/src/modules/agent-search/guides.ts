export const AGENT_SEARCH_GUIDES = {
  "getting-started": { title: "Bonding curves or presales?", path: "/getting-started/" },
  "bonding-curves": { title: "Bonding curve launches", path: "/launchpad/" },
  "plan-curve-launch": { title: "Plan a curve launch", path: "/launchpad/launching/" },
  "curve-trading": { title: "Trading and the opening round", path: "/launchpad/trading/" },
  "launch-presale": { title: "Launching a presale", path: "/teams/" },
  "plan-presale": { title: "Plan your sale", path: "/teams/planning/" },
  "presale-overview": { title: "How a presale works", path: "/users/" },
  "join-presale": { title: "Joining a sale", path: "/users/joining/" },
  "claim-presale": { title: "Claiming", path: "/users/claiming/" },
  "partner-api": { title: "Partner API", path: "/developers/partner-api/" },
} satisfies Record<string, { title: string; path: string }>;

export function guideFromIndexKey(key: string) {
  const slug = /^([a-z-]+)-[a-f0-9]{16}\.md$/.exec(key)?.[1];
  if (!slug || !Object.hasOwn(AGENT_SEARCH_GUIDES, slug)) {
    return null;
  }
  return AGENT_SEARCH_GUIDES[slug as keyof typeof AGENT_SEARCH_GUIDES];
}
