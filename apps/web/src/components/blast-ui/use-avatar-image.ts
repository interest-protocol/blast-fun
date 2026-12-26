"use client";

import { useState } from "react";

import { avatarImageSources, avatarSource } from "./avatar-source.ts";

/**
 * The picture to draw for a person right now, and how to report it failing.
 *
 * An X photo is stored at its original size and served at several, so a picture is a list of
 * candidates rather than one URL: each failure moves to the next, and once they are all gone the
 * caller draws whatever it falls back to. `onFailed` also has to be callable from a `ref`, because
 * an image out of the HTTP cache can be finished before React attaches `onError` and would
 * otherwise sit there broken, never reported.
 *
 * The count is held against the URL it belongs to, so a reader who changes their picture starts
 * again at its first candidate instead of inheriting the old one's failures.
 */
export function useAvatarImage(src: string | null | undefined, sourcesFor = avatarImageSources): Readonly<{ image: string | null; onFailed: () => void }> {
  const url = avatarSource(src ?? null);
  const sources = url ? sourcesFor(url) : [];
  const [failure, setFailure] = useState({ url, count: 0 });
  const count = failure.url === url ? failure.count : 0;
  if (failure.url !== url) setFailure({ url, count: 0 });
  return {
    image: sources[count] ?? null,
    onFailed: () => setFailure((current) =>
      current.url === url && current.count === count ? { url, count: count + 1 } : current),
  };
}
