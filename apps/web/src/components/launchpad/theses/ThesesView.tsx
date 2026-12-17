import type { ReactNode } from "react";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";

import { AvatarBall, buyerTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { CopyGlyph, CopyStatus, useCopy } from "#web/components/blast-ui/CopyButton.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { bxAgo, personName, shortAddress } from "@blast/core/lib/format.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { stanceTone } from "#web/components/blast-ui/blocks/coin/thesis-stance.ts";
import { ThesisList, ThesisPost, ThesisTag, type ThesisPosition } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";

import type { ThesisListPage } from "@blast/core/modules/launchpad-social/list-contract.ts";
import type { PublicPost, ThesisAuthor } from "@blast/core/modules/launchpad-social/post-contract.ts";

import { DataState } from "../primitives/DataState";
import { evidenceLink, KIND_LABELS, postFacts, STANCE_LABELS, type ThesesState } from "./theses-model";
import styles from "./Theses.module.css";

/**
 * An author known only by wallet: the short address reads as the name (same weight, same edge) and one
 * tap copies the whole of it, the glyph turning to a check. On a phone the hit area grows to 44px out
 * of flow, so the row is as tall as a named author's.
 */
function AuthorWallet({ address }: Readonly<{ address: string }>) {
  const { copied, copy } = useCopy(async () => {
    await navigator.clipboard.writeText(address);
    return true;
  }, "Couldn’t copy the address.");
  const short = shortAddress(address);
  return (
    <>
      <ButtonBase aria-label={copied ? "Copied" : `${short}. Copy wallet address`} className={styles.authorWallet} data-copied={copied || undefined}
        onClick={() => void copy()} title={copied ? "Copied" : address}>
        {short}<CopyGlyph copied={copied} />
      </ButtonBase>
      <CopyStatus copied={copied} />
    </>
  );
}

/**
 * Who wrote it, in one tap: a public profile opens; a wallet copies at once (no box in between); a
 * writer Blast knows no wallet for is plain words. The author's own disclosed wallet stands in when
 * the list did not name one.
 */
function authorOf(post: PublicPost): Readonly<{ avatar: ReactNode; author: ReactNode; verified: boolean; wallet?: string }> {
  const named: ThesisAuthor | null = post.author ?? (post.disclosure.walletAddress ? { type: "address", address: post.disclosure.walletAddress } : null);
  if (named?.type === "account") {
    const name = personName({ display_name: named.displayName, callsign: named.callsign }, "@");
    const path = profilePagePath(named.callsign);
    return {
      avatar: <Link aria-hidden="true" className={styles.authorAvatar} href={path} tabIndex={-1}><AvatarBall decorative name={name} src={named.avatarUrl} toneKey={named.callsign} /></Link>,
      author: <Link href={path} title={`@${named.callsign}`}>{name}</Link>,
      verified: named.verified,
    };
  }
  if (named?.type === "address") {
    return {
      avatar: <AvatarBall decorative name={named.address.slice(2)} tone={buyerTone(named.address)} />,
      author: <AuthorWallet address={named.address} />,
      verified: false,
      wallet: named.address,
    };
  }
  return { avatar: <AvatarBall decorative name="?" tone={buyerTone(post.authorIdentityId)} />, author: "Anonymous", verified: false };
}

/**
 * One post, inert: its text is text (line breaks kept, never markup or
 * links), its evidence is https links only, opened apart from this page,
 * and every label is a checked fact with when it was observed.
 */
function Post({ post, symbol, observed }: Readonly<{ observed: number; post: PublicPost; symbol: string | null }>) {
  const published = Date.parse(post.postedAt);
  const links = post.evidenceLinks.map(evidenceLink).filter((link) => link !== null);
  const creator = post.authorLabels.includes("creator");
  const { disclosure } = post;
  const { avatar, author, verified, wallet } = authorOf(post);
  return (
    <li>
      <ThesisPost
        focusable
        avatar={avatar}
        author={author}
        verified={verified}
        tags={<>
          {post.kind !== "community_thesis" && <ThesisTag>{KIND_LABELS[post.kind]}</ThesisTag>}
          {post.stance ? <ThesisTag tone={stanceTone(post.stance)}>{STANCE_LABELS[post.stance]}</ThesisTag> : null}
          {creator && post.kind === "community_thesis" ? <ThesisTag>Creator</ThesisTag> : null}
        </>}
        time={<DateStamp at={post.postedAt} displayText={observed >= published ? bxAgo(published, observed) : undefined} label="post time" />}
        body={post.body}
        extra={<PostExtras links={links} disclosure={disclosure.text} />}
        position={positionOf(post, symbol, wallet)}
        aside={post.createdAt !== post.postedAt ? <>Revised <DateStamp at={post.createdAt} label="revision time" /></> : undefined}
      />
    </li>
  );
}


/** Evidence links and the author's own disclosure: secondary, so they sit small under the words. */
function PostExtras({ links, disclosure }: Readonly<{ links: readonly NonNullable<ReturnType<typeof evidenceLink>>[]; disclosure: string | null }>) {
  if (links.length === 0 && disclosure === null) return null;
  return (
    <>
      {links.length > 0 ? (
        <ul className={styles.links} aria-label="Evidence">
          {links.map((link) => (
            <li key={link.href}>
              <a href={link.href} rel="nofollow noopener noreferrer ugc" target="_blank" referrerPolicy="no-referrer">
                {link.text}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {disclosure !== null ? <p className={styles.meta}>Author’s disclosure: {disclosure}</p> : null}
    </>
  );
}

/**
 * The well under a post: the checked facts behind it. The creator check, the
 * disclosed wallet and whether it held the coin when Blast looked. No
 * profit, score or summary: Blast states only what it checked.
 */
function positionOf(post: PublicPost, symbol: string | null, authorWallet?: string): ThesisPosition | null {
  const facts = new Map(postFacts(post, symbol).map((fact) => [fact.term, fact]));
  const creator = facts.get("Creator");
  const wallet = facts.get("Disclosed wallet");
  const holding = facts.get("Holding");
  if (!wallet && !holding) return null;
  const checked = holding?.checkedAt;
  const held = holding ? holdingWord(checked !== undefined, post.disclosure.verification) : null;
  // The author's own line already shows and copies this wallet: the well says only that they disclosed it.
  const named = wallet?.full !== undefined && wallet.full === authorWallet;
  return {
    title: named ? "Disclosed wallet" : wallet?.full ? <CopyAddress value={wallet.full} copyLabel="Copy disclosed wallet" inline /> : creator ? "Creator wallet" : "Wallet not disclosed",
    sub: wallet && !named ? "Disclosed wallet" : undefined,
    stats: [
      held ? { label: "Holding", value: held } : null,
      checked ? { label: "Checked", value: <DateStamp at={checked} label="verification time" /> } : null,
    ].filter((stat) => stat !== null),
  };
}

function holdingWord(checked: boolean, verification: PublicPost["disclosure"]["verification"]): string {
  if (!checked) return "Unchecked";
  return verification === "verified_holder" ? "Held" : "Not held";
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
            <ThesisList label="Theses">
              {page.items.map((post) => <Post observed={observed} key={post.id} post={post} symbol={symbol} />)}
            </ThesisList>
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
                {state.loadingMore ? <LoadingIndicator label="Loading more theses">Show more theses</LoadingIndicator> : "Show more theses"}
              </ButtonBase>
            ) : null}
          </>
        )}
      </DataState>
    </div>
  );
}
