import { cache } from "react";
import { ClaimsScreen } from "./ClaimsScreen.tsx";

const requestNow = cache(() => Date.now());

/** The page itself: it holds no server data, and its cards wait in place. */
export default function Loading() {
  return <ClaimsScreen nowMs={requestNow()} />;
}
