"use client";

import { CSPProvider } from "@base-ui/react/csp-provider";
import { MotionConfig } from "motion/react";
import { useState, type ReactNode } from "react";

import { documentNonce } from "./document-nonce.ts";
import { StyleNonceContext } from "./style-nonce";

/**
 * The UI libraries' CSP and motion wiring, once per Blast UI root (OA-28,
 * `docs/product/social-feed/ui-libraries.md`):
 *
 * - base-ui's `CSPProvider` puts the nonce on the pre-hydration `<script>` of
 *   Tabs.Indicator and Slider.Thumb, and `disableStyleElements` stops the
 *   `<style precedence>` its ScrollArea and Select would render: React drops
 *   the nonce from such a style in server HTML, so `library-csp.css` carries
 *   that rule statically;
 * - motion's `MotionConfig` puts it on the `<style>` `AnimatePresence
 *   mode="popLayout"` inserts, and `reducedMotion="user"` turns transform and
 *   layout animations into instant changes when the reader asks for reduced
 *   motion;
 * - `StyleNonceContext` hands it to the rest (`DragDropProvider` from this
 *   folder).
 *
 * The nonce stays the document's. A `router.refresh()`, or a navigation that mounts this layout, brings it another request's
 * nonce, which the document's policy does not list: a `<style>` written with that one is refused, and NumberFlow, whose
 * digits are each a hidden strip of all ten, showed "$329" as "$012345678901234567890123456789".
 *
 * It renders no element of its own.
 */
export function LibraryProviders({ nonce, children }: Readonly<{ nonce: string | null; children: ReactNode }>) {
  const [value] = useState(() => documentNonce(nonce) ?? undefined);
  return (
    <StyleNonceContext value={value}>
      <CSPProvider disableStyleElements nonce={value}>
        <MotionConfig nonce={value} reducedMotion="user">
          {children}
        </MotionConfig>
      </CSPProvider>
    </StyleNonceContext>
  );
}
