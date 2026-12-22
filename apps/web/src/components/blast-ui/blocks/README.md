# Blocks

Trading parts (one coin, one figure, one action) that more than one screen
draws, in a folder per subject: `coin/`, `home/`, `profile/`, `trade/` and others.

| Layer | What it is | May import |
| --- | --- | --- |
| Tokens | `blast-ui.css`, `motion-tokens.ts`, `blast-feel/` | nothing |
| Behaviour | Base UI | React |
| Components | `blast-ui/kit/` and the shared parts beside it. They know nothing about coins | the layers above, formatters |
| Blocks | this folder | the layers above, `@blast/core` |
| Screens | `social/<page>/`: read data, hold state, lay out blocks | everything above, never another screen's folder |

- A block takes its data by props and never fetches. It owns its own effects, so a
  real trade looks the same on every screen.
- A part moves here when a second screen needs it or another screen already imports
  it. Move its pure helpers too, keep the first screen's look unchanged, add one
  example, and run `node apps/web/scripts/generate-ui-catalog.mjs`. A part only one
  screen uses stays in that screen's folder.
- A look a second screen needs is a `variant`, `size` or `tone`. `className` is for
  layout only.
- A root that holds an action is never a link: the link stays on the name and
  stretches over the row, beside the action.
