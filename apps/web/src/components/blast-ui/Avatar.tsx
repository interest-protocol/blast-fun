"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

import { IdentityGradient } from "./IdentityGradient";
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

/**
 * A Blast Account's avatar, `size` CSS pixels wide. An `https` avatar renders
 * as given (an X photo tries its original, then its 400 px size);
 * an account without one (or with an unusable or failing one) gets a generated default:
 * a colorful gradient derived from its account id, so the same
 * account always looks the same. Decorative: the name next to it says who.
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
      className={styles.avatar}
      data-avatar="generated"
      height={size}
      viewBox="0 0 1 1"
      width={size}
    >
      <IdentityGradient identity={accountId} />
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
