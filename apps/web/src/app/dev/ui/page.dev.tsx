import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { CATALOG_PATH } from "#web/components/blast-ui/kit/catalog/enabled.ts";
import type { CatalogExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { catalogExamples } from "#web/components/blast-ui/kit/catalog/registry.gen.ts";
import { webConfig } from "#web/lib/server-config.ts";

import { screenExamples } from "./screens/screens.dev.tsx";

import styles from "./catalog.module.css";

export const metadata: Metadata = { title: "UI catalog", robots: { index: false, follow: false } };

const SOURCE_DIRS = /^src\/(?:components\/blast-ui|app\/dev\/ui)\//;
const LAYERS = [
  { layer: 2, heading: "Layer 2: components" },
  { layer: 3, heading: "Layer 3: blocks" },
  { layer: "screen", heading: "Feature screens" },
] as const;
// The boards' widths; the desktop frames are drawn at half size (catalog.module.css).
const WIDTHS = { phone: 390, desktop: 1440 } as const;
const DEFAULT_HEIGHT = 360;
const THEMES = ["dark", "light"] as const;

type Group = Readonly<{ anchor: string; component: string; path: string; layer: CatalogExample["source"]["layer"]; examples: CatalogExample[] }>;

/** Examples grouped by component file, in the registry's order (layer, then path). */
function groups(examples: readonly CatalogExample[]): Group[] {
  const byPath = new Map<string, Group>();
  for (const example of examples) {
    const { component, path, layer } = example.source;
    const group = byPath.get(path) ?? { anchor: path.replace(SOURCE_DIRS, "").replace(/(?:\.dev)?\.tsx$/, ""), component, path, layer, examples: [] };
    group.examples.push(example);
    byPath.set(path, group);
  }
  return [...byPath.values()];
}

function frames(example: CatalogExample) {
  const kinds = example.frame === "both" ? (["phone", "desktop"] as const) : [example.frame];
  return kinds.flatMap((kind) => THEMES.map((theme) => ({ kind, theme })));
}

/**
 * Every Blast UI catalog example in iframes at the boards' widths, dark and
 * light. Local runs and dev.blast.fun only: production answers 404.
 */
export default async function CatalogIndex() {
  // Read per request, so a build never bakes the production decision in.
  await connection();
  if (!webConfig().catalog) notFound();
  const all = groups([...catalogExamples, ...screenExamples]);

  return (
    <main className={styles.page}>
      <h1>Blast UI catalog</h1>
      <p>
        {catalogExamples.length} examples and {screenExamples.length} feature screens. The list for agents is{" "}
        <code>src/components/blast-ui/CATALOG.md</code>; each
        frame opens alone at <code>{CATALOG_PATH}/frame/&lt;id&gt;?theme=dark|light</code>.
      </p>
      {LAYERS.map(({ layer, heading }) => {
        const inLayer = all.filter((group) => group.layer === layer);
        return (
          <section key={layer}>
            <h2>{heading}</h2>
            {inLayer.length === 0 ? <p>None yet.</p> : null}
            {inLayer.map((group) => (
              <section className={styles.component} id={group.anchor} key={group.path}>
                <h3>
                  <Link href={`#${group.anchor}`}>{group.component}</Link> <code>{group.path}</code>
                </h3>
                {group.examples.map((example) => (
                  <article className={styles.example} key={example.id}>
                    <h4>
                      {example.title} <code>{example.id}</code>
                    </h4>
                    <div className={styles.frames}>
                      {frames(example).map(({ kind, theme }) => {
                        const src = `${CATALOG_PATH}/frame/${example.id}?theme=${theme}`;
                        return (
                          <figure className={styles.figure} key={`${kind}-${theme}`}>
                            <figcaption>
                              <Link href={src}>
                                {kind} {WIDTHS[kind]} · {theme}
                              </Link>
                            </figcaption>
                            <iframe
                              className={kind === "desktop" ? styles.desktop : styles.phone}
                              height={example.height ?? DEFAULT_HEIGHT}
                              loading="lazy"
                              src={src}
                              title={`${example.title}, ${kind}, ${theme}`}
                              width={WIDTHS[kind]}
                            />
                          </figure>
                        );
                      })}
                    </div>
                  </article>
                ))}
              </section>
            ))}
          </section>
        );
      })}
    </main>
  );
}
