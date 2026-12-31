# Changelog

All notable changes to UTable will be documented in this file.

## v0.9.3 (2026-12-31)

### 新特性
- **vue**: 私有化 UTableApi.state 并新增只读 getProps() 快照方法

## v0.9.2 (2026-12-31)

### 新特性
- **core,dom,vue**: 新增分页 beforeChange 拦截并统一状态机，补齐 UTable 全量 props、异常兜底与 isNil/isFiniteNumber 收口

## v0.9.1 (2026-12-30)

### 新特性
- **core,dom,vue**: 支持 fit 动态切换与静默筛选，补齐 props 全量 state 同步、解绑回退及 reload 页码失败回滚

## v0.9.0 (2026-12-30)

### 新特性
- **core,dom,vue**: 修复树形/平表数据完整性与选区同步问题，收口 UTableApi 并统一最后写入生效语义

### 问题修复
- **ci**: 同步 pnpm-lock.yaml 中 vitest 的 specifier 版本以修复冻结安装失败
- **vue,dom**: 按需透传远程排序筛选参数并修复服务端分页重置与远程模式状态同步
- **dom**: 修复重入渲染 RowPool 脏标丢失与 unmount 销毁守卫并统一收口派生行键管理
- **style**: 用不平铺 3px 背景色条修复选中行渗蓝问题并补齐搜索、分页与固定列演示

### 重构
- **dom**: 拆分 GridRenderer 为 7 个职责模块并补齐真实浏览器测试与销毁加固

## v0.8.5 (2026-12-26)

### 问题修复
- **vue**: 默认在 reload() 刷新列表前清空多选与单选并保证事件一致（开启 reserveSelection 时保留）
- **style**: 修复固定列选中行底边子像素浅蓝线并兼容锁高模式 overflow:clip 裁切

## v0.8.4 (2026-12-26)

### 问题修复
- **dom**: 修复 showOverflow:false 下选择列误换行问题并完善选择列插槽对齐与复用清理

## v0.8.3 (2026-12-26)

### 新特性
- perf(selection): 将行变更 checkable 禁用态同步优化为 O(1) 单行增量更新并完善分页/筛选边界

### 问题修复
- **selection**: 无可选行或空数据时禁用表头全选框并同步行变更 checkable 状态
- **search**: 修复中文 IME 组合输入边界、刷新保留重搜防抖动及 loading/全屏按钮层级冲突

## v0.8.2 (2026-12-25)

### 新特性
- **table**: 前置功能列默认宽度调整为 40px/48px、默认左固定、优化序号列内边距并清空 radio 默认表头

## v0.8.1 (2026-12-25)

### 新特性
- **search**: 支持列级 searchValue 返回数组并精简补充 Vue 查找文档与单测

## v0.8.0 (2026-12-25)

### 新特性
- **search**: 支持列级 searchValue、可配置关键词文本高亮及查找浮条随粘性表头吸顶

### 性能优化
- **dom**: 优化普通滚轮动态行测高时机并将吸底分页升级为原生 position:sticky

### 问题修复
- 滚轮停滚自动复检溢出 Tooltip 并优化上下择优与极矮视口边界

## v0.7.7 (2026-12-25)

### 问题修复
- 锁定表头最小高度防横滚塌陷并优化吸底分页同帧同步与布局隔离

## v0.7.6 (2026-12-25)

### 新特性
- **vue**: 新增 UTableApi.loaded 状态、#empty 槽位透传并增强 afterFetch 与导出解包工具

### 其他变更
- 全面适配 html.dark 暗黑模式（含 loading、分页器、滚动条及全量内置浮层）

## v0.7.5 (2026-12-25)

### 新特性
- 新增滚动条常驻开关 alwaysShowScrollbar、改用继承字体并支持表头字号联动

### 性能优化
- 为 auto-height 外层快速滚动补齐防回流、overscan 收窄与悬停屏蔽保护

## v0.7.4 (2026-12-24)

### 问题修复
- 粘性表头补齐动态行高滚动补偿零回流同步并修复默认最小列宽回退

## v0.7.3 (2026-12-24)

### 问题修复
- 零回流增量同步吸底分页偏移防抖、收紧分页边距与细滚动条样式

## v0.7.2 (2026-12-24)

### 新特性
- 支持 horizontal/vertic al 边框模式、stickyHeader 隐式自适应高度与

### 问题修复
- 修复吸底到底部横向滚动条残留、自适应高度 loading 视口居中及表头文字可选中复制
- 修复 WeakMap 行键 Vue Proxy 解包、选择态幽灵键/全选删行、树形事务回滚及 reload 重复 setData

### 其他变更
- 内置分页条升级为 Element Plus 背景块风格并统一上下边距

## v0.7.1 (2026-12-24)

### 性能优化
- 优化滚动条拖拽作用域隔离、拖拽期过渡抑制与树形行同构槽位复用

## v0.7.0 (2026-12-24)

### 重构
- 拆分 GridRenderer 核心模块并优化滚动样式重算与文档页性能

### 其他变更
- 发包自动更新与提交 CHANGELOG

## v0.6.6 (2026-12-24)

### 问题修复
- **dom**: 表格高度变化后自动重算吸顶吸底偏移

### 其他变更
- 补齐 v0.5.5~v0.6.5 变更日志并接入发包自动更新 CHANGELOG

## v0.6.5 (2026-12-23)

### 性能优化
- **dom**: 缓存 `viewportTopOffset`，消除滚动热路径每帧强制同步回流。

### 问题修复
- **dom**: 给 `.ut-root` 增加 `isolation: isolate` 隔离层叠上下文，校准吸顶态竖向滚动条轨道起点与可用长度，避免与表头或外层滚动条互相遮挡。

## v0.6.4 (2026-12-23)

### 问题修复
- **dom**: 统一 `showOverflow: false` 换行模式、老内核与空态插槽 `.ut-empty` 为块级/纵向布局，修复 Vue Fragment 多 `<div>` 被横向 Flex 排成横排的问题。

## v0.6.3 (2026-12-23)

### 问题修复
- **dom**: 移除格内表单/按钮获焦触发的外层 `.ut-cell` 蓝框，仅保留单元格自身的 `:focus-visible` 键盘无障碍焦点环。

## v0.6.2 (2026-12-23)

### 问题修复
- **dom**: 支持自定义 `cellRenderer` 与 Vue 插槽列生效 `showOverflow: N` 多行省略（普通格与合并格均兼容）。

## v0.6.1 (2026-12-23)

### 问题修复
- **dom**: 补齐自定义表头 `.ut-header-custom`、合并单元格自定义渲染与选择列插槽 `.ut-selector-slot` 的省略号、换行与多行省略样式。

## v0.6.0 (2026-12-23)

### 问题修复
- **dom**: 自定义单元格在现代浏览器零额外 DOM 启用块级省略号（`.ut-cell--text`），Chrome < 123 等老内核自动回退 `.ut-cell-content`。

## v0.5.9 (2026-12-23)

### 性能优化
- 优化在屏行池峰值复用保留（树折叠/筛选时不销毁重建行池与 Vue Portal）、缓存 Vue `Teleport` VNode 跳过未变更子树 diff，并支持异步树数据首次到达自动应用 `defaultExpandAll` / `defaultExpandedKeys`。

### 文档
- 文档站按 Vue 3 / 原生 TS 彻底解耦专题正文与 API 联动过滤，拆分 API 单行条目、收紧页面间距并重写性能与底层实现说明。

## v0.5.8 (2026-12-23)

### 新特性
- **vue**: 新增 `showAction` 快捷后置操作列配置（默认右固定、配合 `#action` 插槽，自动去重且不继承排序/编辑图标）与 `#action` / `#action_header` 插槽类型。

## v0.5.7 (2026-12-23)

### 新特性
- `rangeSelection` 默认值调整为 `false`（保留普通业务表格原生拖选文字体验），并支持列级 `ColumnDef.rangeSelection` 双向独立覆盖。

### 问题修复
- 修复开启区域框选时单元格内双击无法原生选中文字的问题。

## v0.5.5 ~ v0.5.6 (2026-12-23)

### 问题修复
- **grid**: 优化 `setData()` 行高缓存保留与滚动锚点稳定，并将文档站 API 速查表改用 `<UTable>` 原生树形模式渲染。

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
