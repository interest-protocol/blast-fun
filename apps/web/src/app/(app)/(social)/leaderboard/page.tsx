import LeaderboardScreen from "./LeaderboardScreen";

// The browser reads this page's data itself, so a return within 5 minutes needs nothing from the server.
export const unstable_dynamicStaleTime = 300;

export const metadata = { title: "PnL Leaderboard" };

export default function LeaderboardPage() {
  return <LeaderboardScreen />;
}
