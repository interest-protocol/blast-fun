import { BackBar } from "#web/components/blast-ui/PageBack.tsx";

import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";

export function PostHeader() {
  return (
    <>
      <BackBar href="/" label="Home" />
      <PageHeader title="Activity" />
    </>
  );
}
