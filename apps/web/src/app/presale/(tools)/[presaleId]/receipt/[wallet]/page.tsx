import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { notFound } from "next/navigation";
import { isPresaleId } from "@blast/core/modules/presale/presale-id.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ListIcon } from "#web/components/blast-ui/kit/icons.tsx";

export default async function PresaleReceiptPage({ params }: { params: Promise<{ presaleId: string; wallet: string }> }) {
  const { presaleId } = await params;
  if (!isPresaleId(presaleId)) notFound();
  return (
    <EmptyState
      page
      heading={1}
      icon={<ListIcon />}
      title="Receipt unavailable"
      action={<KitButtonLink href={presalePath(presaleId)} variant="primary">View presale</KitButtonLink>}
    />
  );
}
