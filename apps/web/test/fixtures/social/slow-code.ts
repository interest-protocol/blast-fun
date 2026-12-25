import { registerHooks } from "node:module";

/**
 * Holds back a part of the page that has a loader file of its own, as a slow line does: `load` answers with `code`
 * once `arrives` has. Nothing fetches it before the press (`warm`). Call it before the page is imported.
 */
export function slowCode({ loader, load, warm, code }: Readonly<{ loader: string; load: string; warm: string; code: URL }>) {
  const held = { arrives: Promise.resolve() };
  const key = `slow:${loader}`;
  Object.assign(globalThis, { [key]: held });
  const source = `export const ${load} = () => globalThis[${JSON.stringify(key)}].arrives.then(() => import(${JSON.stringify(code.href)}));
export const ${warm} = () => undefined;`;
  registerHooks({
    resolve: (specifier, context, next) => specifier.endsWith(`/${loader}`)
      ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` }
      : next(specifier, context),
  });
  return held;
}
