// The V2 Home wallet. Mount `<WalletHost frame="desktop" | "phone" />` once per screen (the phone also
// passes `portfolio`, the wallet sheet's money) and open it from any control with `openWallet(tab?)`;
// `useWalletOpen()` gives the opener's `aria-expanded`. Signed out, opening it leads to sign-in.
export { WalletHost } from "./WalletHost.tsx";
export type { WalletHostProps } from "./WalletHost.tsx";
export { openWallet, useWalletOpen } from "./wallet-store.ts";
