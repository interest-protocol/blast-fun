import { CreateVesting } from "./CreateVesting.tsx";
export const metadata = { title: { absolute: "Create vesting · Blast" } };
export default async function CreateVestingPage({ searchParams }: Readonly<{
  searchParams: Promise<{ coin?: string }>;
}>) {
  const { coin } = await searchParams;
  const initialCoin = typeof coin === "string" ? coin : "";
  return <CreateVesting key={initialCoin} initialCoin={initialCoin} />;
}
