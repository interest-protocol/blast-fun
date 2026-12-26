"use client";

import { CopyGlyph, CopySign } from "./CopySign.tsx";

const noop = () => {};

/** The row's sign before a copy, after it, and while there is nothing to copy; then the glyph alone. */
export function CopySignExample() {
  return <div>
    <CopySign copied={false} label="Copy wallet address" onCopy={noop} />
    <CopySign copied label="Copied" onCopy={noop} />
    <CopySign copied={false} disabled label="Copy wallet address" onCopy={noop} />
    <CopyGlyph copied={false} /> <CopyGlyph copied plain />
  </div>;
}
