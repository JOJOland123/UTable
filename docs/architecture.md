# UTable 纯原生 JS/TS 高性能数据表格架构与核心接口设计文档

> **定位**：100% 纯 TypeScript / 原生 DOM、零框架依赖的高性能通用数据表格引擎（单包多入口：`utable-grid/core` + `utable-grid/dom` + `utable-grid/plugins`），彻底摆脱框架响应式 Proxy 与 VNode Diff；最后按需外挂极薄的框架胶水层（如 `utable-grid/vue`）。

---

## 一、设计目标与边界

### 1.1 核心性能指标（压测基准）
- **规模目标**：支持 **50,000+ 行 × 500+ 列** 流畅交互与滚动，恒定 **60fps**（单帧 JS 耗时控制在 `< 2ms`）。
- **DOM 节点上限**：双向虚拟滚动下，表体常驻 DOM 恒定锁死在 **`~25 行 × ~15 列 ≈ 375 格`**，表头常驻 **`~15 格`**，不随数据量和列数增长。
- **动态行高零抖动**：原生支持内容自然撑开行高，横向滚动、纵向回滚、左右固定列对齐均无布局抖动与强制同步回流（Layout Thrashing）。
- **内存零泄漏**：SPA 频繁切页下调用 `destroy()` 100% 释放所有 Observer、全局事件、rAF 句柄、Worker 与外部挂载组件。

### 1.2 明确架构红线（不做什么）
- **内核零框架依赖**：内核不引入 Vue / React / Element Plus / SortableJS，不感知任何外部框架，空白 HTML 页面即可 `createGrid(el, options)` 完整运行。
- **拒绝 BI 重度泥潭**：不做交互式多维透视表（Pivot）、单元格内置图表（Sparklines）、Excel 公式引擎、甘特图（遇极少数 BI 场景直接使用专业图表/透视表方案）。

---

## 二、整体分层架构与单包多入口规划

```mermaid
flowchart TD
    App["业务应用 / 可选框架胶水层 (utable-grid/vue)"] --> API["GridInstance 门面与插件系统"]
    API --> Plugins["utable-grid/plugins (Tree / Group / Drag / Range / StatusBar / Search / Flash)"]
    API --> DOM["utable-grid/dom (100% 纯原生 DOM 渲染引擎)"]
    DOM --> Core["utable-grid/core (100% 纯 TS 无 DOM 引擎)"]
    Core -. "远期可选大数据通道 (Int32Array / Float32Array 零拷贝)" .-> Worker["Web Worker 计算线程"]
```

### 仓库目录结构（单包多入口）

```text
UTable/
├── docs/
│   └── architecture.md           # 本架构设计文档
├── playground/                   # 本地调试与 50,000 × 500 压测页（Vite dev 入口）
├── tests/                        # Vitest 单元测试
└── src/
    ├── index.ts                  # 总入口（聚合导出 core 与 dom）
    ├── core/                     # utable-grid/core：纯 TS 数据与布局计算内核（零 DOM，可跑在 Web Worker）
    │   ├── index.ts
    │   ├── types.ts              # 全量核心接口契约
    │   ├── DataPipeline.ts       # 浅层数据、O(1)行索引、CRUD差量集、事务更新、筛选/排序/展平管线
    │   ├── ColumnModel.ts        # 多级表头矩阵、左/中/右分组、列宽/偏移、列状态快照、窄屏降级
    │   ├── FenwickTree.ts        # 树状数组（O(log N) 动态行高前缀和与滚动定位）
    │   ├── VirtualEngine.ts      # X/Y 双向虚拟计算、scrollScale 压缩、锚点行锁定、跨行合并锚点补扫
    │   ├── TextMeasurer.ts       # 离线字符宽表估算器（短文本 O(1) 短路 + 懒计算）
    │   ├── SelectionModel.ts     # 单选/多选/跨页保留/树联动 唯一事实源
    │   ├── ValidationModel.ts    # 字段级 Row Schema (支持 Zod) 全表校验与错误映射
    │   └── EventBus.ts           # 按 rowKey / colId 细粒度订阅发布
    │
    ├── dom/                      # utable-grid/dom：纯原生 DOM 渲染与交互引擎（零框架依赖）
    │   ├── index.ts
    │   ├── GridRenderer.ts       # 主装配与实例门面（事件委托、状态协调、生命周期管理）
    │   ├── GridBodyPipeline.ts   # 表体渲染行管线（分组/展开/附属行/插件 flatten + 行高索引）
    │   ├── GridScrollInteraction.ts # 视口滚轮横移、嵌套滚动穿透与触摸惯性滚动
    │   ├── GridClipboard.ts      # TSV 选区复制、自定义格式化拷贝与多行粘贴回填
    │   ├── PluginRuntime.ts      # 插件运行时（真实挂载 registerLayer 与 registerRowTransform）
    │   ├── gridHelpers.ts        # 纯工具集（比较器、CSV 导出、平铺/树节点移动等）
    │   ├── HeaderRenderer.ts     # 多级表头（超宽表横向虚拟化）、排序图标、筛选入口、延迟提交列宽手柄
    │   ├── RowPool.ts            # 行 DOM 复用池（transform/top 定位 + contain: style，带复用代次锁）
    │   ├── CellPool.ts           # 格 DOM 复用池（500 列横向滚动零创建销毁、直写 flexBasis）
    │   ├── ScrollController.ts   # 统一滚动控制（内滚 / 整页粘性表头与吸底滚动条 / KeepAlive 记忆 / scale 兼容）
    │   ├── FrameScheduler.ts     # rAF 帧调度器（严格 Measure / Mutate 读写分离）
    │   ├── DragController.ts     # 表头列序拖拽、行/树跨屏拖拽、行高辅助线拖拽
    │   ├── FocusExpandController.ts # 窄列点击/聚焦原地放大（支持外部 body 弹层防护）
    │   ├── ErrorTooltipController.ts # body 单例校验错误气泡（对齐单元格防跳动）
    │   ├── FilterPopoverController.ts # 表头文本/枚举/数值筛选弹层
    │   ├── ContextMenuController.ts # 表头/表体/表尾右键菜单
    │   ├── SearchBarController.ts # Ctrl+F 表内查找与替换浮条
    │   ├── StatusBarRenderer.ts  # 底部实时统计状态栏
    │   ├── PinnedRowRenderer.ts  # 置顶 / 置底 / 表尾汇总行渲染
    │   ├── SpanLayerRenderer.ts  # 左/中/右三区独立跨行合并覆盖层
    │   ├── OverlayScrollbar.ts   # 自绘零占位悬浮滚动条
    │   └── styles/               # 独立命名空间 CSS 变量主题（--ut-*）与亮/暗双套语义样式
    │
    ├── plugins/                  # utable-grid/plugins：真实接通 use(plugin) 的按需插件层
    │   ├── index.ts              # 状态栏/撤销重做/右键/查找/闪烁及自定义 filter、layer 插件构建器
    │
    └── vue/                      # utable-grid/vue：最后期可选超薄胶水层（仅将 Vue Slots 桥接为 CustomMountAdapter）
        └── index.ts
```

---

## 三、核心底座：6 大正交底层原语

### 原语 1：统一行模型（`RenderRow`）
将所有常规与极端行形态统一收口为展平后的 `RenderRow[]`，渲染层与虚拟滚动器零特判：
- **`data` 行**：常规按列布局数据行；
- **`group` 行**：分组头行（支持通栏或按列对齐聚合小计、折叠、滚动吸顶顶推）；
- **`full-width` 行**：通栏行（内层 `position: sticky; left: 0; width: var(--ut-viewport-w)`，横向滚 500 列永不跑偏），统一承接：**每行下方空行、常驻附属行（`getRowAfter / getRowBefore`）、展开行（`expand`）**；
- **`pinnedTopRows` / `pinnedBottomRows`**：永久置顶行（表头下空行、快捷填充行、重点置顶行）与置底行（表尾汇总行），与表体共享列宽与横向滚动同步；
- **`rowGap`**：纯视觉卡片式行间距，直接计入行步长，不增加空 DOM；
- **3 种高度模式通用**：固定像素 `number` / 函数 `(row, idx) => number` / 内容自适应 `'auto'`。

### 原语 2：统一列模型与 500 列横向虚拟化
- **多级表头矩阵**：树形 `columns` 编译为层级矩阵 + 叶子列扁平数组（分 `left` / `center` / `right` 三组）。
- **表头 + 表体同步横向虚拟化**：共享 X 轴可见列区间 `[startCol, endCol]`（二分查找 `< 0.001ms`），多级父表头只渲染与可视区间相交的分组。
- **窄屏与弹性列**：总列宽小于容器时按 `minWidth / flex` 自动撑满；固定列总宽超出窄屏阈值时自动降级解除固定；仅发生横向滚动时显示左右固定列阴影。
- **列状态快照**：内置 `getColumnState()` / `applyColumnState()` 一键存取列序、列宽、显隐、固定、排序与分组。

### 原语 3：单 DOM `flex/sticky` + 双池虚拟化 + 动态行高
```html
<!-- 单行 DOM 结构：零三表同步；严禁在行容器加 contain:layout（会破坏内部 sticky），宽度显式等于内容总宽 -->
<div class="ut-row" style="width: 10200px; transform: translate3d(0, 1280px, 0); contain: style; display: flex;">
  <div class="ut-cell is-fixed-left" style="flex: 0 0 120px; position: sticky; left: 0;">...</div>
  <div class="ut-x-spacer" style="flex: 0 0 640px;"></div>
  <!-- CellPool 复用的 ~15 个可见中间列（非固定、非溢出格可加 contain: layout style 隔离局部重排） -->
  <div class="ut-cell" style="flex: 0 0 180px; contain: layout style;">...</div>
  <div class="ut-x-spacer" style="flex: 0 0 8400px;"></div>
  <div class="ut-cell is-fixed-right" style="flex: 0 0 100px; position: sticky; right: 0;">...</div>
</div>
```
- **双池零 GC 与性能诚实边界**：
  - `RowPool`（恒定 ~25 行）+ `CellPool`（单行恒定 ~15 格）。纯文本格直接改 `textNode.nodeValue` 与 `flexBasis`（不挂 500 个根 CSS 变量，避免全局样式重算）；自定义表单格按 `${rowKey}:${colId}` 隔离挂载，严禁跨行复用表单实例防状态串行。
  - **合成层验证备选**：P0 首日验证 `transform: translate3d` 行内嵌 `position: sticky` 在主流浏览器的合成层占用；若出现过多合成层或横滚微抖，无缝降级为行 `top: y`（或表体 `padding-top` 流式撑高）。
  - **重型第三方表单边界**：纯 JS 引擎彻底消除表格自身开销，但若业务在同屏插槽内塞满重型第三方组件（如每行 8 个 `ElSelect`），滚动性能取决于第三方组件自身挂载耗时；对此场景提供 2 条出路：① 改用内核内置轻量原生表单；② 开启快滚静态占位（快滚时展示轻量静态快照，停滚瞬间挂载交互组件）。
- **双向双池虚拟化始终开启**：UTable 始终且唯一走 X/Y 双向双池虚拟滚动，不提供关闭开关（小数据量全在视口内零损耗，避免维护两套渲染分支）。
- **动态行高双轨制与代次防竞态**：
  - 未测量行默认采用 `--ut-row-min-height`（40px）作为初始占位，并随首屏实测行高均值自动收敛，无需业务配置预估行高。
  1. **单元格展示模式自由切换**：每列可自由配 `wrap: true`（折行全显）或 `wrap: false`（单行省略号）。只对 `wrap: true` 列做离线文本测高（短文本 `O(1)` 快速短路、懒计算首屏 0ms 直出）。
  2. **自定义异步撑高行**：仅对池子里恒定 ~25 个行壳子挂 1 个 `ResizeObserver`，采用**高水位锁定**（横向滚出更高列只升不降，防抽搐）写入 `FenwickTree`（$O(\log N)$）。**复用代次锁**：`ResizeObserver` 异步回调必须比对行容器当前绑定的 `generation / rowKey`，丢弃旧行残留尺寸回调，杜绝快速滚屏时的高度错写。
- **锚点行防跳动 & 超大高度压缩**：高度修正若发生在视口顶部锚点行上方，自动静默补偿 `scrollTop += deltaHeight`；当总高度超过浏览器安全阈值（如 `10,000,000px`）时，`VirtualEngine` 自动启用 `scrollScale` 线性坐标压缩映射，防止超限截断。
- **跨行合并层（`spanned-layer`）与统一 `FocusExpand` 展宽**：
  - `rowSpan > 1` 单元格独立渲染在表体上方的 `spanned-layer`，且该层**同步划分为 `left-sticky / center / right-sticky` 三区**，完整闭环左右固定列的跨行合并与遮挡关系；
  - **统一 `FocusExpand`（只读文本 + 窄列输入框合一）**：平时无论只读文本还是输入框均安安静静待在窄列内（超长显示省略号）；**点击/聚焦该格时**，由顶层 `OverlayManager`（`position: fixed` 锚定单元格坐标，滚屏自动同步/收起，彻底无视叠层上下文和右固定列遮挡）原地弹起扩宽浮层——只读格可完整查看并自由划词复制，输入框格自动拉宽/多行撑高方便录入，失焦或点外部无缝缩回。

### 原语 4：统一滚动与调度引擎
- **`ScrollController`**：一套代码抽象「容器内滚」与「外层祖先容器整页滚动（表头吸顶 + 横向滚动条吸底/置顶切换）」；内置 `scaleX / scaleY` 缩放换算（微前端兼容）与 `KeepAlive` / `Tab` 显隐切回后的滚动位置记忆恢复。
- **多区域吸顶/吸底净高联动**：当 `stickyHeader` 与 `pinnedTopRows`、`pinnedBottomRows`、`StatusBar`、吸底横向滚动条同时存在时，`ScrollController` 统一扣减顶部吸顶总高（表头 + 置顶行）与底部吸底总高（汇总行 + 状态栏 + 横向滚动条）计算中间有效视口高度，杜绝区域互相遮挡。
- **`FrameScheduler`**：基于 `requestAnimationFrame` 将每帧严格划分为 `Measure`（批量读几何）→ `Mutate`（批量写 DOM）两阶段，杜绝强制同步回流。

### 原语 5：数据流、全表字段级校验与 Worker 通道
- **零深拷贝原始引用**：`rawData` 保持纯 JS 对象，内置 `applyTransaction({ add, update, remove })` 增量刷新（不丢正在输入的焦点）与 `getRecordset()` CRUD 差量集、点路径字段读写（`a.b.c`）。
- **字段级全表校验（始终运行于主线程，彻底告别 `updateStatus` 与编辑模式耦合）**：
  - 校验直接基于行级字段规则（支持纯函数 / 异步接口 / `zod` Schema）在主线程对着全量 `rawData` 运行（避免闭包与异步规则无法序列化进 Worker），虚拟滚动屏外 100% 不漏校；
  - 一格多表单控件只需标注 `data-field="xxx"`，精准到具体单个输入框标红与提示；
  - **自动消红双机制**：① 原生表单控件（`<input>` / `<textarea>` / `<select>`）由根容器捕获 `input / change / focusout` 冒泡自动重校消红；② 对于弹层 Teleported 到 `body` 的第三方组件（如 `<ElSelect>` / `<ElDatePicker>`，变更时不触发格内 DOM 冒泡），通过显式 `setValue(field, val)` 或在 `utable-grid/vue` 胶水层对处于报错态的字段建立按需 `watch` 自动触发重校消红。
- **远期 Web Worker 扩展口（不进首期，预留协议）**：`core/` 保持零 DOM 纯 TS 编写，未来如真遇前端 5 万+行客户端排序/全表搜索瓶颈，可通过 `worker: true` 将 `core/` 迁入 Worker 并以 Transferable `Int32Array` / `Float32Array` 零拷贝回传；开启 Worker 时强制要求数据写入走显式 API 或自动 patch 同步，杜绝双端撕裂。

### 原语 6：事件沙箱与唯一扩展接口
- **单一 `EventDelegator`**：根容器统一托管所有鼠标/指针/键盘/右键事件，通过 `closest('[data-ut-grid-id]')` 严格隔离主从嵌套子表；内置表单交互白名单，保证一格多表单内原生 `Tab` 优先流转、不误触发勾选/拖拽/覆盖复制。
- **唯一外部渲染契约（完全框架无关）**：
  ```ts
  export interface CustomMountAdapter<TParams = unknown> {
    mount(container: HTMLElement, params: TParams): void;
    update?(container: HTMLElement, params: TParams): void;
    unmount?(container: HTMLElement): void;
  }
  ```

---

## 四、核心 TypeScript 接口契约

核心类型契约源码统一维护于 [`src/core/types.ts`](../src/core/types.ts)，主要包含：
- `RowKey` / `RowHeightMode<Row>` / `RenderRow<Row>`（可辨识联合类型：`DataRenderRow` | `GroupRenderRow` | `FullWidthRenderRow`）
- `CustomMountAdapter<TParams>` / `CellContext<Row>` / `CellRenderParams<Row>`（含 `setValue` 与批量 `setValues`）/ `HeaderRenderParams<Row>` / `FullWidthRenderParams<Row>`
- `FieldChange` / `RowChangeSource` / `SortItem`（支持多列组合排序与按行批量聚合的 `row-change` 事件）
- `RowValidator<Row>` / `ValidationErrorMap`
- `ColumnDef<Row>`（含多字段声明 `fields?: string[]` 供一格多表单精准标红）/ `ColumnStateSnapshot` / `FullWidthRowConfig<Row>`
- `GridOptions<Row>` / `GridPluginContext<Row>` / `GridPlugin<Row>` / `GridInstance<Row>`（含事件订阅 `on` 与增量更新 `updateRow` / `refreshRows` / `getData`）

---

## 五、内核高频能力 vs 插件层清单

| 归属 | 模块清单 |
| :--- | :--- |
| **内核原生内置** | 双向双池虚拟滚动、Fenwick Tree 动态高 + 代次锁 + 锚点防跳、多级表头、左右 `sticky` 固定列、整页粘性表头与吸底/置顶横向滚动条、附属/空/置顶/汇总行、当前行锁定与十字高亮、动态样式钩子、CRUD 差量集、跨页/多级序号、点路径读写、表头问号提示、全屏放大、字段级全表校验 + 自动消红、`FocusExpand`（只读点击展开 + 输入聚焦扩宽）、单例 Tooltip/错误气泡、KeepAlive 与微前端缩放兼容、完整 `destroy()` |
| **首期标准插件 (`use()`)** | `SelectionPlugin`（单选/多选/跨页/Shift连选/树联动）、`TreePlugin`（嵌套/转换/懒加载）、`GroupPlugin`（多级分组/小计/吸顶组头）、`ExpandPlugin`（展开行与主从嵌套隔离）、`SpanPlugin`（左/中/右三区跨行合并层）、`DragPlugin`（列序/行序/树层级/行高拖拽）、`RangePlugin`（区域框选/TSV 复制粘贴）、`StatusBarPlugin`（底部实时求和计数栏）、`FlashPlugin`（增量变更闪烁）、`SearchPlugin`（全表查找替换）、`UndoRedoPlugin`（撤销重做与脏格角标）、`ContextMenuPlugin`（右键菜单） |
| **远期 Backlog（仅留扩展口）** | Web Worker 后台计算通道、`FillHandle`（下拉填充柄）、`SSRMPlugin`（服务端分块懒加载缓存）、`IOPlugin`（前端打印/文件导入） |

---

## 六、分阶段落地路线图（聚焦务实版）

| 阶段 | 核心交付物 | 验收标准 |
| :--- | :--- | :--- |
| **P0：最小性能闭环 MVP** | `src/core/`（`ColumnModel` + `FenwickTree` + `VirtualEngine` 含 `scrollScale`）+ `src/dom/`（`RowPool` 含代次锁 + `CellPool` + `HeaderRenderer` + `FrameScheduler`）+ **首日验证 `transform + sticky` 浏览器合成层表现** | 纯 HTML+TS Demo 跑 **50,000 行 × 500 列**，不固定动态行高，双向滚动 60fps，常驻 DOM < 450 节点 |
| **P0.5：动态高增强 & 整页吸顶** | `TextMeasurer` 离线文本预估 + `ScrollController` 整页粘性表头与吸底/置顶横向滚动条（含多区域净高扣减、KeepAlive 记忆、微前端缩放兼容）+ `FocusExpand` 原地展宽浮层 | 宽表横滚零跳动、整页吸顶丝滑无遮挡、窄列点击/编辑展开自如 |
| **P1：高频业务闭环** | `SelectionPlugin`、`ValidationModel`（Zod 全表校验 + 双机制消红）、`TreePlugin`、`GroupPlugin`、`ExpandPlugin`、置顶/附属/空行、表尾汇总、`SpanPlugin`（三区合并层）、当前行/十字高亮、`getRecordset()`、全屏 | 覆盖中后台高密度数据工作台 90% 业务场景 |
| **P2：重交互增强** | `DragPlugin`（列/行/树/行高拖拽）、`RangePlugin`（框选复制粘贴）、`StatusBarPlugin`、`FlashPlugin`、`UndoRedoPlugin`、`SearchPlugin`、`ContextMenuPlugin` | 交互手感对标 AG Grid / Excel |
| **P3：Vue 胶水与灰度接入** | `utable-grid/vue`（极薄 `<Teleport>` Portal 桥接 `CustomMountAdapter` + Teleported 表单报错字段按需 `watch` 消红 + 业务表格 API 适配） | 业务可按页面灰度接入，零痛迁移 |
| **Backlog（按需开启）** | Web Worker 通道、`FillHandle` 填充柄、`SSRM` 分块缓存、`Print/Import` | 仅当真实业务出现对应瓶颈或强需求时按插件独立追加 |
