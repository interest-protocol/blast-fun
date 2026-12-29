import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { canonicalAddress } from "@blast/core/lib/web-security/ingress.ts";
import { isLoopbackHostname } from "@blast/core/lib/loopback.ts";

type Environment = Readonly<Record<string, string | undefined>>;

/** The visitor address Vercel writes from the connection it received. */
const VERCEL_ADDRESS_HEADER = "x-vercel-forwarded-for";
/** The country Vercel finds for that address. A VPN changes it, so it is a rule for honest visitors, not a proof. */
const VERCEL_COUNTRY_HEADER = "x-vercel-ip-country";

/**
 * Address claims and proxy keys a client can write itself. Relays drop them
 * before forwarding, so no service behind the web app trusts one. Cloudflare's
 * names stay on the list after the site stopped using Cloudflare: a client can
 * still send them.
 */
export const CLIENT_ADDRESS_HEADERS: readonly string[] = [
  "forwarded",
  "x-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
  "x-blast-cloudflare-key",
];

/**
 * The address a shared page copy's render signs (see the header of
 * apps/web/src/lib/web-security/page-cache.ts).
 * No visitor is behind that render: Vercel runs it at build or on a rebuild,
 * with no request headers. All such renders share this one backend rate bucket.
 * Only server code that builds a stored copy uses it; no request can select it.
 */
export const SHARED_RENDER_ADDRESS = "127.0.0.2";

/** Where the frontend's requests arrive: behind Vercel's edge, or a local run that may use loopback fixtures. */
export type FrontendIngress = Readonly<{ vercel: boolean; localRun: boolean }>;

export function frontendIngress(environment: Environment): FrontendIngress {
  return {
    vercel: environment.VERCEL === "1",
    localRun: deploymentIdentity(environment).localRun,
  };
}

/**
 * The frontend signs only a platform-written address, or a loopback local fixture.
 * On Vercel that is Vercel's own header, so a client cannot pick its own.
 */
export function frontendClientAddress(request: Request, ingress: FrontendIngress): string | null {
  if (ingress.vercel) return canonicalAddress(request.headers.get(VERCEL_ADDRESS_HEADER) ?? "");
  if (ingress.localRun && isLoopbackHostname(new URL(request.url).hostname)) {
    return "127.0.0.1";
  }
  return null;
}

export const isCountry = (value: string): boolean => /^[A-Z]{2}$/.test(value);

/** The visitor's country as two letters, or null where the platform doesn't say. */
export function frontendClientCountry(request: Request, ingress: FrontendIngress): string | null {
  const country = ingress.vercel ? request.headers.get(VERCEL_COUNTRY_HEADER) : null;
  return country !== null && isCountry(country) ? country : null;
}

/** Only the header `frontendClientAddress` reads, copied from a page request for a server-side relay read. */
export function ingressHeaders(source: Pick<Headers, "get">): Headers {
  const headers = new Headers();
  const value = source.get(VERCEL_ADDRESS_HEADER);
  if (value !== null) headers.set(VERCEL_ADDRESS_HEADER, value);
  return headers;
}
