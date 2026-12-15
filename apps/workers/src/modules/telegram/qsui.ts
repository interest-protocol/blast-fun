import type { Feed } from "./collect.ts";
import type { Post } from "./events.ts";

// Keep the original Blast identity across curve and migrated venue trades.
export const QSUI = {
  launch: "0x290be2e0c8178381b51027878b3afe73aef54820b21d044a574e4d35e79a292d",
  coinType: "0xb5d52b6fc4cfcd15ec65ebfb10437709057b0d0aa6d69f1d0f885dea9eeaceb8::qsui::QSUI",
} as const;

export function qsuiFeed(feed: string) {
  return feed === "qsui-live" || feed === "qsui-dry-run";
}

export function accepts(feed: Feed, post: Post) {
  if (!qsuiFeed(feed)) return true;
  return !post.presale && post.launch === QSUI.launch && post.coinType === QSUI.coinType &&
    (post.kind === "vesting" || post.kind === "level" || post.kind === "graduated" ||
      (post.kind === "trade" && post.trade?.side === "buy"));
}

// Telegram video IDs are scoped to one bot. Never accept a URL or a local path.
export function buyVideo(post: Post, feed?: string, video?: string) {
  if (feed === "qsui-live" && post.kind === "trade" && accepts(feed, post) &&
      video && /^[a-zA-Z0-9_-]{20,512}$/.test(video)) return { video };
}
