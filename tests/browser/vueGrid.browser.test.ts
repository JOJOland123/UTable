import { afterEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import { useTable } from "../../src/vue";

interface VueRow {
  id: number;
  name: string;
  status: string;
  amount: number;
}

const mountedApps: Array<{ app: App; host: HTMLDivElement }> = [];

function nextFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    let left = count;
    const tick = (): void => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const item = mountedApps.pop()!;
    item.app.unmount();
    item.host.remove();
  }
  document.body.innerHTML = "";
});

describe("UTable Vue 3 real-browser Teleport portal pooling (Chromium)", () => {
  it("mounts custom cell slots via Teleport pool, reuses slots on scroll, and cleans up on unmount", async () => {
    const host = document.createElement("div");
    host.style.width = "820px";
    document.body.style.margin = "0";
    document.body.appendChild(host);

    const rows: VueRow[] = Array.from({ length: 120 }, (_, i) => ({
      id: i + 1,
      name: `项目 ${i + 1}`,
      status: i % 2 === 0 ? "进行中" : "已完成",
      amount: (i + 1) * 100,
    }));

    const [Table, tableApi] = useTable<VueRow>({
      rowKey: "id",
      height: 320,
      rowHeight: 40,
      showSeq: true,
      showCheckbox: true,
      data: rows,
      columns: [
        { field: "name", title: "名称", width: 200 },
        { field: "status", title: "状态", width: 160, slots: { default: "status" } },
        { field: "amount", title: "金额", width: 160 },
      ],
    });

    const Root = defineComponent({
      setup() {
        return () =>
          h(Table, null, {
            status: ({ row }: { row: VueRow }) =>
              h("span", { class: "vue-status-tag", "data-id": String(row.id) }, row.status),
          });
      },
    });

    const app = createApp(Root);
    app.mount(host);
    mountedApps.push({ app, host });

    await nextTick();
    await nextFrames(4);

    const initialTags = [...host.querySelectorAll<HTMLElement>(".vue-status-tag")];
    expect(initialTags.length).toBeGreaterThan(0);
    expect(initialTags.length).toBeLessThan(30);
    expect(initialTags.some((el) => el.dataset.id === "1")).toBe(true);

    // Scroll deep into list and verify Teleport slot contents update cleanly without leaking excess nodes
    tableApi.scrollToCell(80);
    await nextTick();
    await nextFrames(4);

    const scrolledTags = [...host.querySelectorAll<HTMLElement>(".vue-status-tag")];
    expect(scrolledTags.some((el) => el.dataset.id === "80")).toBe(true);
    expect(scrolledTags.length).toBeLessThan(30);

    // Unmount Vue app and ensure zero orphan DOM remains
    app.unmount();
    mountedApps.pop();
    expect(host.querySelector(".ut-root")).toBeNull();
    expect(document.querySelectorAll(".vue-status-tag").length).toBe(0);
    host.remove();
  });
});
