import "server-only";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitReloadLink } from "#web/components/blast-ui/kit/KitButton.tsx";

import { notFound } from "next/navigation";

import { recordMetric } from "@blast/core/lib/metrics.ts";

import { saleOf } from "./server-reads";
import { SaleAside } from "./SaleAside";
import { SaleArriving } from "./SaleArriving";
import { SalePage } from "./SalePage";

/**
 * `/presale/<id>`: the sale read on the replica exactly as `GET
 * /api/social/presales/<id>` reads it; a sale blast-infra does not know is
 * the shell's "Nothing here", unless its creator just made it (`isNew`).
 */
export async function SaleDetailPage({ presaleId, isNew = false }: Readonly<{ presaleId: string; isNew?: boolean }>) {
  const read = await saleOf(presaleId);
  recordMetric("social.presales_page", { page: "sale", outcome: read.status });
  if (read.status === "ok") return <SalePage detail={read.detail} nowMs={read.nowMs} />;
  if (read.status === "missing") {
    if (isNew) return <SaleArriving presaleId={presaleId} />;
    notFound();
  }
  return (
    <EmptyState action={<KitReloadLink href={`/presale/${presaleId}`} size="sm">Try again</KitReloadLink>} heading={1} page role="alert" title="This presale couldn’t load" />
  );
}

export async function SaleRail({ presaleId }: Readonly<{ presaleId: string }>) {
  const read = await saleOf(presaleId);
  return read.status === "ok" && read.detail.presale.phase !== "trading" ? <SaleAside detail={read.detail} nowMs={read.nowMs} /> : null;
}
