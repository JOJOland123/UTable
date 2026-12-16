# 原地放大、吸顶吸底滚动条、拖拽与暗黑主题

## 1. 窄列点击 / 编辑原地真放大 (`focusExpand`)

面向多表单或超宽窄列场景，直接在**原 `.ut-cell` 本身**执行原地扩宽与向上边界防裁切（100% 保留原有自定义组件、输入控件与焦点）：

- **点击即放大**：单元格内容实际溢出或显式配置 `onlyWhenOverflow: false` 时，点击只读单元格直接原地展宽查看与复制；若列宽/行高经用户手动拖拽拉宽至内容已完整显示，则不再多余放大。
- **编辑态聚焦自动扩宽**：窄列内的 `<input>` / `<select>` / `<textarea>` / `[role="combobox"]` 获取焦点时自动向周围扩宽至清晰可编辑尺寸，失去焦点自动还原。
- **三区图层与行高严格隔离**：放大期间仅被放大的目标单元格提升层级，所在行临时剥离 `transform` 合成层上下文，确保同行的其他滚动列依然严格位于左右固定列与 Span 合并层之下，不发生数据错层压盖。

## 2. 溢出省略、可移入自定义 Tooltip 与弹框适配

- **全表 / 列级溢出控制 (`showOverflow` / `showHeaderOverflow`)**：支持 `"tooltip"`（默认，省略并悬停弹窗）、`"ellipsis"`（仅省略号截断）与 `false`（多行折行并参与动态行高测算）；现代内核采用零额外 DOM 的 `.ut-cell--text`（`display: block; align-content: center`）节省节点数，老版本 Chromium（如 Chrome < 123 / Win7 Chromium 109）通过一次性布局探测自动回退至 `.ut-cell-text` 弹性居中容器，保证兼容性与视觉一致。
- **可移入 4 级自定义 Tooltip (`tooltip`)**：
  - 默认开启 `enterable: true` 与 `150ms hideDelay` + 悬停桥接，鼠标滑入 Tooltip 内部时不会闪烁关闭，可直接选中复制或点击内部操作按钮；
  - 支持四级内容优先级（由高到低）：`slots.tooltip` / `tooltipRenderer` > `tooltipFormatter`（返回 `null` 或空串可按行抑制） > 单元格内节点声明 `[data-ut-tooltip]` > 默认可读文本采集（自动跳过按钮与第三方选择控件外壳）。
- **弹框与全屏层级自适应 (`popupContainer` / `popupZIndex`)**：当 `<UTable>` 嵌套在 `el-dialog`、`a-modal`、`z-index: 30000` 自定义弹窗或原生 `<dialog open>` / 全屏节点内时，所有内置浮层（Tooltip、校验报错气泡、列筛选弹窗、右键菜单、列设置面板）会自动探测最近弹框的 `z-index` 并顺延抬升覆盖，且优先挂载到激活的 `<dialog open>` 或全屏宿主中，也可通过 `popupContainer` / `popupZIndex` 手动指定。

## 3. 与主流 UI 组件库混用规范（Element Plus / Ant Design Vue）

- **body 传送下拉框防误折叠**：当单元格内嵌 `el-select`、`el-date-picker`、`el-cascader`、`a-select`、`a-picker` 等挂载至 `document.body` 的弹出层时，点选下拉选项会触发 `pointerdown` 后紧接无 `relatedTarget` 的 `focusout` 与行数据变更渲染。UTable 默认内置白名单（`.el-popper`、`.el-select-dropdown`、`.el-picker-panel`、`.el-popover`、`.ant-select-dropdown`、`.ant-picker-dropdown`、`.ant-dropdown` 等）并结合保护窗口拦截机制，选值过程中 `FocusExpand` 不会提前收起，点击外部区域后正常恢复原宽。
- **样式作用域零污染**：所有内置样式严格限定在 `.ut-root` / `.ut-popup*` / `--ut-*` 变量命名空间内，绝不覆盖宿主页或 Element Plus / Ant Design Vue 全局控件样式；通过 `package.json` 的 `"sideEffects": ["**/*.css"]` 确保构建工具不会误裁剪 `utable-grid/style.css`。

## 4. 空状态占位、国际化文案 (`locale`) 与单例错误气泡

- **空状态占位**：当原始数据为空或筛选后无匹配行时，表体自动展示 `.ut-empty` 居中提示（区分 `emptyText` 与 `emptyFilteredText`），并支持通过 `emptyRenderer` 或 Vue `#empty` 插槽完全自定义空态视图。
- **完整国际化 (`locale`)**：内置导出 `ZH_CN_LOCALE` 与 `EN_US_LOCALE`，覆盖空状态、加载提示、表头排序/筛选弹窗、查找替换条、状态栏统计及全屏退出按钮全部文案，支持初始化传入 `locale` 或运行时调用 `grid.setLocale(...)` 动态切换。
- **单例校验错误气泡 (`ErrorTooltipController`)**：全表共享一个挂载至浮层宿主的 `.ut-error-tooltip`，通过事件委托在悬停/聚焦报错控件或报错单元格时即时弹出提示、滚屏自动隐藏，并同步响应浅色/暗黑主题，替代迟缓的浏览器原生 `title`。

## 5. 整页粘性表头与吸底横向滚动条 (`stickyHeader` + `OverlayScrollbar`)

- **OverlayScrollbar 自绘悬浮滚动条**：彻底零布局占位，支持 Pointer Capture 防脱手与大表最小滑块保护；支持 `scrollbarXPosition: "bottom" | "top"` 动态将横向滚动条切至表头上方或表体底部。
- **整页吸顶 (`stickyHeader`)**：支持配置外层滚动容器（`scrollContainer`）、顶部/底部安全留白（`offsetTop` / `offsetBottom`）、KeepAlive 切页滚动记忆（`rememberScrollKey`）以及微前端 `transform: scale()` 坐标兼容；当表格高度超过外层可视区域时，表头自动吸顶，横向滚动条自动进入 `is-sticky` 全宽停靠态紧贴外层可视底边，不透行。

## 6. 行拖拽、行高拖拽与列宽拖拽

- `rowDrag: true`：配合 `{ type: "drag" }` 手柄列实现平铺换序与树形 `before / after / inside` 跨级拖拽（含边缘自动滚屏）。
- `rowResizable: true`：鼠标移至行底边即可实时拉高单行，并在重新调整列宽时保留手动设定的行高。

## 7. 右键菜单、状态栏、十字高亮、全屏与暗黑主题

- `contextMenu: true`：原生右键菜单支持复制/粘贴/查找/增删/清空选区，支持自定义菜单项扩展。
- `statusBar: true`：底部聚合状态栏，框选数值区域时实时输出「计数 / 求和 / 均值 / 最小 / 最大」。
- `highlightCrosshair: true`：鼠标悬停单元格交叉十字高亮（适合 500 列宽表快速定位行列）。
- `grid.toggleMaximize()` / `ESC`：一键切换全屏沉浸模式。
- **暗黑模式 (`theme: "light" | "dark"`)**：支持初始化传入 `theme: "dark"` 或运行时 `grid.setTheme("dark")`，覆盖表体、多级表头、固定列、筛选弹窗、右键菜单、查找条、置顶置底汇总行及吸底滚动条的全套深色主题变量。
