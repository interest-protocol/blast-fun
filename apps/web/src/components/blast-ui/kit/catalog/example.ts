import type { ReactNode } from "react";

/**
 * One state of a Blast UI component or block, shown alone by the dev catalog
 * (`/dev/ui`, never in production). Each `<Name>.example.tsx` default-exports
 * an array of these; `scripts/generate-ui-catalog.mjs` reads `id`, `title` and
 * `frame` as written, so they stay string literals. Board sample data lives
 * only in example files.
 */
export type KitExample = Readonly<{
  /** Kebab-case and unique across the catalog: the frame's address, `/dev/ui/frame/<id>`. */
  id: string;
  title: string;
  /** The widths the catalog shows it at: the phone board's 390 px, the desktop board's 1440 px, or both. */
  frame: "phone" | "desktop" | "both";
  render: () => ReactNode;
  /** The catalog's iframe height in CSS px, when the default does not fit the example. */
  height?: number;
}>;

/**
 * Where an example's component lives: Layer 2 components (`kit/`), Layer 3 blocks (`blocks/`),
 * or a feature screen outside `blast-ui` (`src/app/dev/ui/screens/`).
 */
export type KitSource = Readonly<{
  component: string;
  /** Relative to `apps/web`. */
  path: string;
  layer: 2 | 3 | "screen";
}>;

export type CatalogExample = KitExample & Readonly<{ source: KitSource }>;

/** Tags one example file's examples with their component, for the generated registry. */
export function withSource(examples: readonly KitExample[], source: KitSource): CatalogExample[] {
  return examples.map((example) => ({ ...example, source }));
}
