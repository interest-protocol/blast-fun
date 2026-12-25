import { memo, type ComponentPropsWithRef, type ReactNode } from "react";

const Kept = memo(function Kept({ children }: Readonly<{ active: boolean; children: ReactNode }>) {
  return children;
}, (_, next) => !next.active);

/**
 * The form of a window that closes once its payment is confirmed: the message in the corner tells the rest.
 * From then on (`active` false) it takes no press and keeps what it showed, so a new balance or a spent limit
 * never flashes as a refusal on the button of a window on its way out.
 */
export function SteadyForm({ active, children, ...props }: Omit<ComponentPropsWithRef<"div">, "inert"> & Readonly<{ active: boolean }>) {
  return <div {...props} inert={!active}><Kept active={active}>{children}</Kept></div>;
}
