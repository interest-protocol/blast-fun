/*
 * The V2 Swap dialog. Mount `<SwapHost {...swap.host} />` once in each Home layout, inside
 * `[data-blast-ui]`, with `const swap = useSwap()`. Openers: `swap.open()` (Swap: dock, rail, key S),
 * `swap.open({ to: coin })` (buy), `swap.open({ from: coin })` (sell). Signed out, `open` runs sign-in.
 * `useSwapActions(swap.open)` lends them to the shell: the rail, the phone's tab and the portfolio.
 */
export { swapToBuy } from "./swap-to-buy.ts";
export { SwapHost, useSwap, useSwapActions, type SwapHostProps } from "./SwapHost.tsx";
export type { SwapMarket, SwapOpen } from "./swap-dialog-model.ts";
export type { SwapTradeEnd } from "./use-swap-trading.ts";
