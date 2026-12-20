import type { Metadata } from "next";
import { ProfileHistory } from "../crew/_profile/ProfileHistory.tsx";

export const metadata: Metadata = { title: "History", robots: { index: false, follow: false } };

export default function HistoryPage() {
  return <ProfileHistory />;
}
