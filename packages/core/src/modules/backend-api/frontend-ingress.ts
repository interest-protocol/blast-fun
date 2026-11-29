import { createHash, timingSafeEqual } from "node:crypto";
import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { MINIMUM_SECRET_LENGTH } from "@blast/core/lib/config/secret.ts";
import { canonicalAddress } from "@blast/core/lib/web-security/ingress.ts";
import { isLoopbackHostname } from "@blast/core/lib/loopback.ts";

type Environment = Readonly<Record<string, string | undefined>>;

/** The visitor address Vercel writes from the connection it received; a proxy in front makes it the proxy's. */
const VERCEL_ADDRESS_HEADER = "x-vercel-forwarded-for";
/** The visitor address Cloudflare writes on requests it proxies (developers.cloudflare.com/fundamentals/reference/http-headers/). */
export const CLOUDFLARE_ADDRESS_HEADER = "cf-connecting-ip";
/**
 * Ours: the secret a Cloudflare request header rule (and the page Worker) sets
 * on every request Cloudflare proxies to Vercel. Cloudflare's IP ranges are
 * shared by every Cloudflare customer, and anyone can reach Vercel directly
 * with a made-up CF-Connecting-IP, so only this proves the request came
 * through our zone.
 */
export const CLOUDFLARE_KEY_HEADER = "x-blast-cloudflare-key";
/** The headers `frontendClientAddress` reads, for code that rebuilds a request for a relay. */
const INGRESS_HEADERS = [VERCEL_ADDRESS_HEADER, CLOUDFLARE_ADDRESS_HEADER, CLOUDFLARE_KEY_HEADER] as const;

/**
 * Where the frontend's requests arrive: behind Vercel's edge, or a local run that may use loopback fixtures.
 * `cloudflareKey` is the SHA-256 of `BLAST_CLOUDFLARE_SECRET`, or null while Cloudflare is not trusted.
 */
export type FrontendIngress = Readonly<{ vercel: boolean; localRun: boolean; cloudflareKey: Buffer | null }>;

export function isCloudflareSecret(value: string | undefined): value is string {
  // Outer whitespace is stripped from header values in transit.
  return value !== undefined && value.length >= MINIMUM_SECRET_LENGTH && /^[\x21-\x7e]+$/.test(value);
}

/** `BLAST_CLOUDFLARE_SECRET` (32+ printable characters, no spaces), unset while Cloudflare does not proxy the site. */
export function frontendIngress(environment: Environment): FrontendIngress {
  const secret = environment.BLAST_CLOUDFLARE_SECRET || undefined;
  if (secret !== undefined && !isCloudflareSecret(secret)) {
    throw new Error(`BLAST_CLOUDFLARE_SECRET must be at least ${MINIMUM_SECRET_LENGTH} printable ASCII characters with no spaces.`);
  }
  return {
    vercel: environment.VERCEL === "1",
    localRun: deploymentIdentity(environment).localRun,
    cloudflareKey: secret === undefined ? null : sha256(secret),
  };
}

/**
 * The frontend signs only a platform-written address, or a loopback local fixture.
 * On Vercel that is Cloudflare's `CF-Connecting-IP` when the request carries our
 * Cloudflare key, else Vercel's own header: grey-clouded traffic and direct hits
 * on the Vercel origin keep today's address, and a client cannot pick its own.
 * A request with the key but no valid Cloudflare address gets none.
 */
export function frontendClientAddress(request: Request, ingress: FrontendIngress): string | null {
  if (ingress.vercel) {
    if (cameThroughCloudflare(request.headers, ingress)) {
      return canonicalAddress(request.headers.get(CLOUDFLARE_ADDRESS_HEADER) ?? "");
    }
    return canonicalAddress(request.headers.get(VERCEL_ADDRESS_HEADER) ?? "");
  }
  if (ingress.localRun && isLoopbackHostname(new URL(request.url).hostname)) {
    return "127.0.0.1";
  }
  return null;
}

/** Only the headers `frontendClientAddress` reads, copied from a page request for a server-side relay read. */
export function ingressHeaders(source: Pick<Headers, "get">): Headers {
  const headers = new Headers();
  for (const name of INGRESS_HEADERS) {
    const value = source.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

function cameThroughCloudflare(headers: Headers, ingress: FrontendIngress): boolean {
  const presented = headers.get(CLOUDFLARE_KEY_HEADER);
  if (ingress.cloudflareKey === null || presented === null) return false;
  // Equal-length digests, so the comparison takes the same time whatever was sent.
  return timingSafeEqual(sha256(presented), ingress.cloudflareKey);
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}
