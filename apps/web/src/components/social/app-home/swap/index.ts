/*
 * The V2 Swap dialog. Mount `<SwapHost {...swap.host} />` once on the desktop screen, inside
 * `[data-blast-ui]`, with `const swap = useSwap()`. Openers: `swap.open()` (Swap: dock, rail, key S),
 * `swap.open({ to: coin })` (buy), `swap.open({ from: coin })` (sell). Signed out, `open` runs sign-in.
 * Phone keeps the shell's swap sheet (`run("openTrade")`): the phone board has no Swap dialog.
 */
export { SwapHost, useSwap, type SwapHostProps } from "./SwapHost.tsx";
export type { SwapMarket, SwapOpen } from "./swap-dialog-model.ts";
export type { SwapTradeEnd } from "./use-swap-trading.ts";
