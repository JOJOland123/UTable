# UTable 性能原理与实测基准报告

## 1. 核心高性能架构设计

1. **双向双池虚拟滚动 (`VirtualEngine` + `RowPool` + `CellPool`)**
   - 仅维持视口及少量 `overscan` 缓冲区内的 DOM 行节点与横向可视列节点；`CellPool.render` 基于 `(centerColsRef, startCol, endCol)` 窗口缓存与复用中间区有序槽位集合，纵向滚动时达成零 Set/Array 分配与零 DOM 重排。
2. **零额外 DOM 纯文本省略格与热路径零重排**
   - 现代浏览器使用单节点 `.ut-cell--text`（`display: block; align-content: center`）直出 Text 节点，比外包 `<span>` 减少每帧约 400+ DOM 节点；老版本浏览器（Chrome < 123 等）经一次性布局探测自动回退至 `.ut-cell-text` 包装节点。
   - `CellTooltipController` 将 `scrollWidth` / `clientWidth` 测量延迟至 `showDelay` 到期后再执行，高速扫过单元格零同步强制重排；`canDescendantScrollY` 对普通单元格短回路返回 `false`。
3. **O(log N) Fenwick Tree 动态行高 + 固定行高零多余重绘**
   - 树状数组前缀和定位视口首行仅需对数复杂度；`ResizeObserver` 批量实测动态行高时通过高水位锚点补偿与 `generation` 代次锁杜绝跳动；固定行高模式下滚轮切换跳过无意义的延迟空闲重绘。
4. **超大虚拟高度线性缩放 (`MAX_DOM_HEIGHT`)**
   - 当 10 万~30 万行逻辑高度超过浏览器最大滚动画布上限时自动启用线性比例映射 `scrollScale`，拖动到底绝不截断。
5. **Vue `<Teleport>` 池化最小粒度重绘 & 独立 Tooltip 层**
   - `createVuePortalPool` 滚动复用仅更新对应格子的 `ShallowRef` 参数；表级 `#tooltip` 与列级 `slots.tooltip` 挂在独立的 `VuePortalLayer` 单例上，Tooltip 打开/关闭触发 0 次表体单元格重绘。
6. **大表列筛选缓存与分片异步 Ctrl+F 搜索**
   - `FilterModel.collectDistinctOptions` 按 `dataVersion` 缓存枚举候选；`SearchModel.searchAsync` 采用 6ms 时间片分块扫描与防抖取消，50,000 × 500 检索不阻塞输入与滚动。

---

## 2. 本次实测基准数据

> 以下数据均基于本次提交前在当前开发机（Node.js + Vitest 与真实 Chromium 浏览器通过 `ego-browser` 实测 `/` 与 `/vue-demo.html`）实跑测得，非理论估算。

### 2.1 Node 内核与胶水层基准（`tests/performance.test.ts`）

| 压测项 | 规模 | 实测耗时 | 断言阈值 |
| :--- | :--- | :--- | :--- |
| 列模型 + Fenwick Tree + 虚拟引擎初始化 | 50,000 行 × 500 列 | **4.74 ms** | `< 300 ms` |
| 随机双向可视区间计算（Y + X 轴） | 1,000 次跨区跳转 | **2.43 ms** | `< 80 ms` |
| O(1) 全选与单行排除切换 | 50,000 行 | **0.13 ms** | `< 30 ms` |
| 多条件列筛选（枚举 + 数值区间） | 50,000 行 | **28.28 ms** | `< 250 ms` |
| 全表关键字扫描（最坏扫完 2,500 万格） | 50,000 行 × 500 列 | **459.08 ms** | `< 900 ms` |
| Vue `<Teleport>` Portal 池滚动参数更新 | 200 池槽位 / 10,000 次复用 | **4.38 ms** | `< 150 ms` |

### 2.2 Chromium 真实渲染与交互压测（50,000 行 × 500 列）

| 指标 | 纯原生内核 (`/`) | Vue `UseTable` + `<Teleport>` 插槽 (`/vue-demo.html`) |
| :--- | :--- | :--- |
| 数据规模 | 50,000 行 × 500 列 | 50,000 行 × 500 列（含 Vue 输入框/徽章/按钮/Tooltip 插槽） |
| 首次渲染 / 切换渲染耗时 | **82.4 ms**（页面 `m-init` 全量指标） | **23.7 ms**（首挂 1k×20）/ **97.1 ms**（切至 50k×500） |
| 表体常驻 DOM 总数 | **1,779 节点**（池 `17 行`） | **1,144 节点**（含独立 Teleport Portal 宿主） |
| 跨屏连续滚动均帧耗时 | 纵滚（`9,500px/帧`）**16.66 ms** · 横滚（`2,400px/帧`）**20.61 ms** | 纵滚整屏跳跃（`9,500px/帧`）**62.46 ms** · 横滚（`2,400px/帧`）**42.80 ms** |
| 控制台异常数 | **0** | **0** |

> 说明：跨屏压测为每帧强制跨越 **9,500px（约 206 行，整屏全部单元格刷新）** 与 **2,400px（全横向视口换列）** 的极限跳跃测试，即便全屏每个 `<input>` / `<button>` Vue 插槽每帧全量更新，依然维持零报错与恒定千级 DOM 节点。

---

## 3. 自行复现命令

```bash
# 运行全部 16 个单元测试文件 + 隔离运行的 50k×500 性能基准（避免多核 Worker 争抢波动）
pnpm run test:run

# 也可单独运行单元测试或性能压测
pnpm run test:unit
pnpm run test:perf

# 启动本地工作台，访问 / （原生）与 /vue-demo.html（Vue useTable + 实时压测）
pnpm run dev
```
