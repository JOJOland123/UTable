# Changelog

All notable changes to UTable will be documented in this file.

## v0.1.0 (2026-12-16)

### Core & Capabilities
- **Dual-axis Virtualized Grid Engine (`50,000 × 500`)**: Bidirectional row/column pooling (`VirtualEngine` + `RowPool` + `CellPool`), O(log N) Fenwick Tree dynamic row heights, `MAX_DOM_HEIGHT` linear scaling, native sticky fixed columns, and multi-level `children` grouped headers.
- **Vue 3 Glue Layer (`utable-grid/vue`)**: `[Table, tableApi] = useTable(options)` / `UseTable`, pooled `<Teleport>` custom slots, one-way `data` + `tableApi`, remote `api` pagination hooks, and `#empty` / `#expand` / `#row-before` / `#row-after` / `#tooltip` slots.
- **Built-in `type: "seq"` Column**: Auto-numbering column defaulting to `#` header, `56px` compact non-stretching width, `seqStartIndex` offset for pagination, custom `formatter`/`cellRenderer`/`slots.default`, and automatic skip on sort/search/paste/summary rows.
- **Overflow Control & Enterable 4-Tier Tooltip**: Unified `showOverflow` / `showHeaderOverflow` (`"tooltip" | "ellipsis" | false`), zero-extra-DOM `.ut-cell--text` with runtime probe fallback for Chrome < 123, `enterable: true` hover-bridged Tooltip (`hideDelay`), and 4-tier content priority (`slots.tooltip` / `tooltipRenderer` > `tooltipFormatter` > `[data-ut-tooltip]` > smart text).
- **Modal & UI Library Interop**: Auto-elevating `popupLayer` (`popupContainer`, `popupZIndex`, `<dialog open>` / fullscreen support) and hardened `FocusExpand` + Tooltip integration with Element Plus / Ant Design Vue `body`-teleported dropdowns & pickers.
- **Enterprise Features**: O(1) select-all & Shift range selection, Excel cell range selection & custom TSV clipboard, Tree / Multi-level Grouping / Expand / Per-zone Span merge, Pinned Top/Bottom & Summary rows, Validation + Undo/Redo, Sort / Filter / Async Chunked Ctrl+F Search, Row/Column Drag & Deferred Resize, Light/Dark themes & Tokens.

### Performance & Engineering
- **P0–P2 Performance Pass**: Short-circuited `canDescendantScrollY`, zero sync reflow on Tooltip pointerover, cached `CellPool` center window, isolated `VuePortalLayer` for Tooltip teleports, `dataVersion`-cached distinct filter options, and chunked async Ctrl+F search.
- **Packaging & CI**: Fixed `sideEffects: ["**/*.css"]` to preserve `utable-grid/style.css` across bundlers, added isolated `test:unit` / `test:perf` / `test:run` scripts, GitHub Actions CI workflow (`.github/workflows/ci.yml`), multi-entry `.d.ts` declarations, and complete documentation (`docs/*.md` + `/docs.html`).
