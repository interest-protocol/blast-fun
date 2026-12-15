import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";

import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { InspectValue } from "#web/components/blast-ui/InspectValue.tsx";
import { bxAgo } from "@blast/core/lib/format.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { useId } from "react";

import type { ThesisListPage } from "@blast/core/modules/launchpad-social/list-contract.ts";
import type { PublicPost } from "@blast/core/modules/launchpad-social/post-contract.ts";

import { DataState } from "../primitives/DataState";
import { evidenceLink, KIND_LABELS, postAttribution, postFacts, STANCE_LABELS, type ThesesState } from "./theses-model";
import styles from "./Theses.module.css";

function shortId(id: string): string {
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

/**
 * One post, inert: its text is text (line breaks kept, never markup or
 * links), its evidence is https links only, opened apart from this page,
 * and every label is a checked fact with when it was observed.
 */
function Post({ post, symbol, observed }: Readonly<{ observed: number; post: PublicPost; symbol: string | null }>) {
  const published = Date.parse(post.postedAt);
  const headingId = useId();
  const facts = postFacts(post, symbol);
  const links = post.evidenceLinks.map(evidenceLink).filter((link) => link !== null);
  return (
    <li>
      <article className={styles.post} aria-labelledby={headingId} data-kind={post.kind} tabIndex={-1}>
        <h3 className={styles.postHeading} id={headingId}>
          <AvatarBall name={post.authorIdentityId} tone={buyerTone(post.authorIdentityId)} size="sm" decorative />
          <InspectValue value={post.authorIdentityId} label="Author identity">
            <span className={styles.author}><span className="sr-only">Author </span>{shortId(post.authorIdentityId)}</span>
          </InspectValue>
          {post.kind !== "community_thesis" && <span className={styles.kind}>{KIND_LABELS[post.kind]}</span>}
          {post.stance ? <span className={styles.stance} data-stance={post.stance}>{STANCE_LABELS[post.stance]}</span> : null}
          <DateStamp className={styles.meta} at={post.postedAt} displayText={observed >= published ? bxAgo(published, observed) : undefined} label="post time" />
        </h3>
        <p className={styles.body}>{post.body}</p>
        {links.length > 0 ? (
          <div className={styles.evidence}>
            <p className={styles.term}>Evidence</p>
            <ul className={styles.links}>
              {links.map((link) => (
                <li key={link.href}>
                  <a href={link.href} rel="nofollow noopener noreferrer ugc" target="_blank" referrerPolicy="no-referrer">
                    {link.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {facts.length > 0 ? (
          <dl className={styles.facts}>
            {facts.map((fact) => (
              <div key={fact.term} className={styles.fact}>
                <dt className={styles.term}>{fact.term}</dt>
                <dd className={styles.detail}>
                  {fact.full ? <CopyAddress value={fact.full} copyLabel="Copy disclosed wallet" inline /> : fact.detail}
                  {fact.checkedAt ? <> <DateStamp at={fact.checkedAt} label="verification time" />.</> : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <p className={styles.attribution}>{postAttribution(post)}</p>
        {post.createdAt !== post.postedAt && <p className={styles.meta}>Revised <DateStamp at={post.createdAt} label="revision time" /></p>}
      </article>
    </li>
  );
}

/**
 * A launch's public theses, newest first post first, in their honest state.
 * Hidden records never reach this view: the server leaves them out.
 */
export function ThesesView({
  state,
  symbol,
  onMore,
  onRetry,
}: Readonly<{
  state: ThesesState;
  /** The coin's ticker for holding facts; null when unknown. */
  symbol: string | null;
  onMore: () => void;
  onRetry: () => void;
}>) {
  if (state.section.status === "empty") return <EmptyState compact title="No theses yet." role="status" />;
  const observed = "provenance" in state.section ? Date.parse(state.section.provenance?.observedAt ?? "") : NaN;
  return (
    <div className={styles.theses}>

      <DataState
        state={state.section}
        subject="thesis"
        recovery={
          <ButtonBase className={styles.textButton} onClick={onRetry}>
            Try again
          </ButtonBase>
        }
      >
        {(page: ThesisListPage) => (
          <>
            <ol className={styles.list}>
              {page.items.map((post) => <Post observed={observed} key={post.id} post={post} symbol={symbol} />)}
            </ol>
            {state.moreError ? <p className={styles.problem}>{state.moreError}</p> : null}
            {page.nextCursor ? (
              // aria-disabled, not disabled: a focused button that is disabled drops focus to the page.
              <ButtonBase
                className={state.moreError || state.loadingMore ? styles.button : styles.manualPage}
                aria-disabled={state.loadingMore || undefined}
                aria-busy={state.loadingMore || undefined}
                onClick={() => {
                  if (!state.loadingMore) onMore();
                }}
              >
                {state.loadingMore ? <LoadingIndicator label="Loading more thesis">Show more theses</LoadingIndicator> : "Show more theses"}
              </ButtonBase>
            ) : null}
          </>
        )}
      </DataState>
    </div>
  );
}
