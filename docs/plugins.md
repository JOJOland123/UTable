# 插件系统与内置插件指南 (`utable-grid/plugins`)

UTable 通过轻量化的 `use(plugin)` 插件机制把非核心渲染职责解耦，所有内置与自定义插件共享同一套 `GridPlugin` 生命周期契约：挂载时注册图层、行变换或事件监听，表格销毁（`grid.destroy()`）时自动全部清理释放。

```ts
import { createGrid } from "utable-grid";
import {
  createColumnSettingsPlugin,
  createStatusBarPlugin,
  createBannerLayerPlugin,
  createRowFilterPlugin,
} from "utable-grid/plugins";
```

---

## 1. 挂载插件的方式

<!-- framework:vue -->
在 Vue 3 中，挂载后通过 `tableApi.getGrid()?.use(plugin)` 链式挂载插件：

```ts
onMounted(() => {
  tableApi
    .getGrid()
    ?.use(createColumnSettingsPlugin({ title: "员工台账" }))
    .use(createStatusBarPlugin());
});
```
<!-- /framework -->

<!-- framework:native -->
在原生 TS/JS 中，直接链式调用 `grid.use(plugin)`：

```ts
const grid = createGrid(container, { columns, data, rowKey: "id" })
  .use(createColumnSettingsPlugin({ title: "员工台账" }))
  .use(createStatusBarPlugin());
```
<!-- /framework -->

> 同名插件（`plugin.name` 相同）重复调用 `use()` 时会被自动去重忽略，防止重复挂载 DOM 或重复绑定事件。

---

## 2. 内置插件一览（`src/plugins/index.ts`）

| 工厂函数 | 插件名 (`name`) | 核心用途 | 主要配置参数 |
| :--- | :--- | :--- | :--- |
| `createColumnSettingsPlugin(cfg?)` | `utable:column-settings` | 在 `header-after` 插槽挂载工具条，提供弹窗式列显隐开关、左右固定切换、上下调序、重置列与导出 CSV | `title`、`allowExport`（默认 `true`）、`settingsButtonText`、`exportButtonText` |
| `createStatusBarPlugin(cfg?)` | `utable:status-bar` | 在 `footer-after` 挂载聚合状态栏，实时同步总行数、已选行数与框选行数 | `StatusBarConfig`（`enabled`、`height`） |
| `createBannerLayerPlugin(name, slot, render)` | 自定义 `name` | 向指定图层位置注入自定义横幅、统计卡片或筛选摘要条 | `slot`: `"header-after" \| "body-overlay" \| "footer-after"`，`render(el, grid)` 可选返回清理函数 |
| `createRowFilterPlugin(name, predicate)` | 自定义 `name` | 通过 `registerRowTransform("filter")` 注入业务自定义行级过滤规则 | `predicate: (row, index) => boolean` |
| `createUndoRedoPlugin(cfg?)` | `utable:undo-redo` | 桥接全局 `Ctrl/Cmd+Z` 与 `Ctrl/Cmd+Y`（聚焦输入框时不拦截） | `UndoRedoConfig`（`enabled`） |
| `createSearchPlugin(cfg?)` | `utable:search` | 监听全局 `Ctrl/Cmd+F` 调用 `grid.openSearch()` | `SearchConfig`（`enabled`） |
| `createFlashChangesPlugin(cfg?)` | `utable:flash-changes` | 监听 `row-change` 自动调用 `grid.flashCells()` 闪烁变更单元格 | `FlashConfig`（`enabled`） |
| `createContextMenuPlugin(cfg?)` | `utable:context-menu` | 订阅 `cell-click` 并透出单元格巡检回调 `onCellInspect` | `enabled`、`onCellInspect` |

> 另导出 `createPluginRegistry()` 供框架或业务外层集中维护已安装插件表。

---

## 3. 常用内置插件示例

### 3.1 列显隐与 CSV 导出工具条 (`createColumnSettingsPlugin`)

```ts
grid.use(
  createColumnSettingsPlugin({
    title: "订单明细",
    settingsButtonText: "显示列配置",
    exportButtonText: "下载 CSV",
    allowExport: true,
  }),
);
```

- 列配置面板会自动通过 `attachPopupLayer` 自适应高 `z-index` 弹框与 `<dialog open>` 宿主，点击面板外部自动收起。

### 3.2 顶部提示横幅 (`createBannerLayerPlugin`)

```ts
grid.use(
  createBannerLayerPlugin("demo:notice-banner", "header-after", (el, instance) => {
    el.style.cssText = "padding:6px 12px;font-size:12px;background:#eff6ff;color:#1d4ed8;";
    const refresh = () => {
      const { updateRecords } = instance.getRecordset();
      el.textContent = `当前待提交修改：${updateRecords.length} 行`;
    };
    refresh();
    return instance.on("row-change", refresh);
  }),
);
```

### 3.3 常驻业务前置过滤 (`createRowFilterPlugin`)

```ts
grid.use(
  createRowFilterPlugin("demo:only-active", (row) => !row.archived),
);
```

---

## 4. 编写自定义插件 (`GridPlugin<Row>`)

`ctx`（`GridPluginContext<Row>`）暴露四个核心成员：

| 成员 | 类型签名 | 说明 |
| :--- | :--- | :--- |
| `ctx.grid` | `GridInstance<Row>` | 当前表格实例门面 |
| `ctx.registerRowTransform(stage, fn)` | `stage: "filter" \| "sort" \| "flatten"` | 注入数据管线变换函数，返回注销函数 |
| `ctx.registerLayer(slot, el)` | `slot: "header-after" \| "body-overlay" \| "footer-after"` | 向表格指定图层区域挂载 DOM 节点，返回移除函数 |
| `ctx.on(event, handler)` | `GridEventMap<Row>` 事件订阅 | 订阅表格核心事件，返回取消订阅函数 |

```ts
import type { GridPlugin } from "utable-grid/core";

export function createSelectionBadgePlugin<Row>(): GridPlugin<Row> {
  return {
    name: "biz:selection-badge",
    install(ctx) {
      const badge = document.createElement("div");
      badge.style.cssText = "padding:4px 12px;font-size:12px;opacity:.85;";

      const sync = () => {
        const count = ctx.grid.getSelectionState().selectedCount;
        badge.textContent = `当前勾选行数：${count}`;
      };

      const removeLayer = ctx.registerLayer("footer-after", badge);
      const unsub = ctx.on("checkbox-change", sync);
      sync();

      // 返回的清理函数会在 grid.destroy() 时自动触发
      return () => {
        unsub();
        removeLayer();
      };
    },
  };
}
```
