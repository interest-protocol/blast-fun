import { VestingHub } from "./VestingHub.tsx";

export const metadata = { title: { absolute: "Vesting · Blast" } };

export default async function VestingPage({ searchParams }: Readonly<{
  searchParams: Promise<{ coin?: string; q?: string; view?: string }>;
}>) {
  const { coin, q, view } = await searchParams;
  const query = typeof coin === "string" ? coin : typeof q === "string" ? q : "";
  return <VestingHub query={query.trim()} view={typeof view === "string" ? view : ""} />;
}
