# Blocks

Trading parts (one coin, one figure, one action) that more than one screen
draws: `coin/`, `figure/`, `list/`, `nav/`, `trade/`. A block takes its data
by props and never fetches; it owns its own effects. A part moves here from a
screen folder when a second screen needs it, a planned V2 page will, or
another screen already imports it; a part only one screen uses stays in that
screen's folder. The full rule and the layers are in
[V2 UI architecture](../../../../../../docs/design-system/V2-UI-ARCHITECTURE.md#4-the-promotion-rule).
