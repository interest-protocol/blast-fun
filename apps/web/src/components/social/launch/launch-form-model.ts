import type { LaunchDraft, LaunchIssue, LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { launchStore, shownIssue, type LaunchState } from "./launch-store";

/** What every launch field needs: the draft's state, its issues and the rules behind them. */
export type Form = Readonly<{ state: LaunchState; issues: readonly LaunchIssue[]; rules: LaunchRules }>;

/** The error a field shows: only once its own value has been left, or Review pressed. */
export const shown = (form: Form, path: string) => shownIssue(form.state, form.issues, path);

/** One field's change, applied to the draft the store holds. */
export const edit = (change: Partial<LaunchDraft>) => launchStore.edit((draft) => ({ ...draft, ...change }));
