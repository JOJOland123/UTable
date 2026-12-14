import { describe, expect, it } from "vitest";
import {
  ColumnModel,
  FilterModel,
  SearchModel,
  SelectionModel,
  VirtualEngine,
} from "../src/core";
import type { ColumnDef } from "../src/core";
import { createVuePortalPool } from "../src/vue";

interface BenchRow {
  id: number;
  empNo: string;
  dept: string;
  salary: number;
  [extra: string]: string | number;
}

describe("UTable 50k × 500 core & Vue portal performance benchmarks", () => {
  it("completes 50,000 × 500 model init, 1,000 scroll queries, O(1) select-all, filter, search & 10k Vue portal recycles within budget", () => {
    const ROW_COUNT = 50_000;
    const COL_COUNT = 500;

    const cols: ColumnDef<BenchRow>[] = [
      { id: "id", field: "id", title: "#", width: 70, fixed: "left" },
      { id: "empNo", field: "empNo", title: "工号", width: 130, fixed: "left" },
      { id: "dept", field: "dept", title: "部门", width: 150 },
      { id: "salary", field: "salary", title: "月薪", width: 120 },
    ];
    for (let c = 4; c < COL_COUNT; c++) {
      cols.push({ id: `ext_${c}`, field: `ext_${c}`, title: `指标${c}`, width: 110 });
    }

    const depts = ["基础架构组", "交互设计部", "数据智能组", "工程效能部"];
    const rows: BenchRow[] = new Array(ROW_COUNT);
    for (let i = 0; i < ROW_COUNT; i++) {
      rows[i] = {
        id: i + 1,
        empNo: `EMP${100001 + i}`,
        dept: depts[i % depts.length]!,
        salary: 12000 + ((i * 293) % 30000),
      };
    }

    // 1. 50,000 × 500 列模型 + FenwickTree + 虚拟引擎初始化
    const tInit0 = performance.now();
    const colModel = new ColumnModel<BenchRow>();
    colModel.setColumns(cols, 1280);
    const virtualEngine = new VirtualEngine<BenchRow>();
    virtualEngine.reset(rows, 48);
    const initMs = performance.now() - tInit0;

    // 2. 1,000 次随机双向可视区（Y + X）计算
    const tScroll0 = performance.now();
    const maxV = Math.max(1, virtualEngine.getVirtualHeight() - 600);
    const maxX = Math.max(1, colModel.totalWidth - 1000);
    let checksum = 0;
    for (let i = 0; i < 1000; i++) {
      const yOff = (i * 7919) % maxV;
      const xOff = (i * 3571) % maxX;
      const yr = virtualEngine.computeYRange(yOff, 600, 4);
      const xr = colModel.getVisibleCenterRange(xOff, 1000, 2);
      checksum += yr.startIndex + xr.endIndex;
    }
    const scroll1000Ms = performance.now() - tScroll0;
    expect(checksum).toBeGreaterThan(0);

    // 3. 50,000 行 O(1) 全选与单行排除切换
    const selModel = new SelectionModel<BenchRow>();
    selModel.syncRows(rows, (r) => r.id);
    const tSel0 = performance.now();
    selModel.toggleAll(true);
    selModel.toggleRow(rows[12345]!.id);
    const selMs = performance.now() - tSel0;
    expect(selModel.getState().selectedCount).toBe(ROW_COUNT - 1);

    // 4. 50,000 行多条件列筛选
    const filterModel = new FilterModel<BenchRow>();
    filterModel.setFilter("dept", { type: "select", selectedValues: ["基础架构组", "数据智能组"] });
    filterModel.setFilter("salary", { type: "number", min: 25000 });
    const tFilter0 = performance.now();
    const filtered = filterModel.filterRows(rows, (id) => colModel.getColumn(id));
    const filter50kMs = performance.now() - tFilter0;
    expect(filtered.length).toBeGreaterThan(0);

    // 5. 50,000 行全表查找（首屏固定列/业务列匹配）
    const searchModel = new SearchModel<BenchRow>();
    const tSearch0 = performance.now();
    const searchRes = searchModel.search({
      query: "EMP149",
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (idx) => ({ row: rows[idx]!, rowKey: rows[idx]!.id, dataIndex: idx }),
      columns: colModel.getDisplayColumns(),
      maxMatches: 200,
    });
    const search50kMs = performance.now() - tSearch0;
    expect(searchRes.total).toBe(200);

    // 6. Vue <Teleport> Portal 池 10,000 次单元格滚动复用压测
    const pool = createVuePortalPool();
    const containers: HTMLElement[] = Array.from(
      { length: 200 },
      (_, i) => ({ id: `slot-${i}` }) as unknown as HTMLElement,
    );
    const adapter = pool.createAdapter<{ text: string }>((p) => p.text);
    const tPortal0 = performance.now();
    for (let i = 0; i < 200; i++) {
      adapter.mount(containers[i]!, { text: `init-${i}` });
    }
    for (let step = 0; step < 10_000; step++) {
      adapter.update?.(containers[step % 200]!, { text: `v-${step}` });
    }
    const portals = pool.renderPortals();
    const vuePortal10kMs = performance.now() - tPortal0;
    expect(pool.size()).toBe(200);
    expect(portals).toHaveLength(200);
    pool.clear();

    const benchMetrics = {
      initMs: Math.round(initMs * 100) / 100,
      scroll1000Ms: Math.round(scroll1000Ms * 100) / 100,
      selectAll50kMs: Math.round(selMs * 100) / 100,
      filter50kMs: Math.round(filter50kMs * 100) / 100,
      search50kMs: Math.round(search50kMs * 100) / 100,
      vuePortal10kRecyclesMs: Math.round(vuePortal10kMs * 100) / 100,
    };
    console.log("UTABLE_PERF_BENCH:", JSON.stringify(benchMetrics));

    expect(initMs).toBeLessThan(300);
    expect(scroll1000Ms).toBeLessThan(80);
    expect(selMs).toBeLessThan(30);
    expect(filter50kMs).toBeLessThan(250);
    expect(search50kMs).toBeLessThan(1500);
    expect(vuePortal10kMs).toBeLessThan(150);
  });
});
