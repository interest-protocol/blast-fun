# Home V2 board (2026-12-02)

The design board the V2 component library is ported from. `Mobile.dc.html` is the phone (390 x 844),
`Main.dc.html` the desktop (1440); the `*Light` files open the same board in light.

- `apps/web/src/components/blast-ui/kit/kit.css` is generated from these two files, value for value.
  After a board change run, from `apps/web`: `python3 scripts/port-kit.py`.
- To view a board and its shared app assets, serve the repository root with
  `python3 -m http.server -b 127.0.0.1 8787`, then open
  [Main.dc.html](http://127.0.0.1:8787/docs/design-system/boards/2026-12-02-home-v2/Main.dc.html).
