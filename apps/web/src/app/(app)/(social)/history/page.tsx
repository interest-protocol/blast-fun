import type { Metadata } from "next";
import { HistoryScreen } from "#web/components/social/history/HistoryScreen.tsx";

export const metadata: Metadata = { title: "History", robots: { index: false, follow: false } };

export default function HistoryPage() {
  return <HistoryScreen />;
}
