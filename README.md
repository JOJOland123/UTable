# UTable

> 高性能纯原生 JS/TS DOM 数据表格引擎（零框架依赖），支持 **50,000 × 500** 双向双池虚拟滚动、内容自适应动态行高、原生 `sticky` 固定列、整页吸顶吸底与暗黑主题，并提供 `[Table, tableApi] = useTable(options)` 组合式风格的 Vue 3 胶水层。

- **在线文档与全量参数手册**：https://jojoland123.github.io/UTable/docs.html
- **原生 50,000 × 500 演示工作台**：https://jojoland123.github.io/UTable/
- **Vue 3 `useTable` 交互演示**：https://jojoland123.github.io/UTable/vue-demo.html
- **安装**：`pnpm add utable-grid` 或 `npm install utable-grid`

## 核心能力与特性文档

| 主题 | 核心能力概览 | 文档 |
| :--- | :--- | :--- |
| **快速上手与接入** | 安装、多入口、5 分钟 Vue 3 / 原生 TS 示例、Element Plus / AntD 混用与 FAQ | [docs/getting-started.md](./docs/getting-started.md) |
| **架构设计** | 6 大正交底层原语、双池架构与总体演进路线 | [docs/architecture.md](./docs/architecture.md) |
| **列与多级表头** | 基础列、`type: "seq"` 序号列、点路径、`children` 多级分组表头、左右固定列、列宽/列序拖拽、状态快照 | [docs/columns-and-headers.md](./docs/columns-and-headers.md) |
| **选择与框选复制** | 50,000 行 O(1) 全选、Shift 连选、单选、Excel 区域框选与自定义 TSV 复制粘贴 | [docs/selection-and-range.md](./docs/selection-and-range.md) |
| **树/分组/展开/合并** | 树形折叠与级联、多级分组小计与吸顶组头、自适应展开行、三区独立跨行合并 | [docs/tree-group-expand-span.md](./docs/tree-group-expand-span.md) |
| **置顶/置底/汇总/附属** | 置顶行、置底固定行、表尾 `showSummary`、前置/后置附属通栏行、`rowGap` | [docs/pinned-attached-summary.md](./docs/pinned-attached-summary.md) |
| **编辑/校验/历史** | 多字段联合编辑、`row-change`、CRUD `getRecordset()`、Zod/全表校验与自动消红、撤销重做 | [docs/editing-validation-history.md](./docs/editing-validation-history.md) |
| **排序/筛选/查找** | 仅点图标触发多列排序、仅点漏斗图标列筛选（文本/枚举/数值/自定义/服务端）、Ctrl+F 查找替换 | [docs/filter-sort-search.md](./docs/filter-sort-search.md) |
| **交互与主题** | `FocusExpand` 窄列原地放大、Element Plus / Ant Design Vue 混用适配、全局/列级 `showOverflow` 省略与可移入自定义 `tooltip`、弹框浮层层级自适应、行/行高拖拽、右键菜单、状态栏、暗黑模式 | [docs/interaction-and-theme.md](./docs/interaction-and-theme.md) |
| **Vue 3 胶水层** | `const [Table, tableApi] = useTable(options)`（及 `UseTable`）、`<Teleport>` 池化插槽、单向 `data` + `tableApi`、`#empty` 插槽、远程 `api` | [docs/vue-use-table.md](./docs/vue-use-table.md) |
| **插件与扩展开发** | 8 个内置插件（列设置/状态栏/横幅/过滤等）与自定义 `GridPlugin` 开发指南 | [docs/plugins.md](./docs/plugins.md) |
| **全量参数与 API 手册** | `rowKey` 是否必填、表格/列/子配置全部参数、Vue Props 与插槽、事件、实例方法 | [docs/api-reference.md](./docs/api-reference.md) |
| **性能压测报告** | Node + Chromium 真实 **50,000 × 500** 核心与 Vue 胶水层压测指标与优化说明 | [docs/performance.md](./docs/performance.md) |

---

## 快速开始

### 1. 纯原生 TS/JS 用法

```ts
import { createGrid } from "utable-grid";
import "utable-grid/style.css";

const grid = createGrid(document.getElementById("app")!, {
  columns: [
    { id: "id", field: "id", title: "ID", width: 100, fixed: "left" },
    { id: "name", field: "name", title: "名称", width: 180, sortable: true, filter: true },
  ],
  data: [{ id: 1, name: "UTable" }],
  getRowKey: (row) => row.id,
});
```

### 2. Vue 3 `useTable` / `UseTable` 用法

```vue
<script setup lang="ts">
import { useTable, type VueColumnDef } from "utable-grid/vue";
import "utable-grid/style.css";

interface OrderRow {
  id: number;
  orderNo: string;
  amount: number;
}

const columns: VueColumnDef<OrderRow>[] = [
  { id: "orderNo", field: "orderNo", title: "订单号", width: 160, sortable: true, filter: true },
  { id: "amount", field: "amount", title: "金额", width: 120, slots: { default: "amountCell" } },
];

const [Table, tableApi] = useTable<OrderRow>({
  rowKey: "id",
  api: fetchOrders,
  columns,
});
</script>

<template>
  <Table @row-click="({ row }) => console.log(row.orderNo)">
    <template #amountCell="{ row }">¥{{ row.amount }}</template>
  </Table>
</template>
```

### 多入口按需引入

```ts
import type { GridOptions, ColumnDef } from "utable-grid/core";
import { createGrid } from "utable-grid/dom";
import { createPluginRegistry } from "utable-grid/plugins";
import { UseTable, useTable, UTable, UTableApi } from "utable-grid/vue";
```

---

## 本地开发、演示与验证

```bash
pnpm install
pnpm run dev        # 启动开发服务器：原生工作台 (/)、Vue 演示 (/vue-demo.html) 与文档站 (/docs.html)
pnpm run typecheck  # TypeScript 严格类型检查
pnpm run test:unit  # 运行 16 个单元测试文件（65 条用例，含 DOM 集成、Vue 挂载、组件库弹层兼容与老内核回退探测）
pnpm run test:perf  # 独立运行 50,000 × 500 性能基准测试（避免并行 Worker 干扰）
pnpm run test:run   # 依次运行 test:unit 与 test:perf（17 个测试文件 / 66 条用例）
pnpm run build      # 打包 ESM 多入口（含 CSS sideEffects 声明）与 .d.ts 类型声明
```

## License

[MIT](./LICENSE)
