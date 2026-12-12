# UTable

> 高性能纯原生 JS/TS DOM 数据表格引擎（零框架依赖），支持双向双池虚拟滚动、内容自适应动态行高、原生 `sticky` 固定列与整页粘性表头，并提供可选 Vue 3 胶水层。

## 架构特性

- **单包多入口**：支持按需引入 `utable`、`utable/core`、`utable/dom`、`utable/plugins`、`utable/vue`、`utable/style.css`。
- **零框架核心**：`core/` 与 `dom/` 100% 纯 TypeScript + 原生 DOM，无框架响应式 Proxy 与 VNode Diff 开销。
- **双池双向虚拟滚动**：支持 **50,000+ 行 × 500+ 列**，表体常驻 DOM 恒定锁死在视口级别，配合 Fenwick Tree（$O(\log N)$）动态行高与锚点行防跳动。
- **单行 Flex + `position: sticky`**：彻底告别多套 `<table>` 滚动对齐与行高错位问题。
- **强业务与类 Excel 能力**：支持多级表头、树形/分组/展开/置顶/附属行、跨行合并三区层、字段级全表校验（兼容 Zod）与 `FocusExpand` 窄列点击/聚焦展开。

详细设计与演进路线请见 [架构与核心接口设计文档](./docs/architecture.md)。

## 快速开始

```ts
import { createGrid } from "utable";
import "utable/style.css";

const grid = createGrid(document.getElementById("app")!, {
  columns: [
    { id: "id", field: "id", title: "ID", width: 100, fixed: "left" },
    { id: "name", field: "name", title: "名称", width: 180 },
  ],
  data: [{ id: 1, name: "UTable" }],
  getRowKey: (row) => row.id,
});
```

### 多入口按需引入

```ts
import type { GridOptions, ColumnDef } from "utable/core";
import { createGrid } from "utable/dom";
import { createPluginRegistry } from "utable/plugins";
import { createVueMountAdapter } from "utable/vue";
```

## 本地开发

```bash
pnpm install
pnpm run dev        # 启动 playground 本地调试页
pnpm run typecheck  # TypeScript 严格类型检查
pnpm run test:run   # 运行 Vitest 单元测试
pnpm run build      # 打包 ESM 多入口与 .d.ts 类型声明
```

## License

[MIT](./LICENSE)
