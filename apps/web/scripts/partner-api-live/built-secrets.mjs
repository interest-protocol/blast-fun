import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Names that hold a credential. A NEXT_PUBLIC_ value is public by design, and so is a verification key.
 * Vercel sets TURBO_CI_VENDOR_ENV_KEY to the prefix of its public variables.
 */
const CREDENTIAL = /SECRET|TOKEN|PASSWORD|PEPPER|_KEY$|^DATABASE_URL$|REDIS_URL$/;
const PUBLIC = /^NEXT_PUBLIC_|VERIFICATION_KEY$|^TURBO_CI_VENDOR_ENV_KEY$/;
/** A shorter value would match ordinary code. */
const SHORTEST = 12;

export function credentialsOf(environment) {
  return Object.entries(environment)
    .filter(([name, value]) => CREDENTIAL.test(name) && !PUBLIC.test(name) && value && value.length >= SHORTEST)
    .map(([name, value]) => [name, Buffer.from(value)]);
}

/** The names of the credentials whose value stands in a built file. Never the value or the file's text. */
export async function builtSecrets(directory, environment) {
  const credentials = credentialsOf(environment);
  const found = new Set();
  // `cache` is the build cache: it is never served.
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile() || path.startsWith(join(directory, 'cache/'))) continue;
    const content = await readFile(path);
    for (const [name, value] of credentials) if (content.includes(value)) found.add(name);
  }
  return { searched: credentials.length, found: [...found].sort() };
}
