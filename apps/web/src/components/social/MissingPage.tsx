"use client";

import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { missingAt } from "./missing-at.ts";

export function MissingPage() {
  return <NotFoundPanel missing={missingAt(usePublicPathname())} />;
}
