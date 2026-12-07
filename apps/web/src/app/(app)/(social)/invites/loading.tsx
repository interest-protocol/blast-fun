import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

export default function Loading() {
  return (
    <>
      <PageHeader title="Invites" />
      <PendingPanel framed label="Loading referral payments" />
    </>
  );
}
