import "../../../../../src/app/globals.css";
import { AccountMenuFixture } from "../../AccountMenuFixture";

export const metadata = {
  title: "Account menu fixture",
  robots: { index: false, follow: false },
};

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const theme = typeof params.theme === "string" ? params.theme : "dark";
  return <AccountMenuFixture initial={{ theme }} />;
}
