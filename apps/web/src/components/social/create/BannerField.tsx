"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { SALE_COVER_MAX_BYTES } from "@blast/core/web/contracts/sales.ts";

import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { FileField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Spinner } from "#web/components/blast-ui/kit/Spinner.tsx";
import { FactRows } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { COVER_GUIDE, coverHint } from "./create-field-model";
import { UploadIcon } from "#web/components/blast-ui/Icons.tsx";
import { createSlots, cx } from "./cx";

/** What a coin or a presale stores of its banner, and the file on its way to the server. */
type Banner = Readonly<{
  cover: Readonly<{ url: string; source?: Readonly<{ width: number; height: number }> | null }> | null;
  coverPreview: string | null;
}>;

/** Reads a picked image's own size in the browser. Returns how to stop. */
function inspectBanner(file: File, onHint: (hint: string | null) => void): () => void {
  const url = URL.createObjectURL(file);
  const image = new Image();
  let active = true;
  image.onload = () => { if (active) onHint(coverHint(image.naturalWidth, image.naturalHeight)); };
  image.onerror = () => { if (active) onHint(null); };
  image.src = url;
  return () => {
    active = false;
    image.onload = null;
    image.onerror = null;
    image.removeAttribute("src");
    URL.revokeObjectURL(url);
  };
}

/** A small or badly shaped image is named, never refused. After a reload the size comes from the stored upload, where it was recorded. */
function useBannerHint(source: Readonly<{ width: number; height: number }> | null, maxBytes: number) {
  const [hint, setHint] = useState<string | null>(null);
  // Until a banner is picked or removed here, the note is the stored one's.
  const [picked, setPicked] = useState(false);
  const inspection = useRef<(() => void) | null>(null);
  useEffect(() => () => inspection.current?.(), []);
  function reset(): void {
    inspection.current?.();
    inspection.current = null;
    setPicked(true);
    setHint(null);
  }
  function inspect(file: File): void {
    reset();
    if (file.size <= maxBytes) inspection.current = inspectBanner(file, setHint);
  }
  const stored = source ? coverHint(source.width, source.height) : null;
  return { hint: picked ? hint : stored, inspect, reset };
}

const COVER_MAX_MB = SALE_COVER_MAX_BYTES / 1_000_000;

/** What fits the frame, or what is wrong with the picture in it. Keeps its height in every state. */
function BannerNote({ compact, maxMb, shown, hint, error }: Readonly<{ compact: boolean; maxMb: number; shown: boolean; hint: string | null; error: string }>) {
  const size = `${COVER_GUIDE.width} × ${COVER_GUIDE.height} px`;
  const problem = shown ? hint : null;
  if (compact) return <p className={cx("cr-cover-note")} data-tone={error ? "bad" : undefined} role="status">
    {error || `Goes live at once. ${problem ?? `${size} fits best, up to ${maxMb} MB`}`}
  </p>;
  return <FactRows aria-label="Banner size" rows={[
    { label: "Best size", value: size },
    { label: "File", value: `JPG, PNG or WebP, ${maxMb} MB` },
    // Always a row, so a picture that lands or leaves moves nothing under it.
    problem ? { label: "Yours", value: problem, tone: "warn" as const } : { label: "Yours", value: shown ? "Added" : "None yet" },
  ]} />;
}

/**
 * The picture across the top of a coin's or a presale's page, at the 3:1 it is stored and shown at, with the part a
 * phone keeps outlined. The empty frame is the upload button and holds the picture's place, so nothing moves when it lands.
 * A form that needs a signed-in creator stops a press on `data-cr-upload` and opens sign-in instead.
 */
export function BannerField({ state: { cover, coverPreview }, busy = false, disabled = false, compact = false, maxMb = COVER_MAX_MB, error = "", onPick, onRemove }: Readonly<{
  state: Banner;
  /** The banner is being removed. */
  busy?: boolean;
  disabled?: boolean;
  /** Among a live coin's other fields, where it saves by itself: one note says so, instead of the facts. */
  compact?: boolean;
  /** The largest file the form takes. */
  maxMb?: number;
  /** Why the last change was refused; `compact` shows it in the note's place. */
  error?: string;
  onPick?: (file: File) => void;
  onRemove?: () => void;
}>) {
  const input = useRef<HTMLInputElement>(null);
  const { hint, inspect, reset } = useBannerHint(cover?.source ?? null, maxMb * 1_000_000);
  const shown = coverPreview ?? cover?.url ?? null;
  const uploading = coverPreview !== null;
  const off = disabled || busy || uploading;

  function choose(): void {
    input.current?.click();
  }

  function pick(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    inspect(file);
    onPick?.(file);
  }

  function remove(): void {
    reset();
    onRemove?.();
  }

  return (
    <div className={cx("cr-cover")}>
      <div className={cx("cr-cover-head")}>
        <span className={cx("cr-label")}>Banner</span>
        {shown ? <span className={cx("cr-cover-actions")}>
          <KitButton aria-label="Replace banner" data-cr-upload="" disabled={off} onClick={choose} size="xs">Replace</KitButton>
          <KitButton aria-label="Remove banner" disabled={off || !cover} onClick={remove} size="xs">Remove</KitButton>
        </span> : null}
      </div>
      <FileField accept="image/png,image/jpeg,image/webp" disabled={off} hidden onChange={pick} ref={input} />
      {shown ? <div aria-busy={uploading || busy} className={cx(createSlots.banner, "has-cover")}>
        {/* eslint-disable-next-line @next/next/no-img-element -- the stored banner, or the picked file while it uploads */}
        <img alt="Banner preview" height={512} src={shown} width={1_536} />
        <SafeArea />
        {uploading || busy ? <span className={cx("cr-cover-busy")}><Spinner /></span> : null}
      </div> : <BoardAction aria-label="Upload banner" className={cx(createSlots.banner)} data-cr-upload="" disabled={off} onClick={choose} surface="plain">
        <SafeArea />
        <span className={cx("cr-cover-empty")}><UploadIcon strokeWidth={2} />Upload banner</span>
      </BoardAction>}
      <BannerNote compact={compact} maxMb={maxMb} shown={shown !== null} hint={hint} error={error} />
    </div>
  );
}

function SafeArea() {
  return <>
    <span aria-hidden="true" className={cx("cr-safe")} />
    <span aria-hidden="true" className={cx("cr-safe-label")}>Shown on phones</span>
  </>;
}
