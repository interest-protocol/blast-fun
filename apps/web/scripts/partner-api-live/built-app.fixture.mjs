import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A temporary app folder whose `.next` holds the given files; null leaves `.next` out. */
export async function builtApp(t, files = {}) {
  const app = await mkdtemp(join(tmpdir(), 'blast-built-app-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  if (files === null) return app;
  await mkdir(join(app, '.next'));
  for (const [name, content] of Object.entries(files)) {
    const path = join(app, '.next', name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  return app;
}
