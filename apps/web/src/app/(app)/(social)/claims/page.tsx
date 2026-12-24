import { cache } from "react";
import { connection } from "next/server";
import { ClaimsScreen } from "./ClaimsScreen.tsx";

export const metadata = { title: "Claims", robots: { index: false, follow: false } };

// The browser reads everything here, so a return within 5 minutes needs no server.
export const unstable_dynamicStaleTime = 300;

const requestNow = cache(() => Date.now());

export default async function ClaimsPage() {
  await connection();
  return <ClaimsScreen nowMs={requestNow()} />;
}
