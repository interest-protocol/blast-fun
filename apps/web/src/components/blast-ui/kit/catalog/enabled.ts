import type { SameOriginFraming } from "#web/lib/web-security/browser-policy.ts";

/** The dev catalog's index; each example renders alone at `${CATALOG_PATH}/frame/<id>`. */
export const CATALOG_PATH = "/dev/ui";
const FRAME_PAGE = /^\/dev\/ui\/frame\/[^/]+$/;

/**
 * The same-origin framing a catalog page needs, or null for every other path
 * and whenever the catalog is off (`webConfig().catalog`, off in production):
 * the index embeds the frame pages, and only the frame pages may be embedded,
 * by the same origin.
 */
export function catalogFraming(pathname: string, catalog: boolean): SameOriginFraming | null {
  if (!catalog || (pathname !== CATALOG_PATH && !FRAME_PAGE.test(pathname))) return null;
  return pathname === CATALOG_PATH ? "embed" : "embedded";
}
