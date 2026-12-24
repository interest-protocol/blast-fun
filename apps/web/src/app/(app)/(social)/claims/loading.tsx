import { cache } from "react";
import { PendingPage } from "#web/components/social/PendingPage.tsx";
import { ClaimsScreen } from "./ClaimsScreen.tsx";

const requestNow = cache(() => Date.now());

/** The page itself: it holds no server data, and its cards wait in place. */
export default function Loading() {
  return <PendingPage><ClaimsScreen nowMs={requestNow()} /></PendingPage>;
}
