import { describe, expect, it } from "vitest";
import { ref } from "vue";
import {
  createVueMountAdapter,
  createVuePortalPool,
  TableApi,
  UseTable,
  useTable,
  UTableApi,
} from "../src/vue";

interface DemoRow {
  id: number;
  name: string;
  amount: number;
}

describe("vue glue layer (useTable / UseTable / UTableApi / portalPool)", () => {
  it("useTable 与 UseTable 返回 [Table, tableApi] 并支持配置读写与远程 reload", async () => {
    const columnsRef = ref([{ id: "name", field: "name", title: "姓名", width: 120 }]);

    const [TableComp, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      columns: columnsRef,
      searchInfo: { dept: "rnd" },
      beforeFetch: (params) => ({ ...params, pageSize: 20 }),
      api: async (params) => ({
        records: [
          { id: 1, name: `员工-${String(params.dept ?? "")}`, amount: 100 },
          { id: 2, name: `员工-${String(params.keyword ?? "all")}`, amount: 200 },
        ],
      }),
      afterFetch: (res) => {
        const payload = res as { records: DemoRow[] };
        return payload.records;
      },
    });

    expect(typeof TableComp).toBe("object");
    expect(tableApi).toBeInstanceOf(UTableApi);
    expect(TableApi).toBe(UTableApi);
    expect(UseTable).toBe(useTable);

    const rows = await tableApi.reload({ keyword: "dev" });
    expect(rows.length).toBe(2);
    expect(rows[0]!.name).toBe("员工-rnd");
    expect(rows[1]!.name).toBe("员工-dev");
    expect(tableApi.loading.value).toBe(false);
    expect(tableApi.getData()).toHaveLength(2);
    expect(tableApi.getDisplayData()).toHaveLength(2);

    // 覆盖 fetchField 自动路径提取与 setProps / loadData / reloadData / setLoading / 未挂载兜底
    const [FieldTable, fieldApi] = UseTable<DemoRow>({
      rowKey: "id",
      fetchField: "payload.rows",
      api: async () => ({
        payload: {
          rows: [{ id: 9, name: "路径提取", amount: 900 }],
        },
      }),
      columns: [{ field: "name", title: "姓名", width: 120 }],
    });
    expect(typeof FieldTable).toBe("object");
    const extracted = await fieldApi.reload();
    expect(extracted).toEqual([{ id: 9, name: "路径提取", amount: 900 }]);

    fieldApi.setProps({ theme: "dark", loading: true });
    expect(fieldApi.getTheme()).toBe("dark");
    expect(fieldApi.loading.value).toBe(true);
    fieldApi.setLoading(false);
    expect(fieldApi.loading.value).toBe(false);

    fieldApi.setData([{ id: 11, name: "载入", amount: 110 }]);
    expect(fieldApi.getData()).toEqual([{ id: 11, name: "载入", amount: 110 }]);
    expect(fieldApi.getDisplayData()).toEqual([{ id: 11, name: "载入", amount: 110 }]);
    fieldApi.setData([{ id: 12, name: "重载", amount: 120 }]);
    expect(fieldApi.getData()).toEqual([{ id: 12, name: "重载", amount: 120 }]);
    fieldApi.setProps({
      pinnedTopRows: [{ id: 0, name: "置顶", amount: 0 }],
      pinnedBottomRows: [{ id: 99, name: "置底", amount: 999 }],
    });
    const propsSnap = fieldApi.getProps();
    expect(Object.isFrozen(propsSnap)).toBe(true);
    expect(propsSnap.pinnedTopRows).toHaveLength(1);
    expect(propsSnap.pinnedBottomRows).toHaveLength(1);
    expect(() => {
      (propsSnap as Record<string, unknown>).theme = "light";
    }).toThrow(TypeError);
    expect(fieldApi.getTheme()).toBe("dark");
    expect(fieldApi.getRecordset()).toEqual({
      insertRecords: [],
      updateRecords: [],
      removeRecords: [],
    });
    expect(fieldApi.getColumnState()).toEqual([]);
    expect(fieldApi.getValidationErrors().size).toBe(0);
    expect(fieldApi.getGrid()).toBeNull();
  });

  it("createVuePortalPool 支持节点复用更新、批量清理与基础适配器包装", () => {
    const pool = createVuePortalPool();
    const fakeContainerA = { id: "a" } as unknown as HTMLElement;
    const fakeContainerB = { id: "b" } as unknown as HTMLElement;
    const adapter = pool.createAdapter<{ text: string }>((p) => p.text);

    adapter.mount(fakeContainerA, { text: "A" });
    adapter.mount(fakeContainerB, { text: "B" });
    expect(pool.size()).toBe(2);
    const firstPortals = pool.renderPortals();
    expect(firstPortals).toHaveLength(2);
    const firstKeyA = firstPortals[0]!.key;

    // 池化单元格滚动更新参数，复用同一 Portal key
    adapter.update?.(fakeContainerA, { text: "A2" });
    expect(pool.size()).toBe(2);
    const secondPortals = pool.renderPortals();
    expect(secondPortals[0]!.key).toBe(firstKeyA);

    adapter.unmount?.(fakeContainerA);
    expect(pool.size()).toBe(1);

    pool.clear();
    expect(pool.size()).toBe(0);
    expect(pool.renderPortals()).toHaveLength(0);

    // 基础 CustomMountAdapter 包装校验
    let lastRendered = "";
    let cleaned = false;
    const basic = createVueMountAdapter<{ msg: string }>({
      render: (_el, p) => {
        lastRendered = p.msg;
      },
      cleanup: () => {
        cleaned = true;
      },
    });
    basic.mount(fakeContainerA, { msg: "hi" });
    expect(lastRendered).toBe("hi");
    basic.update?.(fakeContainerA, { msg: "bye" });
    expect(lastRendered).toBe("bye");
    basic.unmount?.(fakeContainerA);
    expect(cleaned).toBe(true);
  });
});
