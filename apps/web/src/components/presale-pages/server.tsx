import "server-only";
import { KitReloadLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import { notFound } from "next/navigation";

import { recordMetric } from "@blast/core/lib/metrics.ts";

import { cx } from "./cx";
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
    <div className={cx("card err err-page")} role="alert">
      <b>This presale couldn’t load</b>
      <span>{diagnosticMessage("Nothing changed. Check your connection and try again.", { code: "service_unavailable" })}</span>
      <KitReloadLink href={`/presale/${presaleId}`} size="xs">Try again</KitReloadLink>
    </div>
  );
}

export async function SaleRail({ presaleId }: Readonly<{ presaleId: string }>) {
  const read = await saleOf(presaleId);
  return read.status === "ok" && read.detail.presale.phase !== "trading" ? <SaleAside detail={read.detail} nowMs={read.nowMs} /> : null;
}
