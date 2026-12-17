"use client";

/*
 * Client wrappers for the Posts tab examples: they hold what a press changes (open post, rockets,
 * the copied link, a reply draft, a buy in flight) so every control in the catalog answers, and
 * replay sample trades on a coin well in the live demo. Examples only.
 */
import { useEffect, useState } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import type { CurveSignal, PostHandlers, PostReply, PostView } from "./post.ts";
import { newPostsWords } from "./post.ts";
import { CurveSignalCard } from "./CurveSignalCard.tsx";
import { DesktopPost } from "./DesktopPost.tsx";
import { PhonePost } from "./PhonePost.tsx";
import { PostsPanel, type PostsPanelProps, type PostsSort } from "./PostsPanel.tsx";
import { PostsRail } from "./PostsRail.tsx";

type Local = Readonly<{
  open: string | null;
  rocketed: ReadonlySet<string>;
  shared: string | null;
  buying: string | null;
  drafts: ReadonlyMap<string, string>;
  sent: ReadonlyMap<string, readonly PostReply[]>;
  trades: ReadonlySet<string>;
}>;

/** The boards' replies under an open post. */
const SAMPLE_REPLIES: readonly PostReply[] = [
  { id: "r1", who: "Ivy", ago: "14m", text: "Liquidity lock is what sold me.", toneKey: "Ivy", tone: "warn" },
  { id: "r2", who: "Tess", ago: "40m", text: "When Cetus?", toneKey: "Tess", tone: "cyan" },
  { id: "r3", who: "Reed", ago: "9m", text: "Bought a bit more on this.", toneKey: "Reed", tone: "cyan" },
];

/** The posts with the local presses applied. */
function applied(posts: readonly PostView[], local: Local, withReplies: boolean): PostView[] {
  return posts.map((post) => {
    const rocketed = local.rocketed.has(post.id);
    const sent = local.sent.get(post.id) ?? [];
    return {
      ...post,
      open: local.open === post.id,
      rockets: { count: post.rockets.count + (rocketed ? 1 : 0), pressed: rocketed },
      shared: local.shared === post.id,
      moreTrades: post.moreTrades && { ...post.moreTrades, open: local.trades.has(post.id) },
      quickBuy: post.quickBuy ? { ...post.quickBuy, busy: local.buying === post.id } : null,
      replies: post.replies && withReplies
        ? { ...post.replies, count: post.replies.count + sent.length, shown: [...sent, ...SAMPLE_REPLIES].slice(0, 3), draft: local.drafts.get(post.id) ?? "" }
        : post.replies && { ...post.replies, draft: local.drafts.get(post.id) ?? "" },
    };
  });
}

/** Top: most rockets first, newest first among equals (the posts come newest first). */
function ranked(posts: readonly PostView[], sort: PostsSort): readonly PostView[] {
  return sort === "top" ? [...posts].sort((a, b) => b.rockets.count - a.rockets.count) : posts;
}

type Start = Readonly<{
  open?: string | null;
  rocketed?: readonly string[];
  shared?: string | null;
  buying?: string | null;
  draft?: string;
  /** Open posts show sample replies. */
  replies?: boolean;
}>;

/** The presses on sample posts, held locally, and the handlers that make them. */
function usePresses(posts: readonly PostView[], { open = null, rocketed = [], shared = null, buying = null, draft, replies = true }: Start) {
  const [local, setLocal] = useState<Local>(() => ({
    open, rocketed: new Set(rocketed), shared, buying, drafts: new Map(open && draft ? [[open, draft]] : []), sent: new Map(), trades: new Set(),
  }));
  const set = (change: (now: Local) => Partial<Local>) => setLocal((now) => ({ ...now, ...change(now) }));
  const handlers: PostHandlers = {
    onToggle: (id) => set((now) => ({ open: now.open === id ? null : id })),
    onRocket: (id) => set((now) => {
      const next = new Set(now.rocketed);
      if (!next.delete(id)) next.add(id);
      return { rocketed: next };
    }),
    onShare: (id) => {
      set(() => ({ shared: id }));
      setTimeout(() => set((now) => ({ shared: now.shared === id ? null : now.shared })), 1400);
    },
    onBuy: (id) => {
      set(() => ({ buying: id }));
      setTimeout(() => set(() => ({ buying: null })), 1200);
    },
    onToggleTrades: (id) => set((now) => {
      const next = new Set(now.trades);
      if (!next.delete(id)) next.add(id);
      return { trades: next };
    }),
    onDraft: (id, text) => set((now) => ({ drafts: new Map(now.drafts).set(id, text) })),
    onSend: (id) => set((now) => {
      const text = (now.drafts.get(id) ?? "").trim();
      if (!text) return {};
      const reply: PostReply = { id: `mine-${Date.now()}`, who: "You", ago: "now", text, toneKey: "you", tone: "violet" };
      return { sent: new Map(now.sent).set(id, [reply, ...(now.sent.get(id) ?? [])]), drafts: new Map(now.drafts).set(id, "") };
    }),
  };
  return { posts: applied(posts, local, replies), handlers, open: (id: string) => set(() => ({ open: id })) };
}

/** Sample cards alone, in the board's list (`hp-grid`). */
export function PostCardsExample({ frame, posts, ...start }: Start & Readonly<{ frame: "desktop" | "phone"; posts: readonly PostView[] }>) {
  const pressed = usePresses(posts, start);
  const Post = frame === "desktop" ? DesktopPost : PhonePost;
  return (
    <>
      <KitDefs />
      <div className="hp-grid">
        {pressed.posts.map((post) => <Post handlers={pressed.handlers} key={post.id} post={post} />)}
      </div>
    </>
  );
}

export function PostsExample({ frame, posts, signals, newPosts = null, sort: initialSort = "latest", more = true, loading, empty, talk, calls, defs = true, ...start }: Start & Readonly<{
  frame: "desktop" | "phone";
  posts: readonly PostView[];
  /** Market signals between the posts, as the Signals sort shows them. */
  signals?: readonly CurveSignal[];
  newPosts?: readonly PostView[] | null;
  sort?: PostsSort;
  more?: boolean;
  loading?: boolean;
  empty?: string;
  talk?: PostsPanelProps["talk"];
  calls?: PostsPanelProps["calls"];
  /** Draws the shared gradients; off inside the phone stage, which draws them. */
  defs?: boolean;
}>) {
  const [sort, setSort] = useState<PostsSort>(initialSort);
  const [waiting, setWaiting] = useState(newPosts);
  const [shown, setShown] = useState(posts);
  const pressed = usePresses(shown, start);
  const list = ranked(pressed.posts, frame === "desktop" ? sort : "latest");
  return (
    <>
      {defs ? <KitDefs /> : null}
      <PostsPanel calls={calls} empty={empty} frame={frame} handlers={pressed.handlers} loading={loading} more={more}
        newPosts={waiting?.length ? newPostsWords(waiting.length) : null} posts={list} signals={signals} sort={sort} talk={talk}
        onOpenCall={pressed.open} onSort={setSort}
        onShowNew={() => {
          setShown((now) => [...(waiting ?? []).map((post) => ({ ...post, fresh: true })), ...now]);
          setWaiting(null);
        }} />
    </>
  );
}

const TRADES = [
  { cap: "$48.9K", change: "+14.0%" },
  { cap: "$49.6K", change: "+15.7%" },
  { cap: "$49.1K", change: "+14.5%" },
  { cap: "$51.2K", change: "+19.4%" },
] as const;

/** The first post's coin taking a sample trade every two seconds: its market cap and change roll. */
export function LivePostsExample({ frame, posts, defs }: Readonly<{ frame: "desktop" | "phone"; posts: readonly PostView[]; defs?: boolean }>) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setN((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, []);
  const first = posts[0]!;
  const trade = n ? TRADES[(n - 1) % TRADES.length]! : null;
  const before = n > 1 ? TRADES[(n - 2) % TRADES.length]! : null;
  const coin = first.coin && trade
    ? {
      ...first.coin, tick: n, marketCap: trade.cap, change: { text: trade.change, dir: "up" as const },
      before: { marketCap: before?.cap ?? first.coin.marketCap ?? undefined, change: before?.change ?? first.coin.change?.text },
    }
    : first.coin;
  return <PostsExample defs={defs} frame={frame} more={false} posts={[{ ...first, coin }, ...posts.slice(1, 3)]} />;
}

/** The rail alone; a call's press is a no-op here (in the panel it opens the post). */
export function RailExample({ talk, calls }: Readonly<{ talk: PostsPanelProps["talk"]; calls: PostsPanelProps["calls"] }>) {
  return (
    <>
      <KitDefs />
      <PostsRail calls={calls ?? []} onOpenCall={() => undefined} talk={talk ?? []} />
    </>
  );
}

/** Signals alone, in the feed's list, each answering its presses. */
export function SignalsExample({ frame, signals, detailsOpen }: Readonly<{ frame: "desktop" | "phone"; signals: readonly CurveSignal[]; detailsOpen?: boolean }>) {
  const pressed = usePresses([], {});
  return (
    <>
      <KitDefs />
      <div className="hp-grid">
        {signals.map((signal) => <CurveSignalCard detailsOpen={detailsOpen} frame={frame} handlers={pressed.handlers} key={signal.id} signal={signal} />)}
      </div>
    </>
  );
}

/** A post's last line alone: what the trades say, then the actions and the buy. */
export function TradesExample({ frame, post }: Readonly<{ frame: "desktop" | "phone"; post: PostView }>) {
  const pressed = usePresses([post], {});
  return <PostCardsExample frame={frame} posts={pressed.posts} />;
}
