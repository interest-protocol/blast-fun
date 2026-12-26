"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { bxAgo, shortAddress } from "@blast/core/lib/format.ts";
import type { PublicPost, Verification } from "@blast/core/modules/launchpad-social/post-contract.ts";
import { profilePagePath } from "@blast/core/modules/social/contracts/profiles.ts";
import { COIN_THESIS_POSITION_PRIVATE_COPY } from "@blast/core/web/contracts/coin-theses.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { PositionStamp } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { STANCE_LABELS, stanceTone } from "#web/components/blast-ui/blocks/coin/thesis-stance.ts";
import { ThesisList, ThesisPost, ThesisTag } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { OlderTheses } from "#web/components/social/theses/ThesisPages.tsx";
import { TradingCoinTheses } from "#web/components/social/theses/CoinTheses.tsx";
import { thesisAuthor, walletAuthor } from "#web/components/social/theses/thesis-author.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { evidenceLink } from "./evidence-link.ts";
import styles from "./LaunchTheses.module.css";
import { readLaunchTheses } from "./theses-client.ts";

/** The theses of a launch's coin: the one box and list of every coin, over the ones written on the launch before it. */
export function LaunchTheses({ launchId, coinType, symbol, dev }: Readonly<{ launchId: string; coinType: string; symbol: string; dev: string | null }>) {
  const read = useInfiniteQuery({
    queryKey: queryKeys.home.launchTheses(launchId),
    queryFn: ({ pageParam, signal }) => readLaunchTheses(launchId, pageParam, { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: ({ nextCursor }, _pages, cursor) => (nextCursor === cursor ? null : nextCursor),
    staleTime: 30_000,
  }, useAppQueryClient());
  // A post revised between two pages can be on both.
  const posts = [...new Map(read.data?.pages.flatMap(({ items }) => items.map((post) => [post.id, post] as const))).values()];
  return <TradingCoinTheses coinType={coinType} symbol={symbol} dev={dev} hasOlder={read.isPending || read.hasNextPage || posts.length > 0}
    older={(under) => <OlderTheses read={read} under={under} rows={posts.length > 0 ? <LaunchPosts posts={posts} nowMs={read.dataUpdatedAt} /> : null} />} />;
}

export function LaunchPosts({ posts, nowMs }: Readonly<{ posts: readonly PublicPost[]; nowMs: number }>) {
  return <ThesisList label="Earlier theses">{posts.map((post) => <li key={post.id}><LaunchPost post={post} nowMs={nowMs} /></li>)}</ThesisList>;
}

/** One signed post as a row of the list above it: its text is text, its evidence https links only. */
function LaunchPost({ post, nowMs }: Readonly<{ post: PublicPost; nowMs: number }>) {
  const { body, stance, evidenceLinks, postedAt, createdAt } = post;
  const wallet = writerWallet(post);
  const byline = bylineOf(post);
  return (
    <ThesisPost
      {...authorOf(post, wallet)}
      time={<DateStamp at={postedAt} displayText={bxAgo(Date.parse(postedAt), Math.max(Date.parse(postedAt), nowMs))} label="thesis time" />}
      tags={<>
        {byline ? <ThesisTag>{byline}</ThesisTag> : null}
        {stance ? <ThesisTag tone={stanceTone(stance)}>{STANCE_LABELS[stance]}</ThesisTag> : null}
      </>}
      stamp={<PostStamp post={post} />}
      body={body}
      extra={<EvidenceLinks links={evidenceLinks} />}
      aside={createdAt === postedAt ? undefined : <>Revised <DateStamp at={createdAt} label="revision time" /></>}
    />
  );
}

/** The wallet that signed the post, when Blast names it or the writer disclosed it. */
function writerWallet({ author, disclosure }: PublicPost): string | null {
  return author?.type === "address" ? author.address : disclosure.walletAddress;
}

function authorOf({ author, authorIdentityId }: PublicPost, wallet: string | null) {
  if (author?.type === "account") return thesisAuthor({
    callsign: author.callsign, display_name: author.displayName, avatar_url: author.avatarUrl, verified: author.verified, path: profilePagePath(author.callsign),
  });
  if (wallet) return walletAuthor(wallet);
  return { avatar: <AvatarBall decorative name="?" toneKey={authorIdentityId} />, author: "Anonymous" };
}

function bylineOf({ kind, authorLabels }: PublicPost): string | null {
  if (kind === "creator_update") return "Creator update";
  return kind === "creator_thesis" || authorLabels.includes("creator") ? "Creator" : null;
}

/** What Blast found in the wallet a writer disclosed. */
const HELD: Readonly<Record<Verification, string>> = {
  verified_holder: "Holder",
  not_holder: "No position",
  unavailable: "Not checked",
  not_requested: COIN_THESIS_POSITION_PRIVATE_COPY,
};

function PostStamp({ post: { author, disclosure } }: Readonly<{ post: PublicPost }>) {
  const { verification, observedAt, walletAddress } = disclosure;
  return <PositionStamp label={observedAt ? "Wallet when checked" : "Position"} figures={{ words: HELD[verification] }} live={null}
    facts={[
      ...(observedAt ? [{ label: "Checked", value: <DateStamp at={observedAt} label="check time" /> }] : []),
      // A writer shown by their wallet has it on their name.
      ...(author?.type === "account" && walletAddress ? [{ label: "Wallet", value: <CopyAddress copyLabel="Copy wallet address" inline name={shortAddress(walletAddress)} asName value={walletAddress} /> }] : []),
    ]} />;
}

function EvidenceLinks({ links }: Readonly<{ links: readonly string[] }>) {
  const shown = links.map(evidenceLink).filter((link) => link !== null);
  if (shown.length === 0) return null;
  return (
    <ul className={styles.links} aria-label="Evidence">
      {shown.map(({ href, text }) => (
        <li key={href}><a href={href} rel="nofollow noopener noreferrer ugc" target="_blank" referrerPolicy="no-referrer">{text}</a></li>
      ))}
    </ul>
  );
}
