"use client";

import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { referralLinkSchema, referralPath, referralReceiptsSchema, REFERRAL_LINK_PATH, REFERRAL_RECEIPTS_PATH } from "@blast/core/modules/social/referrals/contracts.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { unwrapApiResult, VIEWER_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { DiagnosticCode, DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import { TextArea } from "#web/components/blast-ui/TextField.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { BackBar } from "../profile/BackBar.tsx";
import { SignInLink, useSocialViewer } from "../SignInGate";
import { InviteesList } from "./InviteesList.tsx";
import { MonthlyReferrals } from "./MonthlyReferrals.tsx";
import styles from "./InvitesPage.module.css";

const UNAVAILABLE = "Referral payments couldn’t load";
const LINK_UNAVAILABLE = "Your invite link couldn’t load";
const noToken = async () => null;
const noCopy = async () => false;
const noSubscription = () => () => {};
const browserOrigin = () => window.location.origin;
const siteOrigin = () => SITE_ORIGIN;

export function InvitesPage({ embedded = false }: Readonly<{ embedded?: boolean }> = {}) {
  const { callsign, sessionPending, signedIn, getAccessToken } = useSocialViewer();
  let content;
  if (sessionPending) {
    // The signed-in page in skeleton: its three sections where they will be, so nothing moves when the session answers.
    content = (
      <div aria-busy="true" className={styles.layout}>
        <section className={styles.inviteLink}>
          <h2 className={styles.heading}>Your invite link</h2>
          <LinkControls url={null} />
        </section>
        <section>
          <h2 className={styles.heading}>Payments</h2>
          <PendingPanel framed label="Loading referral payments" />
        </section>
        <section aria-hidden="true">
          <h2 className={styles.heading}>People you invited</h2>
          <PendingPanel framed label="Loading people you invited" />
        </section>
      </div>
    );
  } else if (!signedIn) {
    content = <EmptyState action={<SignInLink variant="primary" />} framed title="Sign in to see your invites" />;
  } else if (callsign === null) {
    content = <EmptyState action={<ButtonLink href="/sign-in?next=%2Finvites" variant="primary">Finish setup</ButtonLink>} framed title="Finish setting up your account" />;
  } else {
    const token = getAccessToken ?? noToken;
    content = (
      <div className={styles.layout}>
        <section aria-labelledby="invite-link-title" className={styles.inviteLink}>
          <h2 className={styles.heading} id="invite-link-title">Your invite link</h2>
          <InviteLink callsign={callsign} getAccessToken={token} key={callsign} />
        </section>
        <section aria-labelledby="invite-payments-title">
          <h2 className={styles.heading} id="invite-payments-title">Payments</h2>
          <ReferralStatementView callsign={callsign} getAccessToken={token} />
        </section>
        <InviteesList callsign={callsign} getAccessToken={token} key={callsign} />
      </div>
    );
  }

  return (
    <article aria-labelledby="invites-title">
      {embedded ? null : <BackBar href={callsign ? profilePath(callsign) : "/"} label={callsign ? "Profile" : "Home"} pageHead={false} />}
      <PageHeader title="Invites" titleId="invites-title" />
      {content}
    </article>
  );
}

function InviteLink({ callsign, getAccessToken }: Readonly<{
  callsign: string;
  getAccessToken: () => Promise<string | null>;
}>) {
  const toast = useToast();
  const origin = useSyncExternalStore(noSubscription, browserOrigin, siteOrigin);
  const link = useQuery({
    queryKey: queryKeys.me.referralLink(callsign),
    staleTime: VIEWER_STALE_MS,
    queryFn: async ({ signal }) => unwrapApiResult(await callSocialApi(
      { getAccessToken, signal }, REFERRAL_LINK_PATH, { method: "GET" }, referralLinkSchema,
    )),
  }, useAppQueryClient());

  if (!link.data) {
    if (link.isError) {
      return (
        <EmptyState
          action={<Button loading={link.isFetching} loadingLabel="Retrying invite link" onClick={() => void link.refetch()}>Try again</Button>}
          framed
          role="alert"
          title={LINK_UNAVAILABLE}
        >
          <DiagnosticCode generic={LINK_UNAVAILABLE} message={publicErrorMessage(link.error, LINK_UNAVAILABLE)} />
        </EmptyState>
      );
    }
  }

  // Until the link arrives the field is a skeleton and both actions stand still, disabled, in their real sizes.
  const url = link.data ? new URL(referralPath(link.data.referral_code ?? callsign), origin).href : null;

  function reportLinkError(message: string, code: string) {
    toast(message, {
      tone: "error",
      titleContent: <DiagnosticText message={diagnosticMessage(message, { code })} />,
    });
  }

  async function copy() {
    if (!url) return false;
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      reportLinkError("Copying is blocked here. Select the link instead.", "request_failed");
      return false;
    }
  }

  async function share() {
    if (!url) return;
    if (typeof navigator.share !== "function") {
      if (await copy()) toast("Invite link copied");
      return;
    }
    try {
      await navigator.share({ title: "Join me on Blast", url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        reportLinkError("Sharing is blocked here. Copy the link instead.", "SHARE_UNAVAILABLE");
      }
    }
  }

  return <LinkControls url={url} onCopy={copy} onShare={() => void share()} />;
}

/** The link field and its two actions. Without a link yet: a skeleton field and the same actions, disabled, so nothing moves when it arrives. */
function LinkControls({ url, onCopy = noCopy, onShare }: Readonly<{ url: string | null; onCopy?: () => Promise<boolean>; onShare?: () => void }>) {
  return (
    <div aria-busy={url ? undefined : true} className={styles.linkControls}>
      {url ? null : <span className="sr-only" role="status">Loading your invite link</span>}
      {url ? <TextArea
        aria-label="Your invite link"
        className={styles.linkField}
        onFocus={(event) => event.currentTarget.select()}
        readOnly
        resize="none"
        rows={2}
        value={url}
      /> : <SkeletonBox className={styles.linkFieldSkeleton} />}
      <div className={styles.linkActions}>
        <CopyButton disabled={!url} label="Copy invite link" onCopy={onCopy} size="md" variant="secondary">Copy</CopyButton>
        <Button disabled={!url} onClick={onShare} variant="primary">Share link</Button>
      </div>
    </div>
  );
}

function ReferralStatementView({ callsign, getAccessToken }: Readonly<{
  callsign: string;
  getAccessToken: () => Promise<string | null>;
}>) {
  const summary = useQuery({
    queryKey: queryKeys.me.referralMonths(callsign),
    staleTime: VIEWER_STALE_MS,
    queryFn: async ({ signal }) => unwrapApiResult(await callSocialApi(
      { getAccessToken, signal },
      REFERRAL_RECEIPTS_PATH,
      { method: "GET" },
      referralReceiptsSchema,
    )),
  }, useAppQueryClient());

  // A failed refetch keeps the old data; show the failure, never a stale empty list.
  if (summary.isError) {
    return (
      <EmptyState
        action={
          <Button
            loading={summary.isFetching}
            loadingLabel="Retrying referral payments"
            onClick={() => void summary.refetch()}
          >
            Try again
          </Button>
        }
        framed
        role="alert"
        title={UNAVAILABLE}
      >
        <DiagnosticCode generic={UNAVAILABLE} message={publicErrorMessage(summary.error, UNAVAILABLE)} />
      </EmptyState>
    );
  }
  if (summary.data) return <MonthlyReferrals months={summary.data.months} />;
  return <PendingPanel framed label="Loading referral payments" />;
}
