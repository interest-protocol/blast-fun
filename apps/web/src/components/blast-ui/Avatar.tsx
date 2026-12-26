"use client";

import clsx from "clsx";
import { useState, type ComponentProps, type ReactNode } from "react";

import balls from "./kit/AvatarBall.module.css";
import { personTone } from "./kit/person-tone.ts";
import { SkeletonBox } from "./Skeleton";

import styles from "./Avatar.module.css";
import { useAvatarImage } from "./use-avatar-image";

type AvatarPhotoProps = Pick<ComponentProps<"img">, "className" | "decoding" | "height" | "loading" | "width"> & Readonly<{
  src: string;
  onFailed: () => void;
  placeholder?: ReactNode;
  relaxedCrop?: boolean;
}>;

/** Keep the placeholder behind the photo so a server-rendered image can paint before hydration. */
export function AvatarPhoto({ src, onFailed, placeholder, relaxedCrop, ...imageProps }: AvatarPhotoProps) {
  const [ready, setReady] = useState(false);
  return (
    <>
      {!ready ? placeholder : null}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        {...imageProps}
        alt=""
        data-photo-pending={placeholder && !ready ? "" : undefined}
        data-relaxed-crop={relaxedCrop || undefined}
        onError={onFailed}
        onLoad={placeholder ? () => setReady(true) : undefined}
        ref={(image) => {
          if (!image?.complete) return;
          if (!image.naturalWidth) onFailed();
          else if (placeholder) setReady(true);
        }}
        referrerPolicy="no-referrer"
        src={src}
      />
    </>
  );
}

export type AvatarProps = Readonly<{ accountId: string; avatarUrl: string | null; size?: number }>;

/** A callsign's first letter. An account known only by its id has no letter to show. */
function initial(seed: string): string {
  return /^(?:did:|[0-9a-f]{8}-)/.test(seed) ? "" : [...seed.replace(/^@/, "")][0] ?? "";
}

/**
 * A Blast Account's avatar, `size` CSS pixels wide. An `https` avatar renders
 * as given (an X photo tries its original, then its 400 px size);
 * an account without one (or with an unusable or failing one) gets the same letter on a tint as `AvatarBall`,
 * picked from its callsign, so the same account always looks the same. Decorative: the name next to it says who.
 */
export function Avatar({
  accountId,
  avatarUrl,
  size = 32,
  ring,
  relaxedCrop = false,
}: AvatarProps & Readonly<{ ring?: { edition: string; source: string }; relaxedCrop?: boolean }>) {
  const { image: src, onFailed: failed } = useAvatarImage(avatarUrl);
  const avatar = src ? (
      <AvatarPhoto
        className={styles.avatar}
        decoding="async"
        height={size}
        key={src}
        loading="lazy"
        onFailed={failed}
        placeholder={relaxedCrop ? <SkeletonBox className={styles.photoPlaceholder} round /> : undefined}
        relaxedCrop={relaxedCrop}
        src={src}
        width={size}
      />
    ) : (
    <svg
      aria-hidden="true"
      className={clsx(styles.avatar, balls.ball)}
      data-avatar="generated"
      data-tone={personTone(accountId)}
      height={size}
      viewBox="0 0 40 40"
      width={size}
    >
      <rect className={styles.tint} height="40" width="40" />
      <text className={styles.letter} fontSize="15" dominantBaseline="central" textAnchor="middle" x="20" y="20">{initial(accountId)}</text>
    </svg>
  );
  return ring ? (
    <span aria-hidden="true" className={styles.ring} data-card-edition={ring.edition}>
      {avatar}
      {/* This ring is extracted from the approved card's frame gradient. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt="" className={styles.ringArtwork} height={size} src={ring.source} width={size} />
    </span>
  ) : avatar;
}
