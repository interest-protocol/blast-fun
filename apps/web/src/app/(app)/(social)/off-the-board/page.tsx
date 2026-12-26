import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "Page not found" };

/** Every unknown address lands here (`MISSING_PAGE`), so a mistyped link keeps the header, the sidebar and the footer. */
export default function OffTheBoardPage() {
  notFound();
}
