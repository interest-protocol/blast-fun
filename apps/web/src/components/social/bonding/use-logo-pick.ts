"use client";

import { useEffect, useRef, useState } from "react";
import type { LogoPick } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { uploadCoinLogo, UPLOAD_FAILED, type LogoUpload } from "./coin-logo.ts";

const UPLOAD_MS = 60_000;

/**
 * The logo box's upload. The picked file shows while it is sent; then its stored address becomes the
 * draft's logo and the box draws that one, so what is seen is what gets signed.
 */
export function useLogoPick(getAccessToken: TokenSource | undefined, iconUrl: string, onStored: (url: string) => void): LogoPick {
  const [preview, setPreview] = useState<string | null>(null);
  // A refusal goes away once the logo is changed another way, such as with a link.
  const [refusal, setRefusal] = useState<Readonly<{ text: string; iconUrl: string }> | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => request.current?.abort(), []);

  async function upload(file: File) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPreview(URL.createObjectURL(file));
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The whole upload ends in time, also when reading the picture or the session never does.
    const late = new Promise<LogoUpload>(resolve => { timer = setTimeout(() => resolve({ error: UPLOAD_FAILED }), UPLOAD_MS); });
    const sent = uploadCoinLogo({ getAccessToken: getAccessToken ?? (async () => null), signal: controller.signal }, file)
      .catch((): LogoUpload => ({ error: UPLOAD_FAILED }));
    const result = await Promise.race([sent, late]);
    clearTimeout(timer);
    if (controller.signal.aborted) return;
    controller.abort();
    setPreview(null);
    if ("error" in result) setRefusal({ text: result.error, iconUrl });
    else onStored(result.url);
  }
  function onPick(file: File) {
    setRefusal(null);
    void upload(file);
  }
  return { preview, uploading: preview !== null, error: refusal?.iconUrl === iconUrl ? refusal.text : "", onPick };
}
