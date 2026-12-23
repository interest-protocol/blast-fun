"use client";

import clsx from "clsx";
import { ListFrame } from "#web/components/blast-ui/blocks/profile/tool-frames.tsx";
import { INVITE_COLUMNS, INVITE_LABELS, INVITE_NAMES, INVITE_TABS } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./InvitesPage.module.css";

const noCopy = async () => false;

/** The link field and its two actions. Without a link yet: a skeleton field and the same actions, disabled, so nothing moves when it arrives. */
export function LinkControls({ url, onCopy = noCopy, onShare }: Readonly<{ url: string | null; onCopy?: () => Promise<boolean>; onShare?: () => void }>) {
  return (
    <div aria-busy={url ? undefined : true} className={styles.linkControls}>
      {url ? null : <span className="sr-only" role="status">Loading your invite link</span>}
      {url ? <FieldBox size="md" className={clsx(toolbar.control, styles.linkField)}>
        <FieldBoxInput aria-label="Your invite link" onFocus={event => event.currentTarget.select()} readOnly value={url} />
      </FieldBox> : <SkeletonBox className={clsx(styles.linkField, styles.linkPending)} />}
      <div className={styles.linkActions}>
        <CopyButton disabled={!url} label="Copy invite link" onCopy={onCopy} size="md" variant="default">Copy</CopyButton>
        <KitButton disabled={!url} onClick={onShare} variant="primary">Share link</KitButton>
      </div>
    </div>
  );
}

/** Invites before its code or its account arrives. */
export function InvitesFrame() {
  return <div aria-busy="true" className={styles.page}>
    <LinkControls url={null} />
    <PageTabs group="invites" label="Your invites" names={INVITE_NAMES} tab="people" tabs={INVITE_TABS}>
      <ListFrame action columns={INVITE_COLUMNS.people} label={INVITE_LABELS.people} />
    </PageTabs>
  </div>;
}
