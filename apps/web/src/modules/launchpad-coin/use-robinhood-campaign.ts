"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { campaignTermsKey, releasedCampaigns, funding } from "@blast/core/modules/robinhood/campaign.ts";

const destination = z.string().regex(/^0x[0-9a-f]{40}$/);
const raised = z.string().regex(/^(0|[1-9][0-9]{0,19})$/).transform(BigInt);
const status = z.discriminatedUnion("state", [
  z.object({ state: z.literal("funding"), raised }),
  z.object({ state: z.literal("funded"), raised }),
  z.object({ state: z.literal("dispatched"), raised }),
  z.object({ state: z.literal("settled"), raised, token: destination, pool: destination }),
]);

export function useRobinhoodCampaign(launchId: string) {
  const binding = releasedCampaigns.find((entry) => entry.launchId === launchId);
  const released = Boolean(binding);
  const termsKey = binding && campaignTermsKey(binding);
  const query = useQuery({
    queryKey: ["robinhood", launchId, binding?.campaignId, termsKey],
    queryFn: async ({ signal }) => {
      if (!binding || !termsKey) throw new Error("Unreleased campaign");
      const response = await fetch("/api/launchpad/robinhood/" + launchId, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Campaign unavailable");
      const { campaign } = z.object({
        launchId: z.literal(launchId), campaignId: z.literal(binding.campaignId),
        termsKey: z.literal(termsKey), campaign: status,
      }).parse(await response.json());
      if (funding(binding.budget, campaign.raised).funded !== (campaign.state !== "funding")) {
        throw new Error("Campaign mismatch");
      }
      return campaign;
    },
    enabled: released,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return { query, released, binding };
}
