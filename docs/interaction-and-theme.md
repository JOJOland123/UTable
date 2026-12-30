# 原地放大、吸顶吸底滚动条、拖拽与暗黑主题

## 1. 窄列点击 / 编辑原地真放大 (`focusExpand`)

面向多表单或超宽窄列场景，直接在**原 `.ut-cell` 本身**执行原地扩宽与向上边界防裁切（100% 保留原有自定义组件、输入控件与焦点）：

- **点击即放大**：单元格内容实际溢出或显式配置 `onlyWhenOverflow: false` 时，点击只读单元格直接原地展宽查看与复制；若列宽/行高经用户手动拖拽拉宽至内容已完整显示，则不再多余放大。
- **编辑态聚焦自动扩宽**：窄列内的 `<input>` / `<select>` / `<textarea>` / `[role="combobox"]` 获取焦点时自动向周围扩宽至清晰可编辑尺寸，失去焦点自动还原。
- **不挡固定列、不串行**：放大期间只提升当前单元格的显示层级，同行的其他普通滚动列依然严格压在左右固定列与合并单元格下方，不会压盖或错乱。

## 2. 溢出省略、Tooltip 与弹框层级自适应

- **溢出策略 (`showOverflow` / `showHeaderOverflow`)**：支持 `"tooltip"`（默认，单行省略并悬停提示）、`"ellipsis"`（仅省略）、`false`（自动折行），以及数字 `N` 或 `{ lines: N, tooltip?: boolean }`（超过 N 行省略）。
- **可移入 Tooltip (`tooltip`)**：默认 `enterable: true`，鼠标移入气泡可直接选中复制或点按钮。
<!-- framework:vue -->
  - 内容优先级：列级 `slots.tooltip` / 全局 `#tooltip` > `tooltipFormatter`（返回 `null` 或空串可禁用） > 节点 `data-ut-tooltip` > 单元格默认文本。
- **弹框层级自适应**：嵌套在 `el-dialog`、`a-modal` 或自定义高 `z-index` 弹窗内时，所有内置浮层自动抬升层级不被遮挡；也可传 `popupContainer` / `popupZIndex` 手动指定。

## 3. 与 Element Plus / Ant Design Vue 混用要点

- 单元格内嵌 `el-select` / `el-date-picker` / `a-select` 等下拉组件并开启 `focusExpand` 时，已内置常见浮层白名单，选值过程不会误收起；自研弹层可加 `data-ut-focus-keep` 属性。
- 内置样式均限定在 `.ut-root` / `.ut-popup*` 作用域，不污染业务或 UI 库样式。
<!-- /framework -->

<!-- framework:native -->
  - 内容优先级：列级 `tooltipRenderer` / 全局 `tooltip.renderer` > `tooltipFormatter`（返回 `null` 或空串可禁用） > 节点 `data-ut-tooltip` > 单元格默认文本。
- **弹框层级自适应**：嵌套在高 `z-index` 弹窗或原生 `<dialog open>` / 全屏容器内时，所有内置浮层自动抬升层级不被遮挡；也可传 `popupContainer` / `popupZIndex` 手动指定。
<!-- /framework -->

## 空状态占位、国际化文案 (`locale`) 与单例错误气泡

<!-- framework:vue -->
- **空状态占位**：当原始数据为空或筛选后无匹配行时，表体自动展示 `.ut-empty` 居中提示（区分 `emptyText` 与 `emptyFilteredText`），并支持通过 `#empty="{ filtered }"` 插槽完全自定义空态视图。
- **完整国际化 (`locale`)**：内置导出 `ZH_CN_LOCALE` 与 `EN_US_LOCALE`，覆盖空状态、加载提示、表头排序/筛选弹窗、查找替换条、状态栏统计及全屏退出按钮全部文案，支持初始化传入 `locale`、响应式 `:locale` 或调用 `tableApi.setProps({ locale })` 动态切换。
<!-- /framework -->

<!-- framework:native -->
- **空状态占位**：当原始数据为空或筛选后无匹配行时，表体自动展示 `.ut-empty` 居中提示（区分 `emptyText` 与 `emptyFilteredText`），并支持通过 `emptyRenderer` 完全自定义空态视图。
- **完整国际化 (`locale`)**：内置导出 `ZH_CN_LOCALE` 与 `EN_US_LOCALE`，覆盖空状态、加载提示、表头排序/筛选弹窗、查找替换条、状态栏统计及全屏退出按钮全部文案，支持初始化传入 `locale` 或运行时调用 `grid.setLocale(...)` 动态切换。
<!-- /framework -->
- **全局共用的错误提示气泡**：全表共用一个错误气泡节点，悬停或聚焦报错单元格时即时弹出提示、滚动页面自动隐藏，同时适配浅色/暗黑主题。

## 5. 整页粘性表头与吸底横向滚动条 (`stickyHeader` + `OverlayScrollbar`)

- **OverlayScrollbar 自绘悬浮滚动条**：彻底零布局占位，支持 Pointer Capture 防脱手与大表最小滑块保护；支持 `scrollbarXPosition: "bottom" | "top"` 动态将横向滚动条切至表头上方或表体底部。
- **整页吸顶 (`stickyHeader`)**：支持配置外层滚动容器（`scrollContainer`）、顶部/底部安全留白（`offsetTop` / `offsetBottom`）、KeepAlive 切页滚动记忆（`rememberScrollKey`）以及微前端 `transform: scale()` 坐标兼容；当表格高度超过外层可视区域时，表头与表内 `Ctrl+F` 查找浮条同步吸顶，横向滚动条自动进入 `is-sticky` 全宽停靠态紧贴外层可视底边，不透行。

## 6. 行拖拽、行高拖拽与列宽拖拽

- `rowDrag: true`：配合 `{ type: "drag" }` 手柄列实现平铺换序与树形 `before / after / inside` 跨级拖拽（含边缘自动滚屏）。
- `rowResizable: true`：鼠标移至行底边即可实时拉高单行，并在重新调整列宽时保留手动设定的行高。

## 7. 右键菜单、状态栏、十字高亮、全屏与暗黑主题

- `contextMenu: true`：原生右键菜单支持复制/粘贴/查找/增删/清空选区，支持自定义菜单项扩展。
- `statusBar: true`：底部聚合状态栏，框选数值区域时实时输出「计数 / 求和 / 均值 / 最小 / 最大」。
- `highlightCrosshair: true`：鼠标悬停单元格交叉十字高亮（适合 500 列宽表快速定位行列）。
- `grid.toggleMaximize()` / `ESC`：一键切换全屏沉浸模式。
- **暗黑模式 (`theme: "light" | "dark"`)**：支持初始化传入 `theme: "dark"` 或运行时 `grid.setTheme("dark")`，覆盖表体、多级表头、固定列、筛选弹窗、右键菜单、查找条、置顶置底汇总行及吸底滚动条的全套深色主题变量。
