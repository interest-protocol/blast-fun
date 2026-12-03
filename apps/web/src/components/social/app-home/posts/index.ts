/*
 * Mount (the screen owners): where the Posts tab shows `<FeedList endpoint={HOME_FEED_ENDPOINT} … />`,
 *
 *   const { tap, runner } = useQuickBuy(home);   // the screen already has both
 *   const balances = usePayBalances();
 *   <HomePosts frame="desktop" | "phone" home={home} nowMs={nowMs} trading={trading} balances={balances} onBuy={tap} />
 *
 * It renders the tab's own `role="tabpanel"` and the kit's resets; the screen renders `runner` once.
 */
export { HomePosts, type HomePostsProps } from "./HomePosts";
