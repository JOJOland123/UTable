# 底层实现原理与架构说明

UTable 的核心思路很直接：**内核用纯 TypeScript + 原生 DOM 实现，把大数据计算和频繁滚动更新留在框架之外；Vue 3 只作为轻量外壳，负责响应式 Props 桥接和插槽挂载。**

---

## 1. 三层目录结构

```text
src/
├── core/        # 纯 TS 数据与布局计算（零 DOM 依赖）
│   ├── ColumnModel.ts        # 列分组（左固定/中间/右固定）、多级表头矩阵、列宽与状态快照
│   ├── FenwickTree.ts        # 树状数组：O(log N) 计算累计行高与按 scrollTop 定位首行
│   ├── VirtualEngine.ts      # 纵/横双向可见区间计算、超大高度 scrollScale 映射
│   ├── SelectionModel.ts     # 多选/单选/跨页留选/树级联状态管理
│   ├── FilterModel.ts        # 文本/枚举/数值筛选与枚举缓存
│   ├── TreeModel.ts          # 树形展开与拍平索引
│   ├── GroupModel.ts         # 多级分组与聚合统计
│   ├── ValidationModel.ts    # 行级/字段级异步校验与错误映射
│   ├── SearchModel.ts        # 大表分片查找与替换
│   └── HistoryModel.ts       # 撤销/重做栈与脏单元格记录
│
├── dom/         # 原生 DOM 渲染与交互层
│   ├── GridRenderer.ts       # 薄装配入口与对外 GridInstance 门面
│   ├── GridContext.ts        # 共享运行时状态容器与事件总线
│   ├── GridRenderEngine.ts   # 主渲染周期（renderSync）、视口测量与动态行高锚点补偿
│   ├── GridDataCoordinator.ts / GridBodyPipeline.ts  # 排序/筛选/树/分组/展开/分页数据管线
│   ├── GridScrollCoordinator.ts / ScrollController.ts / OverlayScrollbar.ts  # 双向滚动、吸顶与悬浮滚动条
│   ├── GridInteractionBinder.ts / GridAppearanceController.ts  # 事件委托、交互装配与外观/主题/Locale
│   ├── RowPool.ts / CellPool.ts  # 行与单元格 DOM 复用池
│   ├── HeaderRenderer.ts     # 多级表头、排序/筛选入口、列宽拖拽
│   ├── PaginationBar.ts      # 内置分页条与弹层页码选择
│   ├── popupLayer.ts         # 浮层统一挂载与弹框 z-index / Top Layer 自适应
│   └── *Controller.ts        # 框选、键盘、拖拽、筛选面板、Tooltip、右键菜单、原地放大、查找条
│
├── plugins/     # 按需插件层（列设置、状态栏、自定义横幅与行过滤）
└── vue/         # Vue 3 封装层
    ├── UTable.ts             # 组件本体、浅监听同步与快捷功能列合并
    ├── useTable.ts           # [Table, tableApi] 组合式入口
    ├── tableApi.ts           # 命令式控制器与远程 api/reload 封装
    └── portal.ts             # Vue Teleport 插槽复用池
```

---

## 2. 几个关键问题底层是怎么做的

### 2.1 双向虚拟滚动 + 行/格 DOM 复用池
- **纵向**：`VirtualEngine` 根据 `scrollTop` 和视口高度，算出当前只需要显示哪几行（加上上下缓冲区）。`RowPool` 维护固定数量的行 DOM 节点，滚动时把滚出视口的行直接挪到新位置（改 `transform: translate3d` 和内容），**不反复 `createElement` / `remove`**。
- **横向**：500 列时同样不会全部渲染。左右固定列常驻，中间滚动区由 `VirtualEngine` 按 `scrollLeft` 二分算出可见列区间，`CellPool` 复用单元格 DOM，左右未渲染的列用空白占位宽度撑起总滚动宽度。

### 2.2 动态行高为什么滚动不跳动
- 固定行高直接乘法算位置；`rowHeight: "auto"` 时，底层用 **树状数组（`FenwickTree`）** 存每一行的真实高度，支持 `O(log N)` 查询任意行顶部偏移和按 `scrollTop` 反查首行。
- 单元格渲染后通过 `ResizeObserver` 批量回测真实高度并按 `rowKey` 缓存；刷新或树节点展开时复用已有高度缓存并锁定当前滚动锚点，避免画面突然跳动。
- 当几十万行总高度超过浏览器 DOM 最大像素限制时，`VirtualEngine` 自动做线性比例缩放（`scrollScale`），拖到底部不会截断。

### 2.3 左/中/右固定列对齐
- 表头、数据行、置顶/置底行和汇总行都采用同一套「左固定区 + 中间滚动区 + 右固定区」布局，左右固定列通过 `position: sticky` 贴边，横向滚动时三区天然同行对齐。
- 合并单元格（`SpanLayerRenderer`）也按左/中/右三个区域分别独立渲染，横向滚动时不会互相穿模或盖住固定列。

### 2.4 整页吸顶表头与吸底分页条
- `ScrollController` 会向上查找实际发生滚动的外层容器（支持页面 `window`、内部滚动 `div` 或嵌套滚动容器），在 `requestAnimationFrame` 中统一计算表格相对视口的位置。
- 滚过表头时，通过 `translate3d` 让表头贴顶、分页条与横向滚动条贴底，全程只走 GPU 合成层，不触发重排。

### 2.5 Vue 3 插槽为什么不卡（单向数据流 + Teleport 槽位池）
- **不做全表深度响应式**：`data` 只按引用变化触发 `setData()`，不对 5 万行对象做深度 `watch`；行内编辑通过 `setValue` / `updateRow` 直接写入内核并增量重绘当前单元格。
- **插槽池复用（`portal.ts`）**：单元格自定义插槽不是每个数据格创建一个组件，而是与 `CellPool` 复用槽一一绑定。滚动时只更新传入插槽的浅层参数对象（`row` / `value` / `errors`），组件实例持续复用，不会频繁挂载卸载。

### 2.6 大表全选、筛选与查找
- **5 万行秒级全选**：`SelectionModel` 在全选模式下只记录「全选标记 + 取消勾选的少量 `rowKey`」，点击全选是 `O(1)` 操作，无需遍历整张表。
- **筛选枚举缓存**：列头下拉多选选项按数据版本号缓存，同一批数据反复打开筛选弹窗不重复扫表。
- **后台分片查找**：`Ctrl+F` 搜索超过 5,000 行时，按 6ms 时间片分批扫描，输入新关键字立即取消上一轮任务，避免输入卡顿。

### 2.7 弹窗防遮挡（`popupLayer.ts`）
- Tooltip、列筛选、右键菜单、分页条数下拉和校验报错气泡统一由 `popupLayer.ts` 托管。
- 打开时自动沿祖先节点探测最高 `z-index`（适配 `el-dialog`、`a-modal` 等弹框）并顺延抬升；如果表格位于原生 `<dialog open>` 或全屏元素内，则自动挂到对应 Top Layer 宿主中，保证浮层永远在最上层且可交互。
