import type { ReactNode } from "react";
import { BackBar } from "#web/components/social/profile/BackBar.tsx";
import { CLAIMS_PATH } from "#web/components/blast-ui/nav.ts";
export default function VestingLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <><BackBar href={CLAIMS_PATH} label="Claims" pageHead={false} />{children}</>;
}
