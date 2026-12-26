"use client";

import { useEffect, useRef, useState } from "react";
import type { SocialApiOptions, TokenSource } from "#web/components/social/social-api.ts";

const UPLOAD_MS = 60_000;

export type PictureUpload<Stored> = Readonly<{ stored: Stored }> | Readonly<{ error: string }>;
type Send<Stored> = (options: SocialApiOptions, file: File) => Promise<PictureUpload<Stored>>;

/**
 * One picture box's upload: the picked file shows while it is sent, a new pick replaces one still on its
 * way, and every upload ends in time. `current` is the picture the box has now; a refusal goes away once
 * that changes another way, such as with a link.
 */
export function usePicturePick<Stored>({ getAccessToken, current, send, failed, onStored, onFailed }: Readonly<{
  getAccessToken: TokenSource | undefined;
  current: string | null;
  send: Send<Stored>;
  /** What to say when the upload never answers. */
  failed: string;
  onStored: (stored: Stored) => void;
  /** For a picture that counts by itself: its upload goes on when the box closes, and `open` says whether the box can still tell why it failed. */
  onFailed?: (error: string, open: boolean) => void;
}>) {
  const [preview, setPreview] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Readonly<{ text: string; current: string | null }> | null>(null);
  const request = useRef<AbortController | null>(null);
  const open = useRef(false);
  const goesOn = onFailed !== undefined;
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      if (!goesOn) request.current?.abort();
    };
  }, [goesOn]);

  async function upload(file: File) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const picked = URL.createObjectURL(file);
    setPreview(picked);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The whole upload ends in time, also when reading the picture or the session never does.
    const late = new Promise<PictureUpload<Stored>>(resolve => { timer = setTimeout(() => resolve({ error: failed }), UPLOAD_MS); });
    const sent = send({ getAccessToken: getAccessToken ?? (async () => null), signal: controller.signal }, file)
      .catch((): PictureUpload<Stored> => ({ error: failed }));
    const result = await Promise.race([sent, late]);
    clearTimeout(timer);
    URL.revokeObjectURL(picked);
    if (controller.signal.aborted) return;
    controller.abort();
    setPreview(null);
    if ("stored" in result) return onStored(result.stored);
    setRefusal({ text: result.error, current });
    onFailed?.(result.error, open.current);
  }
  function onPick(file: File) {
    setRefusal(null);
    void upload(file);
  }
  return { preview, uploading: preview !== null, error: refusal?.current === current ? refusal.text : "", onPick, clearError: () => setRefusal(null) };
}
