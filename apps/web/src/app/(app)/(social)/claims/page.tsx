import { cache } from "react";
import { connection } from "next/server";
import { ClaimsScreen } from "#web/components/social/portfolio/ClaimsScreen.tsx";

export const metadata = { title: "Claims", robots: { index: false, follow: false } };

const requestNow = cache(() => Date.now());

export default async function ClaimsPage() {
  await connection();
  return <ClaimsScreen nowMs={requestNow()} />;
}
