import { likeSchema, type HistoryLike } from "@blast/core/web/contracts/history.ts";
import { socialItemPath, socialItemResponseSchema } from "@blast/core/web/contracts/item-routes.ts";
import { isHistorySyncEnabled } from "#web/lib/site.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { callSocialApi, type TokenSource } from "../social-api.ts";
import { fetchViewerState } from "../viewer-state-client.ts";

// Device visits stay local. Never replay a browser's history into an account.
export const syncHistory = isHistorySyncEnabled();
const recentLikes = likeSchema.pick({ id: true, at: true }).array().max(5);
const key = (owner: string) => "blast.history.likes.v1/" + owner;

function readIds(owner: string) {
  try {
    return recentLikes.parse(JSON.parse(readBrowserStorage("local", key(owner)) ?? "[]"));
  } catch {
    return [];
  }
}

// Keep only confirmed IDs. A removed or hidden post's content must never be retained.
export function rememberRocket(owner: string, id: string, on: boolean) {
  if (syncHistory) return;
  const rest = readIds(owner).filter(item => item.id !== id);
  const items = on ? [{ id, at: Date.now() }, ...rest].slice(0, 5) : rest;
  writeBrowserStorage("local", key(owner), JSON.stringify(items));
}

export async function deviceLikes(owner: string, getAccessToken: TokenSource, signal: AbortSignal): Promise<HistoryLike[]> {
  const ids = readIds(owner);
  if (!ids.length) return [];
  const state = await fetchViewerState({ getAccessToken, signal, request: { entry_ids: ids.map(row => row.id) } });
  if (state.status !== "ok") throw new Error("Likes unavailable");
  const liked = ids.filter(row => state.state.reactions[row.id]?.includes("rocket"));
  const posts = await Promise.all(liked.map(async ({ id, at }) => {
    const result = await callSocialApi({ getAccessToken: async () => null, signal }, socialItemPath(id), { method: "GET" }, socialItemResponseSchema);
    if (result.status !== "ok") {
      if (result.httpStatus === 404) return [];
      throw new Error("Post unavailable");
    }
    const { item } = result.body;
    if (item.entry_id !== id) return [];
    return [{ id, at, author: item.actor?.type === "account" ? item.actor.callsign : null,
      symbol: item.presale?.symbol ?? null, text: item.why?.text ?? item.kind.replaceAll("_", " ") }];
  }));
  return posts.flat();
}
