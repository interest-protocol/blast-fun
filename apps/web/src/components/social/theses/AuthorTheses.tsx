"use client";

import type { ThesisFeed } from "@blast/core/web/contracts/coin-theses.ts";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { LiveTheses } from "./LiveTheses.tsx";
import { ThesesUnavailable } from "./ThesisPages.tsx";
import { resultOf } from "./thesis-view.ts";
import { useThesisFeed } from "./use-theses.ts";
import styles from "./theses.module.css";

/** What one person wrote over every coin, newest first, under how it did: the ones they deleted count too. */
export default function AuthorTheses({ callsign }: Readonly<{ callsign: string }>) {
  const { read, theses, record } = useThesisFeed("new", { author: callsign });
  if (!theses) return hasFailed(read) ? <ThesesUnavailable read={read} /> : <PendingPanel label="Loading theses" />;
  return (
    <div className={styles.group}>
      {record?.theses ? <Record {...record} /> : null}
      {theses.length ? <LiveTheses named read={read} theses={theses} /> : <EmptyActivity title="No theses yet" />}
    </div>
  );
}

/** "12 theses · 7 up · best 8.0×". */
function Record({ theses, up, best }: NonNullable<ThesisFeed["record"]>) {
  const top = resultOf("1", best);
  return (
    <p className={styles.record}>
      <b>{theses}</b> {theses === 1 ? "thesis" : "theses"} · <b data-tone={up ? "up" : undefined}>{up}</b> up
      {top ? <> · best <b data-tone={top.tone ?? undefined}>{top.text}</b></> : null}
    </p>
  );
}
