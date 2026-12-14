// Keep the real Blast navigation controls. Only Next's router boundary is inert.
export function useLinkStatus() { return { pending: false }; }
export function usePathname() { return '/'; }
export function useSearchParams() { return new URLSearchParams(); }
export function useParams() { return {}; }
const noop = () => undefined;
const router = { push: noop, replace: noop, back: noop, prefetch: noop, refresh: noop };
export function useRouter() { return router; }
export default function Link({ onClick, ...props }) {
  for (const key of ['href', 'onNavigate', 'prefetch', 'scroll', 'replace']) delete props[key];
  return <a {...props} href="#" onClick={(event) => {
    event.preventDefault();
    onClick?.(event);
  }} />;
}
export function unstable_rethrow(error) { throw error; }
