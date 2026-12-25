/**
 * Every stylesheet that is not one component's own, in cascade order. Each file directly in `app/` imports this first,
 * so a page's own sheets always come after them (global-css-cascade.test.ts, rule 3).
 */
import "@fontsource/vt323/400.css";
import "./globals.css";
// The UI libraries' static styles (OA-28, ui-libraries.md): what base-ui would otherwise write inline. sonner's own sheet
// is the `<style>` it inserts when its module loads, which the CSP allows by its hash (OA-30).
import "#web/components/ui-libraries/library-csp.css";
import "#web/components/blast-ui/blast-ui.css";
import "#web/components/blast-ui/kit/kit.css";
import "#web/components/blast-ui/cursor-images.gen.css";
import "#web/components/blast-ui/cursors.css";
import "#web/components/blast-ui/coin-motion.css";
