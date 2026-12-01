import { SolidFixture } from "../../SolidFixture.tsx";

export const metadata = { title: "Blast Solid activity fixture" };

export default async function Page({ searchParams }: Readonly<{ searchParams: Promise<{ view?: string }> }>) {
  return <SolidFixture view={(await searchParams).view ?? "home"} />;
}
