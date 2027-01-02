import { onDemand } from "../../on-demand.ts";

/** The wallet maps, drawn only once someone opens one. They are the largest code a coin page has and few visits need it. */
export const linkedMaps = onDemand(async () => {
  const [{ CurrentHolderMap, DistributionMap }, { LinkedHolders }] = await Promise.all([import("./DistributionMap.tsx"), import("./LinkedHolders.tsx")]);
  return { CurrentHolderMap, DistributionMap, LinkedHolders };
});

export type LinkedMaps = NonNullable<ReturnType<typeof linkedMaps.useCode>["code"]>;
