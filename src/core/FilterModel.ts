import type { ResolvedColumn } from "./ColumnModel";
import type {
  ColumnDef,
  ColumnFilterConfig,
  ColumnFilterMap,
  ColumnFilterOption,
  ColumnFilterValue,
} from "./types";
import { getValueByPath, isBoolean, isNumber, isObject, isString } from "./utils";

function isFilterEmpty(value: ColumnFilterValue | null | undefined): boolean {
  if (!value) return true;
  if (value.type === "text") {
    return !(value.text ?? "").trim();
  }
  if (value.type === "select") {
    return !value.selectedValues || value.selectedValues.length === 0;
  }
  if (value.type === "number") {
    const hasMin = isNumber(value.min) && Number.isFinite(value.min);
    const hasMax = isNumber(value.max) && Number.isFinite(value.max);
    return !hasMin && !hasMax;
  }
  return true;
}

/**
 * 轻量表头多列筛选状态与高速匹配引擎：
 * - 无激活条件时零拷贝短路返回原数组；
 * - 支持文本（contains / equals / startsWith）、多选枚举与数值闭区间，以及自定义 predicate。
 */
export class FilterModel<Row = Record<string, unknown>> {
  private readonly filters = new Map<string, ColumnFilterValue>();
  private activeColIds = new Set<string>();

  constructor(initial?: ColumnFilterMap) {
    if (initial) {
      this.setFilters(initial);
    }
  }

  /** 是否存在任意生效中的筛选条件（O(1) 短路） */
  hasActiveFilters(): boolean {
    return this.filters.size > 0;
  }

  /** 查询指定列当前是否处于筛选激活态 */
  isFiltered(colId: string): boolean {
    return this.filters.has(colId);
  }

  /** 获取激活筛选列 ID 只读集合（供表头漏斗图标高亮） */
  getActiveColIdSet(): ReadonlySet<string> {
    return this.activeColIds;
  }

  /** 设置或清除单列筛选条件，返回是否引起条件集合变化 */
  setFilter(colId: string, value: ColumnFilterValue | null): boolean {
    if (isFilterEmpty(value)) {
      if (!this.filters.has(colId)) return false;
      this.filters.delete(colId);
      this.activeColIds = new Set(this.filters.keys());
      return true;
    }

    const normalized: ColumnFilterValue = {
      ...value!,
      text: value!.text?.trim(),
      selectedValues: value!.selectedValues ? [...value!.selectedValues] : undefined,
    };
    this.filters.set(colId, normalized);
    this.activeColIds = new Set(this.filters.keys());
    return true;
  }

  /** 批量替换全部筛选条件 */
  setFilters(map: ColumnFilterMap): void {
    this.filters.clear();
    const entries = Object.entries(map);
    for (let i = 0; i < entries.length; i++) {
      const [colId, val] = entries[i]!;
      if (!isFilterEmpty(val)) {
        this.filters.set(colId, {
          ...val,
          text: val.text?.trim(),
          selectedValues: val.selectedValues ? [...val.selectedValues] : undefined,
        });
      }
    }
    this.activeColIds = new Set(this.filters.keys());
  }

  /** 清空指定列或全部列的筛选条件 */
  clear(colId?: string): boolean {
    if (colId !== undefined) {
      if (!this.filters.has(colId)) return false;
      this.filters.delete(colId);
      this.activeColIds = new Set(this.filters.keys());
      return true;
    }
    if (this.filters.size === 0) return false;
    this.filters.clear();
    this.activeColIds = new Set();
    return true;
  }

  /** 读取指定列当前筛选值 */
  getFilter(colId: string): ColumnFilterValue | undefined {
    return this.filters.get(colId);
  }

  /** 导出当前激活筛选条件快照 */
  getFilters(): ColumnFilterMap {
    const out: ColumnFilterMap = {};
    for (const [colId, val] of this.filters.entries()) {
      out[colId] = {
        ...val,
        selectedValues: val.selectedValues ? [...val.selectedValues] : undefined,
      };
    }
    return out;
  }

  /** 判断单条数据行是否同时满足全部已激活筛选条件 */
  matchesRow(row: Row, getColumn: (colId: string) => ResolvedColumn<Row> | undefined): boolean {
    if (this.filters.size === 0) return true;

    for (const [colId, cond] of this.filters.entries()) {
      const resolved = getColumn(colId);
      if (!resolved) continue;
      if (!this.matchesColumn(row, resolved.def, cond)) {
        return false;
      }
    }
    return true;
  }

  private matchesColumn(row: Row, colDef: ColumnDef<Row>, cond: ColumnFilterValue): boolean {
    const filterCfg: ColumnFilterConfig<Row> | undefined = isObject(colDef.filter)
      ? colDef.filter
      : undefined;

    if (filterCfg?.predicate) {
      return filterCfg.predicate(row, cond, colDef);
    }

    const candidateFields: string[] = [];
    if (colDef.field) candidateFields.push(colDef.field);
    if (colDef.fields) {
      for (let i = 0; i < colDef.fields.length; i++) {
        const f = colDef.fields[i]!;
        if (!candidateFields.includes(f)) candidateFields.push(f);
      }
    }

    if (cond.type === "text") {
      const needle = (cond.text ?? "").trim().toLowerCase();
      if (!needle) return true;
      const mode = cond.textMode ?? "contains";

      for (let i = 0; i < candidateFields.length; i++) {
        const raw = getValueByPath(row, candidateFields[i]!);
        if (raw === null || raw === undefined) continue;
        const hay = String(raw).toLowerCase();
        if (mode === "equals" && hay === needle) return true;
        if (mode === "startsWith" && hay.startsWith(needle)) return true;
        if (mode === "contains" && hay.includes(needle)) return true;
      }
      return false;
    }

    const primaryVal = colDef.field ? getValueByPath(row, colDef.field) : undefined;

    if (cond.type === "select") {
      const selected = cond.selectedValues;
      if (!selected || selected.length === 0) return true;
      for (let i = 0; i < selected.length; i++) {
        if (Object.is(primaryVal, selected[i]) || String(primaryVal) === String(selected[i])) {
          return true;
        }
      }
      return false;
    }

    if (cond.type === "number") {
      const num = isNumber(primaryVal) ? primaryVal : Number(primaryVal);
      if (!Number.isFinite(num)) return false;
      if (isNumber(cond.min) && Number.isFinite(cond.min) && num < cond.min) {
        return false;
      }
      if (isNumber(cond.max) && Number.isFinite(cond.max) && num > cond.max) {
        return false;
      }
      return true;
    }

    return true;
  }

  /** 过滤平铺行集合（无筛选时零拷贝返回原数组） */
  filterRows(
    rows: readonly Row[],
    getColumn: (colId: string) => ResolvedColumn<Row> | undefined,
  ): Row[] {
    if (this.filters.size === 0) return rows as Row[];
    const out: Row[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (this.matchesRow(row, getColumn)) {
        out.push(row);
      }
    }
    return out;
  }

  /** 过滤树形结构行（保留匹配节点及其完整祖先路径，避免克隆全部无关子树） */
  filterTreeRows(
    rows: readonly Row[],
    childrenField: string,
    getColumn: (colId: string) => ResolvedColumn<Row> | undefined,
  ): Row[] {
    if (this.filters.size === 0) return rows as Row[];

    const walk = (nodes: readonly Row[]): Row[] => {
      const result: Row[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]!;
        const children = getValueByPath(node, childrenField);
        const filteredChildren = Array.isArray(children) ? walk(children as Row[]) : [];
        if (this.matchesRow(node, getColumn) || filteredChildren.length > 0) {
          if (filteredChildren.length > 0 && Array.isArray(children)) {
            result.push({
              ...(node as Record<string, unknown>),
              [childrenField]: filteredChildren,
            } as Row);
          } else {
            result.push(node);
          }
        }
      }
      return result;
    };

    return walk(rows);
  }

  /** 为未手写 options 的多选枚举列从当前数据中安全采样采集去重选项 */
  collectDistinctOptions(
    rows: readonly Row[],
    col: ResolvedColumn<Row>,
    maxOptions = 200,
  ): ColumnFilterOption[] {
    const field = col.def.field;
    if (!field) return [];
    const directKey = field.includes(".") ? null : field;
    const seen = new Set<string>();
    const options: ColumnFilterOption[] = [];

    for (let i = 0; i < rows.length && options.length < maxOptions; i++) {
      const row = rows[i];
      const raw =
        directKey !== null && row
          ? (row as Record<string, unknown>)[directKey]
          : getValueByPath(row, field);
      if (raw === null || raw === undefined || raw === "") continue;
      const key = isString(raw) ? raw : String(raw);
      if (seen.has(key)) continue;
      seen.add(key);
      if (isString(raw) || isNumber(raw) || isBoolean(raw)) {
        options.push({ label: key, value: raw });
      } else {
        options.push({ label: key, value: key });
      }
    }
    return options;
  }
}
