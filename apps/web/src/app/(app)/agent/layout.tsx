import type { ReactNode } from "react";

import { PresaleLayout } from "#web/components/presale/layout/PresaleLayout.tsx";

// The agent's signing page, in the app shell like Settings.
export default function Layout({ children }: Readonly<{ children: ReactNode }>) {
  return <PresaleLayout socialShell>{children}</PresaleLayout>;
}
