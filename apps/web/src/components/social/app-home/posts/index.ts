import dynamic from "next/dynamic";
import { createElement } from "react";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";

/*
 * Mount (the screen owners): where the Posts tab shows `<FeedList endpoint={HOME_FEED_ENDPOINT} … />`,
 *
 *   const balances = usePayBalances();
 *   <HomePosts frame="desktop" | "phone" home={home} nowMs={nowMs} trading={trading} balances={balances} onBuy={tap} />
 *
 * `tap` comes down from `AppHomeScreen`, which calls `useQuickBuy(home)` once for both layouts and
 * renders its runner. `HomePosts` renders the tab's own `role="tabpanel"` and the kit's resets.
 */
export type { HomePostsProps } from "./HomePosts";

// A saved Posts tab still renders on the server. Other tabs skip the feed
// and composer code until Posts is opened.
export const HomePosts = dynamic(() => import("./HomePosts").then(module => module.HomePosts), {
  loading: () => createElement(SkeletonRows, { count: 4, label: "Loading theses" }),
});
