"use client";

import { SaleMarket } from "#web/components/presale-pages/SaleMarket.tsx";
import { QueryProvider } from "#web/lib/query/provider.tsx";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

export function PreviewSale({ sale, terms, clock }: {
  sale: SocialPresaleDetail["presale"];
  terms: SocialPresaleDetail["terms"];
  clock: number;
}) {
  return <QueryProvider><div data-blast-ui="" data-theme="dark" style={{ padding: "1rem", minHeight: "100vh", background: "var(--bg)", color: "var(--ink)" }}>
    <main style={{ width: "100%", maxWidth: 710, margin: "auto" }}>
      <h1>NOGAS · Trading</h1>
      <p>Replay with sample swap data</p>
      <SaleMarket sale={sale} terms={terms} nowMs={clock} />
    </main>
  </div></QueryProvider>;
}
