import { onDemand } from "#web/components/blast-ui/on-demand.ts";

/** The window and its session, which come once the page has settled, or at the press that is ahead of them. */
export const swapWindow = onDemand(async () => {
  const [{ SwapDialog }, { SwapSession }] = await Promise.all([
    import("#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx"),
    import("./SwapSession.tsx"),
  ]);
  return { SwapDialog, SwapSession };
});
