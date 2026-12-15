import { VestingCharts } from "../VestingCharts.tsx";
import type { ReactNode } from "react";
import { BackBar } from "#web/components/social/profile/BackBar.tsx";

export default function VestingLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <><BackBar href="/vesting" label="Vesting" pageHead={false} /><VestingCharts>{children}</VestingCharts></>;
}
