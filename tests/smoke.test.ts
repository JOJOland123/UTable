import { describe, expect, it } from "vitest";
import pkg from "../package.json";
import type { FieldChange, RenderRow } from "../src/core";
import { UTABLE_VERSION } from "../src";
import {
  UTABLE_VERSION as CORE_VERSION,
  getValueByPath,
  isBoolean,
  isFunction,
  isNumber,
  isObject,
  isRowKey,
  isString,
  setValueByPath,
} from "../src/core";
import { createPluginRegistry } from "../src/plugins";
import { createVueMountAdapter } from "../src/vue";

describe("UTable scaffold exports", () => {
  it("exports consistent version across root and core subpaths", () => {
    expect(UTABLE_VERSION).toBe(pkg.version);
    expect(CORE_VERSION).toBe(UTABLE_VERSION);
  });

  it("initializes plugin registry and vue adapter placeholder", () => {
    const registry = createPluginRegistry();
    expect(registry.plugins.size).toBe(0);

    let mounted = false;
    const adapter = createVueMountAdapter<{ label: string }>({
      render: () => {
        mounted = true;
      },
    });
    expect(typeof adapter.mount).toBe("function");
    expect(mounted).toBe(false);
  });

  it("narrows discriminated RenderRow union and represents batched FieldChange", () => {
    interface DemoRow {
      amount: number;
      currency: string;
    }

    const rowNode: RenderRow<DemoRow> = {
      type: "group",
      rowKey: "grp-CNY",
      rowIndex: 0,
      groupField: "currency",
      groupValue: "CNY",
      level: 0,
      isExpanded: true,
      children: [{ amount: 100, currency: "CNY" }],
    };

    const changes: FieldChange[] = [
      { field: "amount", oldValue: 100, newValue: 200, colId: "actualAmount" },
      { field: "currency", oldValue: "CNY", newValue: "USD", colId: "actualAmount" },
    ];

    expect(rowNode.type === "group" ? rowNode.children.length : 0).toBe(1);
    expect(changes).toHaveLength(2);
  });

  it("reads and writes nested dot-path values cleanly", () => {
    const row: Record<string, unknown> = { order: { buyer: { name: "Alice" } } };
    expect(getValueByPath(row, "order.buyer.name")).toBe("Alice");
    setValueByPath(row, "order.buyer.city", "Shanghai");
    expect(getValueByPath(row, "order.buyer.city")).toBe("Shanghai");
  });

  it("verifies core runtime type-guard utilities", () => {
    expect(isString("abc")).toBe(true);
    expect(isString(123)).toBe(false);
    expect(isNumber(0)).toBe(true);
    expect(isNumber("0")).toBe(false);
    expect(isBoolean(false)).toBe(true);
    expect(isBoolean(0)).toBe(false);
    expect(isFunction(() => 1)).toBe(true);
    expect(isFunction({})).toBe(false);
    expect(isObject({})).toBe(true);
    expect(isObject(null)).toBe(false);
    expect(isObject("str")).toBe(false);
    expect(isObject(123)).toBe(false);
    expect(isRowKey("k1")).toBe(true);
    expect(isRowKey(100)).toBe(true);
    expect(isRowKey(0)).toBe(true);
    expect(isRowKey("")).toBe(false);
    expect(isRowKey(Number.NaN)).toBe(false);
    expect(isRowKey(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isRowKey(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isRowKey(null)).toBe(false);
  });
});
