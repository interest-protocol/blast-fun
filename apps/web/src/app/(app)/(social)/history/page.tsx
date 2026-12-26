import type { Metadata } from "next";
import { HistoryRedirect } from "./HistoryRedirect.tsx";

export const metadata: Metadata = { title: "History", robots: { index: false, follow: false } };

export default function HistoryPage() {
  return <HistoryRedirect />;
}
