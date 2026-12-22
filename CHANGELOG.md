# Changelog

All notable changes to UTable will be documented in this file.

## v0.5.4 (2026-12-22)

### Features & Enhancements
- **Custom Pagination Size Popover & Refined Pagination UI**: Replaced the native `<select>` page-size dropdown with a custom popover menu (`attachPopupLayer` z-index management, auto upward/downward flip, checkmark indicator, light & dark themes) and refined pagination buttons, active pill, and jumper input styling.

### Bug Fixes
- **Sticky Mode `autoScrollTop`**: Automatically scrolls the outer scroll host back to the top of the table when switching pages or page size in `height: "auto"` mode.
- **Sticky Borders & Bottom X-Scrollbar**: Raised `.ut-header.is-page-sticky::before` above fixed-column header corners (`--ut-z-header-corner`), merged the last row's bottom border with `.ut-pagination-wrap` into a single 1px divider, preserved header top border under outer scroll clipping, and kept the bottom X-scrollbar `.is-sticky` active at the very bottom when `pagination.sticky` is enabled.

## v0.4.0 (2026-12-22)

### Features & Enhancements
- **Pagination Engine & Sticky Bottom Bar (`pagination`)**: Added unified server (default) and client slicing pagination with cross-page continuous `seq` numbering (`autoSeq`), configurable `resetPage` rules, `remoteSort`, `page-change` event, `getPagination()` / `setPagination()`, and GPU-accelerated `sticky` bottom positioning via `ScrollController`.
- **Vue 3 Pagination & Remote Props Integration**: Added `pagination`, `api`, `immediate`, `searchInfo`, `beforeFetch`, `afterFetch`, `fetchField`, `totalField`, `remoteFilter`, `remoteSort` props with monotonic `requestSeq` race protection, reactive `tableApi.pagination` mirror, and custom `#pagination` slot inheriting sticky positioning.
- **Interactive Pagination Demos & Docs**: Added `docs/pagination.md` plus interactive Vue 3 & Native TS pagination demos in the portal.
- **CI Trusted Publishing**: Upgraded release workflow to Node 24 with npm OIDC trusted publishing (`--provenance`).

### Bug Fixes
- **Inline `:pagination` Prop Re-render**: Diffed `props.pagination` changes in `UTable` so parent re-renders with identical inline objects do not overwrite user-selected `pageSize` / `currentPage`.
- **Client Pagination Cross-Page `validate()`**: Automatically switches to the page containing the first invalid row before scrolling and showing the error tooltip.
- **`statusBar` + Sticky `pagination` Stacking**: Synchronously lifts the bottom status bar and X-scrollbar above the sticky pagination bar without overlap.
- **`applyTransaction({ remove })` & `prepublishOnly`**: Cleared `originalRowMap` / `originalFieldMap` on row removal and moved `prepublishOnly` under `package.json` `scripts`.

## v0.3.1 (2026-12-21)

### Maintenance
- Rebuilt `dist/` release artifacts and prepared `prepublishOnly` build hook for npm publishing.

## v0.3.0 (2026-12-21)

### Breaking Changes
- **Data Retrieval API Separation (`getData()` & `getDisplayData()`)**:
  - Removed `tableApi.getDataSource()` in favor of `tableApi.getData()` (paired symmetrically with `setData()`).
  - `grid.getData()` / `tableApi.getData()` now strictly returns the **full dataset** (`sourceRows`, including filtered-out rows and all unsaved edits) so full-form submission never silently drops filtered rows.
  - Added `grid.getDisplayData()` / `tableApi.getDisplayData()` to explicitly return the **filtered & sorted view rows** (`displayRows`).

### Features & Enhancements
- **Row-Level Copy-on-Write (CoW) Immutability**: All internal row mutations (`setValue`, `setValues`, `updateRow`, `applyTransaction`, clipboard paste, search-and-replace, `undo`/`redo`) now clone only the modified row along the updated field path (`setValueByPathImmutable`), keeping external caller `data` objects untouched while preserving 50,000-row zero-copy initialization performance. `updateRow()` and `revertData()` also now support rows currently hidden by active filters, and `revertData()` restores original untouched row references directly.
- **Inline Editing Docs & Danger Callout Styling**: Added `> [!CAUTION]` red bold callout rendering (light & dark themes) in the docs portal and highlighted inline-editing best practices (controlled `setValue`/`setValues`, native `<input>` IME `isComposing`/`compositionend`, and capturing `rowKey` for async/dialog `updateRow`).

## v0.2.0 (2026-12-18)

### Features & Enhancements
- **Vue Utility Column Shortcuts (`showCheckbox` / `showRadio` / `showSeq` / `showExpand` / `showDrag`)**: Added declarative Vue props supporting boolean, partial column override, fixed ordering, smart auto left-pinning, and reactive toggling with automatic deduplication against explicit utility columns.
- **Global + Per-Column Default Inheritance (`editIcon` / `align` / `resizable` / `sortable` / `minWidth` / `filter`)**: Unified 6 grid-level defaults inherited across data columns (exempting utility/group columns cleanly) with per-column overrides and runtime updaters (`setEditIcon`, `setColumnDefaults`).
- **Unified Selection Events & Radio State APIs**: Standardized multi-select event to `checkbox-change` with rich `{ state, checked?, row?, rowKey?, isAll? }` payload, renamed `getSelectedRowKeys` / `getSelectedRows`, and added reactive `radioRowKey` / `radioRow` mirrors plus `clearRadio()`.
- **Validation First-Error Auto Tooltip (`showErrorTooltip`) & Live Input Demos**: Added grid/validate `showErrorTooltip` / `showTooltip` option and `setShowErrorTooltip()` to automatically position the error tooltip over the first invalid cell; updated editable demos to use real-time `input` event validation.
- **Unified Docs & Interactive Demo Portal (`playground/site/`)**: Rebuilt the site inspired by AG Grid and VXE-Table with 9 semantic navigation groups, per-feature inline live Vue 3 / Native TS demos + scoped API quick reference, sticky `Ctrl+K` global search, collapsible child config trees, lightweight zero-dependency syntax highlighting, Apple-style rounded font stacks, and lazy-loaded chunk splitting.

### Bug Fixes
- **Vue Loading Overlay**: Removed the redundant `.ut-vue-loading` layer so `loading` uses a single built-in grid overlay without overlap.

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
