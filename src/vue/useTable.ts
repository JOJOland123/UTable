import { defineComponent, h, type Component } from "vue";
import { UTable } from "./UTable";
import { UTableApi } from "./tableApi";
import type { UTableProps, UTableRenderProps, UseTableReturnType } from "./types";

/**
 * 组合式表格入口（Hooks 模式），返回 `[Table, tableApi]` 元组。
 *
 * `options` 使用 `NoInfer` 包裹，避免在列渲染/请求回调里引用解构出的 `tableApi` 时发生 TS 循环推导。
 *
 * @example
 * ```tsx
 * const [Table, tableApi] = useTable<OrderRow>({
 *   rowKey: "id",
 *   api: fetchOrders,
 *   columns: [
 *     { id: "orderNo", field: "orderNo", title: "订单号", width: 160 },
 *   ],
 * });
 * ```
 */
export function useTable<Row = Record<string, unknown>>(
  options: NoInfer<UTableProps<Row>>,
): UseTableReturnType<Row> {
  const tableApi = new UTableApi<Row>(options);

  const Table = defineComponent(
    (props: UTableRenderProps<Row>, { attrs, slots }) => {
      return () =>
        h(
          UTable as Component,
          { ...props, ...attrs, tableApi: tableApi as UTableApi<Record<string, unknown>> },
          slots,
        );
    },
    {
      name: "UTableRender",
      inheritAttrs: false,
    },
  );

  return [Table, tableApi] as unknown as UseTableReturnType<Row>;
}

/** `useTable` 的大写别名，支持 `const [Table, tableApi] = UseTable(...)` 调用习惯 */
export const UseTable = useTable;
