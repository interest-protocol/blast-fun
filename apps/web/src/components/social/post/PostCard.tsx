"use client";

import clsx from "clsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { PositionWell, type ThesisStat } from "#web/components/blast-ui/blocks/coin/PositionWell.tsx";
import { ThesisPost, ThesisTag, type ThesisAction } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { ThesisActions, ThesisProof } from "#web/components/blast-ui/blocks/coin/ThesisActions.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import type { FeedItem, FeedItemPresale, FeedItemWhy } from "@blast/core/web/contracts/items.ts";

import { encodeTradeAction } from "../coins/swap-model";
import { fetchTradeCoins } from "../coins/swap-client";
import { heldTargetOfItem, useHeldBlast } from "../commit/use-held-blast";
import { PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import { useFeedOverlays } from "../feed-ui/shell-bridge";
import { presaleHref, saleCoin } from "../feed-ui/shell-bridge-model";
import { useSocialViewer } from "../SignInGate";
import { useBoundaryClock } from "../use-boundary-clock";
import { useCoinMoves } from "./coin-moves";
import { Facepile } from "./Facepile";
import { ago, fullDate } from "./post-format";
import { canAddWhy, postMenuItems, postView, type PostBody, type PostChip, type PostCta, type PostView } from "./post-model";
import styles from "./PostCard.module.css";
import { PostFollow } from "./PostFollow";
import { ProfileActivity } from "./own-profile-activity";
import { PresaleMark } from "./PostMedia";
import { usePostActions } from "./use-post-actions";
import { RocketButton } from "./RocketButton";
import { WhyComposer } from "./WhyComposer";

/**
 * The call to action (§3.6): "Blast" opens the commit dialog, "View
 * presale" the sale dialog (their pages until either is mounted).
 *
 * "Blast" is a **hold-to-blast** target (OA-23's Feel layer,
 * `FEEL-LAYER.md` §2): a press arms at 220 ms, the amount climbs
 * $50 → $100 → $500 → $1,000 every 650 ms but never past the viewer's USDC,
 * a 40 px drag, Escape or a `pointercancel` calls it off, and the release
 * commits that amount with no dialog. A quick tap is unchanged: it opens the dialog. It is
 * `useHeldBlast` (R3-13): the Feel layer's charge, and the one commit module's
 * quote, refusals and write, crediting this post as the source.
 *
 * A sale scheduled to open later charges from its start (#588): the card's
 * clock (`nowMs`) moves on once the start passes (`useBoundaryClock`).
 */
function Cta({ cta, item, nowMs }: Readonly<{ cta: Exclude<PostCta, { kind: "buy" }>; item: FeedItem; nowMs: number }>) {
  const overlays = useFeedOverlays();
  const viewer = useSocialViewer();
  const presaleId = item.presale?.presale_id ?? "";
  const mounted = cta.kind === "commit" ? overlays.mounted.commit : overlays.mounted.sale;
  const clock = useBoundaryClock(item.presale?.start_ms, nowMs);
  // Only "Blast" charges; its commit is the commit host's, crediting this post.
  const target = useMemo(
    () => (cta.kind === "commit" && mounted ? heldTargetOfItem(item, viewer.callsign, clock) : null),
    [clock, cta.kind, item, mounted, viewer.callsign],
  );
  const held = useHeldBlast(target);
  if (!mounted) {
    return (
      <KitButtonLink className={styles.cta} href={presaleHref(presaleId)} intent>{cta.label}</KitButtonLink>
    );
  }
  // The charge's level is a custom property: it reaches the button's glow through this box, which draws nothing itself.
  return (
    <span className={styles.charge} style={held.style}>
      <KitButton
        aria-busy={held.blasting || undefined}
        aria-haspopup="dialog"
        aria-label={held.ariaLabel}
        className={clsx(styles.cta, held.className)}
        data-trade-coin={presaleId}
        onClick={() => (cta.kind === "commit" ? overlays.openCommit(item) : overlays.openSale(presaleId))}
        {...held.holdProps}
      >
        {held.label(cta.label)}
      </KitButton>
    </span>
  );
}

/** The sale's coin as the trade sheet names it (`GET /api/social/trades/coins`, public), or null when it is not listed or the read failed. */
async function tradeCoinOf(presale: NonNullable<FeedItem["presale"]>) {
  const page = await fetchTradeCoins({ q: presale.symbol }).catch(() => null);
  return page?.coins.find((coin) => coin.presale_id === presale.presale_id) ?? null;
}

/**
 * R3-83: a buy's "Buy too" (oa41's `cbuy`) opens the swap, USDC for the
 * coin, as a sale page's Buy does (`openTrade`, R3-34) with the coin chosen;
 * a visitor gets the sign-in sheet. Without a trade sheet (a page outside the
 * shell) or a listed coin, it opens the coin's sale.
 */
function BuyCta({ cta, lead }: Readonly<{ cta: Extract<PostCta, { kind: "buy" }>; /** The page's one main action. */ lead: boolean }>) {
  const overlays = useFeedOverlays();
  const run = useShellActions();
  const [busy, setBusy] = useState(false);
  const buy = async () => {
    if (!overlays.signedIn) {
      if (!overlays.openSignIn()) window.location.assign(overlays.signInHref);
      return;
    }
    setBusy(true);
    const coin = await tradeCoinOf(cta.presale).finally(() => setBusy(false));
    if (coin !== null && run("openTrade", encodeTradeAction({ side: "buy", coin }))) return;
    overlays.openSale(cta.presale.presale_id);
  };
  return (
    <KitButton aria-busy={busy || undefined} aria-haspopup="dialog" className={styles.cta} onClick={() => void buy()} variant={lead ? "primary" : undefined}>
      {cta.label}
    </KitButton>
  );
}

const VERBS: Readonly<Record<PostChip, string>> = { blast: "Blasted", claim: "Claimed", call: "Called", buy: "Bought", sell: "Sold" };

/** What the author did, as every thesis says it: "Bought $170", green a buy, red a sell. */
function actionOf(body: PostBody): ThesisAction {
  if (body.kind === "news") return { text: body.headline };
  const amount = body.amount ?? (body.presale ? `$${body.presale.symbol}` : null);
  const verb = VERBS[body.chip];
  const tone = body.chip === "sell" ? "down" : body.chip === "buy" || body.chip === "blast" ? "up" : "";
  return { text: amount ? `${verb} ${amount}` : verb, tone };
}

/** A call's price now and result, or the trade's price and the move since; none when nothing is known yet. */
function wellStats(post: PostView, alone = false): ThesisStat[] {
  if (post.call) return [{ label: "Now", value: post.call.price }, { label: "Since", value: post.call.result, tone: post.call.up ? "up" : "down" }];
  const body = post.body;
  if (body.kind !== "action") return [];
  const at = body.tail ? body.tail.replace(/^at\s+/, "") : null;
  if (!at && !body.now) return [];
  // On its own page nothing has to line up with another post, so an unknown figure takes no column.
  if (alone && !body.now) return [{ label: "At", value: at }];
  return [{ label: "At", value: at }, { label: "Since", value: body.now?.text ?? null, tone: body.now ? (body.now.up ? "up" : "down") : "flat" }];
}

/** Where a sale's links lead, and the coin they pass on. */
const saleLink = (presale: FeedItemPresale) => ({ href: presaleHref(presale.presale_id), destinationCoin: saleCoin(presale) });

/** The coin behind the thesis, in the one well: the trade's price and the move since, or a call's price now and result. */
function wellOf(post: PostView, alone: boolean): ReactNode {
  const body = post.body;
  const presale = post.call?.presale ?? (body.kind === "action" ? body.presale : null);
  if (!presale) return null;
  const stats = wellStats(post, alone);
  return (
    <PositionWell compact {...saleLink(presale)} label={[`$${presale.symbol}`, presale.name].join(", ")}
      position={{
        mark: <PresaleMark coinType={presale.coin_type} presaleId={presale.presale_id} symbol={presale.symbol} size={34} src={presale.icon_url} />,
        title: <span className="ticker">{`$${presale.symbol}`}</span>,
        sub: presale.name,
        stats,
      }} />
  );
}

/** The profile already names its author and holds the account Follow action. */
function thesisIdentity(post: PostView, item: FeedItem, alone: boolean, callsign?: string) {
  const coin = post.header.kind === "account" && post.header.callsign === callsign ? item.presale : null;
  if (!coin) return {
    avatar: <Lead post={post} />,
    author: <Author post={post} />,
    verified: verifiedOf(post),
    end: post.followCallsign ? <PostFollow callsign={post.followCallsign} /> : undefined,
    well: wellOf(post, alone),
  };
  const link = saleLink(coin);
  return {
    avatar: <Link {...link} aria-label={coin.name} className={styles.lead}><PresaleMark coinType={coin.coin_type} presaleId={coin.presale_id} symbol={coin.symbol} size={34} src={coin.icon_url} /></Link>,
    author: <Link {...link}>{coin.name} · {"$"}{coin.symbol}</Link>,
    verified: coin.verified_team === true,
    well: profileStats(post),
  };
}

function profileStats(post: PostView): ReactNode {
  const stats = wellStats(post);
  if (!stats.length) return null;
  return <div className={styles.profileStats} data-figure-line="">
    {stats.map(({ label, value, tone }) => <span key={label}>{value != null && <>{label} <b data-tone={tone}>{value}</b></>}</span>)}
  </div>;
}

function Lead({ post }: Readonly<{ post: PostView }>) {
  const lead = post.lead;
  if (lead.kind === "account") {
    return (
      <Link aria-label={lead.name} className={styles.lead} href={lead.path}>
        <AvatarBall decorative name={lead.name} src={lead.avatarUrl} toneKey={lead.callsign} />
      </Link>
    );
  }
  if (lead.kind === "presale") {
    return (
      <Link aria-label={lead.presale.name} className={styles.lead} {...saleLink(lead.presale)}>
        <PresaleMark badge coinType={lead.presale.coin_type} presaleId={lead.presale.presale_id} symbol={lead.presale.symbol} size={34} src={lead.presale.icon_url} />
      </Link>
    );
  }
  return (
    <span className={styles.lead}>
      <AvatarBall decorative name={lead.address} />
    </span>
  );
}

/** The time: a link to the transaction on the explorer, with the full date as its title. */
function Time({ post, nowMs }: Readonly<{ post: PostView; nowMs: number }>) {
  const hydrated = useHydrated();
  const title = hydrated ? fullDate(post.occurredAtMs) : `${fullDate(post.occurredAtMs, "UTC")} UTC`;
  const text = ago(post.occurredAtMs, nowMs);
  const dateTime = new Date(post.occurredAtMs).toISOString();
  const txUrl = useExplorerUrl("tx", post.txDigest);
  if (!txUrl) {
    return (
      <time dateTime={dateTime} title={title}>
        {text}
      </time>
    );
  }
  return (
    <a href={txUrl} rel="noopener noreferrer" target="_blank" title={title}>
      <time dateTime={dateTime}>{text}</time>
      <span className={styles.srOnly}> (transaction on the explorer, opens in a new tab)</span>
    </a>
  );
}

/** Who wrote it: an account's name (its profile), a presale's name (its sale), or a wallet. */
function Author({ post }: Readonly<{ post: PostView }>) {
  const header = post.header;
  if (header.kind === "account") return <Link href={header.path}>{header.name}</Link>;
  if (header.kind === "presale") return <Link {...saleLink(header.presale)}>{header.presale.name}</Link>;
  return <span className="mono">{header.short}</span>;
}

/** Short words after the name: pinned, why it is worth a look now, a big buy, and "You". */
function Tags({ item, post }: Readonly<{ item: FeedItem; post: PostView }>) {
  const ownProfileActivity = useContext(ProfileActivity)?.own;
  const own = post.header.kind === "account" && post.header.own && !ownProfileActivity;
  const big = post.body.kind === "action" && post.body.tag === "big-buy";
  return (
    <>
      {item.pinned ? <ThesisTag>Pinned by Blast</ThesisTag> : null}
      {post.context ? <ThesisTag tone="up">Big blast</ThesisTag> : null}
      {post.whyNow ? <ThesisTag>{post.whyNow}</ThesisTag> : null}
      {big ? <ThesisTag tone="up">Big buy</ThesisTag> : null}
      {own ? <ThesisTag>You</ThesisTag> : null}
    </>
  );
}

/**
 * The item's why as this card shows it: the item's, until the viewer posts
 * or deletes one here (shown at once, without a reload). A newer item from
 * the list (another why id) replaces the local one.
 */
function useLocalWhy(item: FeedItem): Readonly<{ why: FeedItemWhy | null; set: (why: FeedItemWhy | null) => void }> {
  const from = item.why?.why_id ?? null;
  const [local, setLocal] = useState<Readonly<{ from: string | null; why: FeedItemWhy | null }>>({ from, why: item.why });
  const set = (why: FeedItemWhy | null) => setLocal({ from, why });
  if (local.from !== from) {
    // State set while rendering (React's pattern for props that change): the list's newer item wins.
    setLocal({ from, why: item.why });
    return { why: item.why, set };
  }
  return { why: local.why, set };
}

/** Who came through this thesis ("6 bought too · $3.1K"). */
function Through({ post }: Readonly<{ post: PostView }>) {
  if (!post.through) return null;
  return (
    <span className={styles.thru} title="Through this thesis">
      <PeopleIcon />
      <b className={styles.num}>{post.through.people.toLocaleString("en-US")}</b> {post.throughWord}
      {post.through.volume === null ? null : (
        <span className={styles.thruAmt}>
          {" · "}
          <span className={styles.num}>{post.through.volume}</span>
        </span>
      )}
    </span>
  );
}

/** The last line's evidence: who came through this thesis, then its on-chain proof. */
function ThesisLead({ post, txHref }: Readonly<{ post: PostView; txHref: string | null }>) {
  if (!post.through && !txHref) return null;
  return <span className={styles.evidence}><Through post={post} />{txHref ? <ThesisProof href={txHref} /> : null}</span>;
}

/** A news thesis's second line, and when the sale closes. */
function NewsLine({ body }: Readonly<{ body: PostBody }>) {
  if (body.kind !== "news" || (!body.sub && body.closesAtMs === undefined)) return null;
  const closing = body.closesAtMs === undefined ? null : <>Closes <DateStamp at={body.closesAtMs} label="presale closing time" />.</>;
  return <p className={styles.sub}>{body.sub}{body.sub && closing ? " " : null}{closing}</p>;
}

/** The icons under a thesis; an item that renders nothing gets none. */
function useThesisActions(post: PostView | null, onWhyDeleted: () => void) {
  return usePostActions({
    items: post ? postMenuItems(post) : [],
    onWhyDeleted,
    postId: post?.postId ?? "",
    txDigest: post?.txDigest ?? null,
    whyId: post?.whyId ?? null,
  });
}

function verifiedOf(post: PostView) {
  return post.header.kind === "account" ? post.header.verified : post.header.kind === "presale" && post.header.presale.verified_team === true;
}

/** A post with nothing to copy, such as your own, leads to its coin on its page: to the presale while that still runs. */
function wayOn({ kind, presale }: FeedItem): Exclude<PostCta, { kind: "buy" }> | null {
  if (!presale) return null;
  const presaleId = presale.presale_id;
  return kind.startsWith("trade_") || presale.lifecycle === "migrated" ? { kind: "coin", label: "View coin", presaleId } : { kind: "view", label: "View presale", presaleId };
}

function ThesisCta({ alone, item, nowMs, post }: Readonly<{ alone: boolean; item: FeedItem; nowMs: number; post: PostView }>) {
  const cta = post.cta ?? (alone ? wayOn(item) : null);
  if (cta?.kind === "buy") return <BuyCta cta={cta} lead={alone} />;
  return cta ? <Cta cta={cta} item={item} nowMs={nowMs} /> : null;
}

/**
 * Any feed item as a thesis (`ThesisPost`, the one thesis on every page): named commits, claims
 * and trades, anonymous big commits, calls and a presale's own news, with the rocket, Follow, the
 * More menu and the call to action. Unknown kinds render nothing. All user text (names, the why)
 * is plain text, never linked.
 *
 * `nowMs` is the clock relative times count from: the server's on the first
 * render, so server and browser agree, then the list's 30 s tick.
 */
export function PostCard({ item, nowMs, variant = "feed" }: Readonly<{ item: FeedItem; nowMs: number; variant?: "feed" | "detail" }>) {
  const profile = useContext(ProfileActivity);
  const viewer = useSocialViewer();
  const why = useLocalWhy(item);
  const shown = why.why === item.why ? item : { ...item, why: why.why };
  // A why just posted here takes focus once it renders, so a screen reader reads it.
  const focusWhy = useRef(false);
  useEffect(() => {
    if (!focusWhy.current) return;
    focusWhy.current = false;
    document.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(item.entry_id)}"] article`)?.focus({ preventScroll: true });
  });
  const moves = useCoinMoves(item.kind === "trade_buy");
  const post = postView(shown, viewer.callsign, moves);
  const thesis = useThesisActions(post, () => {
    why.set(null);
    // The bin is gone with the why: keep focus on this thesis, not the page.
    document.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(item.entry_id)}"] article`)?.focus({ preventScroll: true });
  });
  if (!post) return null;
  const identity = thesisIdentity(post, item, variant === "detail", profile?.callsign);
  const action = actionOf(post.body);
  const composer = !post.why && canAddWhy(shown, viewer.callsign, nowMs) ? (
    <WhyComposer entryId={post.entryId} kind={item.kind} onPosted={(created) => {
      focusWhy.current = true;
      why.set(created);
    }} />
  ) : null;
  return (
    <div className={clsx(styles.thesis, variant === "detail" && styles.detail)} data-entry-id={post.entryId} data-kind={item.kind}>
      <ThesisPost
        focusable
        {...identity}
        time={<Time nowMs={nowMs} post={post} />}
        tags={<Tags item={item} post={post} />}
        action={action}
        body={post.why}
        extra={(
          <>
            <NewsLine body={post.body} />
            {post.backers ? <Facepile list={post.backers.list} participants={post.backers.participants} presaleId={post.backers.presaleId} /> : null}
            {composer}
          </>
        )}
        lead={<ThesisLead post={post} txHref={thesis.txHref} />}
        actions={(
          <>
            <ThesisActions {...thesis.actions} />
            <RocketButton count={post.rockets} entryId={post.entryId} />
          </>
        )}
        buy={<ThesisCta alone={variant === "detail"} item={item} nowMs={nowMs} post={post} />}
      />
    </div>
  );
}
