import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

export default function Loading() {
  return (
    <>
      <PageHeader title="Settings" />
      <PendingPanel framed label="Loading account settings" />
    </>
  );
}
