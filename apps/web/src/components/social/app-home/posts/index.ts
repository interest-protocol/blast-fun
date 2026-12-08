/*
 * Mount (the screen owners): where the Posts tab shows `<FeedList endpoint={HOME_FEED_ENDPOINT} … />`,
 *
 *   const balances = usePayBalances();
 *   <HomePosts frame="desktop" | "phone" home={home} nowMs={nowMs} trading={trading} balances={balances} onBuy={tap} />
 *
 * `tap` comes down from `AppHomeScreen`, which calls `useQuickBuy(home)` once for both layouts and
 * renders its runner. `HomePosts` renders the tab's own `role="tabpanel"` and the kit's resets.
 */
export { HomePosts, type HomePostsProps } from "./HomePosts";
