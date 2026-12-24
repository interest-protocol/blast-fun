import { VestingCharts } from "../VestingCharts.tsx";
import type { ReactNode } from "react";
import { BackBar } from "#web/components/blast-ui/PageBack.tsx";

export default function VestingLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <><BackBar href="/vesting" label="Vesting" /><VestingCharts>{children}</VestingCharts></>;
}
