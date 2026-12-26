"use client";

import { useEffect, useRef, useState } from "react";
import type { LogoPick } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { uploadCoinLogo } from "./coin-logo.ts";

/** The logo box's upload: the picked file shows at once, and its stored address becomes the draft's logo. */
export function useLogoPick(getAccessToken: TokenSource | undefined, iconUrl: string, onStored: (url: string) => void): LogoPick {
  const [pick, setPick] = useState<Readonly<{ preview: string; url: string | null }> | null>(null);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const preview = pick?.preview;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => request.current?.abort(), []);

  async function upload(file: File) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setPick({ preview: URL.createObjectURL(file), url: null });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
    const result = await uploadCoinLogo({ getAccessToken: getAccessToken ?? (async () => null), signal }, file);
    if (controller.signal.aborted) return;
    if ("error" in result) {
      setPick(null);
      setError(result.error);
      return;
    }
    setPick(current => current && { ...current, url: result.url });
    onStored(result.url);
  }
  const uploading = pick !== null && pick.url === null;
  // A link typed after an upload replaces it, so its picture shows instead of the file's.
  const shown = pick && (uploading || pick.url === iconUrl) ? pick.preview : null;
  return { preview: shown, uploading, error, onPick: file => void upload(file) };
}
