/**
 * Bridge on V2 Home: the wallet dialog's Bridge tab (`social/app-home/bridge`, mounted by `WalletHost`).
 * No screen mounts `<WalletHost />` yet, and the dev server on 3918 runs without
 * `NEXT_PUBLIC_MAYAN_BRIDGE_ENABLED=1`, so the tab shows its "off" state there. Until both land, the live
 * wiring is proven by `src/components/social/app-home/bridge/BridgeLive.dom.test.tsx` (Mayan's price and
 * explorer APIs answered on loopback, EVM RPC refused) and the board match by `comp-check/recheck-bridge.sh`.
 * When these run they intercept Mayan's hosts with `page.route` and never call the real API or send a bridge.
 */
import { test } from "node:test";

const WAITING = "waits for a screen to mount <WalletHost /> and for NEXT_PUBLIC_MAYAN_BRIDGE_ENABLED=1 on the e2e server";
for (const frame of ["phone", "desktop"]) {
  test(`${frame}: the chain picker searches and opens more chains`, { todo: WAITING });
  test(`${frame}: Connect lists the source wallets and picks one`, { todo: WAITING });
  test(`${frame}: an amount gets Mayan's quote; Max fills the balance`, { todo: WAITING });
  test(`${frame}: Bridge asks the stub wallet to sign the right transfer`, { todo: WAITING });
  test(`${frame}: pending advances with Mayan's status, lands as done and shows in Recent`, { todo: WAITING });
  test(`${frame}: Mayan's refusal reads as one plain line`, { todo: WAITING });
  test(`${frame}: signed out, the quote still shows and Bridge opens sign-in`, { todo: WAITING });
}
