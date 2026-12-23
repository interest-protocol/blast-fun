import { PendingPage } from "#web/components/social/PendingPage.tsx";
import LeaderboardScreen from "./LeaderboardScreen";

/** The page itself: it holds no server data, and its rows wait in place. */
export default function Loading() {
  return <PendingPage><LeaderboardScreen /></PendingPage>;
}
