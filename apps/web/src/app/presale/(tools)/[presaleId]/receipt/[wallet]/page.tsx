import { notFound, redirect } from "next/navigation";
import { isPresaleId } from "@blast/core/modules/presale/presale-id.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";

/** Old receipt links: the presale's own page shows what the wallet put in and what it can claim. */
export default async function PresaleReceiptPage({ params }: { params: Promise<{ presaleId: string; wallet: string }> }) {
  const { presaleId } = await params;
  if (!isPresaleId(presaleId)) notFound();
  redirect(presalePath(presaleId));
}
