// The V2 Home wallet. Mount `<WalletHost frame="desktop" | "phone" />` once per screen (the phone also
// passes `portfolio`, the wallet sheet's money) and open it from any control with `openWallet(tab?)`.
// The desktop portfolio drawer mounts a second host with `place="drawer"` and opens its pages with
// `openWallet(tab, "drawer")`.
// `useWalletSheetOpen()` gives the opener's `aria-expanded`. Signed out, opening it leads to sign-in.
export { warmWallet } from "./wallet-code.ts";
export { PageWallet } from "./PageWallet.tsx";
export { WalletHost } from "./WalletHost.tsx";
export type { WalletHostProps } from "./WalletHost.tsx";
export { closeWallet, openWallet, showWallet, useWallet, useWalletSheetOpen } from "./wallet-store.ts";
export type { WalletPlace } from "./wallet-store.ts";
