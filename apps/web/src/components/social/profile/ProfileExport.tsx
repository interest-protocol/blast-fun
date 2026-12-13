"use client";

import { useCallback } from "react";

import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

import { positionsCsv, positionsCsvName } from "./profile-csv";

/**
 * The CSV export (Jose, 2026-11-28), on one's own profile.
 *
 * It writes the file from the portfolio answer the page already holds — no request, nothing to wait
 * for, and the file says exactly what the page says. The download is an object URL revoked on the
 * next frame; keeping it alive leaks the whole document for the life of the tab.
 *
 * With no positions to export there is nothing to download, and the button says so rather than
 * handing someone an empty file that reads as "you hold nothing".
 */
export function ProfileExport({ portfolio, callsign }: Readonly<{ portfolio: SocialPortfolio | null; callsign: string }>) {
  const save = useCallback(() => {
    const csv = positionsCsv(portfolio);
    if (csv === null) {
      kitToast({ tone: "err", text: "There is nothing to export yet." });
      return;
    }
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = positionsCsvName(callsign, Date.now());
    link.click();
    requestAnimationFrame(() => URL.revokeObjectURL(url));
  }, [callsign, portfolio]);
  return (
    <button className="k-btn sm" onClick={save} type="button">
      Export CSV
    </button>
  );
}
