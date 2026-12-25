"use client";

import type { CreateIssue } from "@blast/core/web/contracts/create.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { review } from "./create-navigation";
import { issueStep } from "./create-steps";
import type { CreateState } from "./create-store";
import { cx } from "./cx";
import { checklistOf } from "./readiness-model";

/**
 * What is left before publishing (Create board): only the open sections, each
 * open item a fix that opens its step and field. Done sections are not
 * listed and there is no meter: the step bar already marks them done (TS-2).
 * Nothing shows while the draft loads or once it is complete; that is announced.
 * What is wrong on Details itself is said at its field, in the place kept for it:
 * a line here would push the buttons down while the creator types.
 */
export function Readiness({ issues, state }: Readonly<{ issues: readonly CreateIssue[]; state: CreateState }>) {
  const loading = state.phase === "loading";
  const todo = loading ? [] : checklistOf(issues.filter((issue) => issueStep(issue) !== "details")).filter(({ open }) => open.length);
  let said = null;
  if (todo.length) said = "Complete required fields";
  else if (!loading && !issues.length) said = "Nothing left to fix";
  return (
    <div className={cx("cr-ready")}>
      <span className={todo.length ? undefined : "sr-only"} role="status">{said}</span>
      {todo.length ? <ul aria-label="Before publishing" className={cx("cr-checks")}>
        {todo.map(({ section, label, open }) => (
          <li className={cx("todo")} key={section}>
            <span aria-hidden="true" className={cx("ic")} />
            <span className={cx("t")}>
              <b>{label}</b>
              {open.map((issue) => <KitButton aria-label={`${label}: ${issue.message}`} key={issue.path} onClick={() => review([issue])} size="xs" start variant="text" wrap>{issue.message}</KitButton>)}
            </span>
          </li>
        ))}
      </ul> : null}
    </div>
  );
}
