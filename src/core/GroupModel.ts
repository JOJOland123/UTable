import type { ResolvedColumn } from "./ColumnModel";
import type { GroupAggregator, GroupConfig, RowKey } from "./types";
import { getValueByPath, isFunction, isNumber } from "./utils";

/** 分组头展平项 */
export interface GroupFlattenedHeader<Row> {
  kind: "group";
  groupKey: RowKey;
  field: string;
  value: unknown;
  level: number;
  count: number;
  isExpanded: boolean;
  label: string;
  aggValues: Record<string, string | number>;
  children: Row[];
}

/** 分组展平后的渲染项（分组头或归属数据行） */
export type GroupFlattenedItem<Row> =
  | GroupFlattenedHeader<Row>
  | {
      kind: "data";
      row: Row;
      rowKey: RowKey;
      dataIndex: number;
      parentGroupKey: RowKey;
    };

/** 当前视口顶部归属的吸顶分组信息 */
export interface StickyGroupInfo<Row> {
  header: GroupFlattenedHeader<Row>;
  renderIndex: number;
}

const GROUP_ROW_DEFAULT_HEIGHT = 38;

function formatGroupNumber(val: number): string {
  if (Number.isInteger(val)) return val.toLocaleString();
  return Number(val.toFixed(2)).toLocaleString();
}

function computeAggregate<Row>(
  rows: readonly Row[],
  field: string,
  agg: GroupAggregator<Row>,
): string | number {
  if (isFunction(agg)) {
    return agg(rows, field);
  }
  if (agg === "count") {
    return rows.length;
  }

  let sum = 0;
  let numCount = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < rows.length; i++) {
    const raw = getValueByPath(rows[i]!, field);
    if (!isNumber(raw) || !Number.isFinite(raw)) continue;
    numCount++;
    sum += raw;
    if (raw < min) min = raw;
    if (raw > max) max = raw;
  }

  if (numCount === 0) return 0;
  if (agg === "sum") return formatGroupNumber(sum);
  if (agg === "avg") return formatGroupNumber(sum / numCount);
  if (agg === "min") return formatGroupNumber(min);
  return formatGroupNumber(max);
}

/**
 * 多级数据分组与聚合引擎（纯内存，支持 O(log G) 二分查询当前吸顶分组头）。
 */
export class GroupModel<Row = Record<string, unknown>> {
  private config: GroupConfig<Row> | null = null;
  private readonly expandedKeys = new Set<RowKey>();
  private initializedDefault = false;
  private allGroupKeys: RowKey[] = [];
  private flattenedItems: GroupFlattenedItem<Row>[] = [];
  private groupHeaderIndices: number[] = [];

  /** 当前是否启用了数据分组 */
  isActive(): boolean {
    return Boolean(this.config && this.config.fields.length > 0);
  }

  /** 是否开启分组头吸顶（默认 true） */
  isStickyHeaderEnabled(): boolean {
    return this.isActive() && this.config?.stickyGroupHeader !== false;
  }

  /** 获取分组头行高（默认 38px） */
  getGroupRowHeight(): number {
    return Math.max(24, this.config?.groupRowHeight ?? GROUP_ROW_DEFAULT_HEIGHT);
  }

  /**
   * 初始化或更新分组配置；当配置变更时自动重置默认展开集合。
   * @param config 分组配置（传 null 或 undefined 表示关闭分组）
   */
  init(config?: GroupConfig<Row> | null): void {
    const nextConfig = config && config.fields.length > 0 ? config : null;
    const prevFieldsKey = this.config?.fields.join("|") ?? "";
    const nextFieldsKey = nextConfig?.fields.join("|") ?? "";
    this.config = nextConfig;
    if (prevFieldsKey !== nextFieldsKey) {
      this.expandedKeys.clear();
      this.initializedDefault = false;
    }
    if (!nextConfig) {
      this.allGroupKeys = [];
      this.flattenedItems = [];
      this.groupHeaderIndices = [];
    }
  }

  /**
   * 根据当前业务行与列配置构建多级分组展平序列及各组聚合值。
   * @param rows 当前过滤/排序后的数据行列表
   * @param getRowKey 行主键提取函数
   * @param columns 当前展示列列表（用于按 colId 或 field 映射聚合标签）
   */
  rebuild(
    rows: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
    columns: readonly ResolvedColumn<Row>[],
  ): GroupFlattenedItem<Row>[] {
    this.allGroupKeys = [];
    this.flattenedItems = [];
    this.groupHeaderIndices = [];

    const cfg = this.config;
    if (!cfg || cfg.fields.length === 0) return [];

    const fields = cfg.fields;
    const defaultExpandAll = cfg.defaultExpandAll !== false;
    const aggEntries = cfg.aggregators ? Object.entries(cfg.aggregators) : [];

    // 预构建聚合字段与列定义查找表，避免每个分组循环查表
    const aggColFieldMap = new Map<string, string>();
    for (let c = 0; c < columns.length; c++) {
      const col = columns[c]!;
      if (col.def.field) {
        aggColFieldMap.set(col.colId, col.def.field);
      }
    }

    const rowIndexLookup = new Map<Row, number>();
    for (let i = 0; i < rows.length; i++) {
      rowIndexLookup.set(rows[i]!, i);
    }

    const buildGroupLevel = (
      bucketRows: Row[],
      level: number,
      parentPath: string,
      ancestorExpanded: boolean,
    ): void => {
      const field = fields[level]!;
      const buckets = new Map<string, { rawValue: unknown; rows: Row[] }>();

      for (let i = 0; i < bucketRows.length; i++) {
        const row = bucketRows[i]!;
        const val = getValueByPath(row, field);
        const bucketKey = val === null || val === undefined ? "__empty__" : String(val);
        let entry = buckets.get(bucketKey);
        if (!entry) {
          entry = { rawValue: val, rows: [] };
          buckets.set(bucketKey, entry);
        }
        entry.rows.push(row);
      }

      const hasDeeper = level + 1 < fields.length;

      for (const [bucketKey, bucket] of buckets) {
        const groupKey = `__ut_grp_${level}_${field}_${parentPath}${bucketKey}`;
        this.allGroupKeys.push(groupKey);
        if (!this.initializedDefault && defaultExpandAll) {
          this.expandedKeys.add(groupKey);
        }

        const isExpanded = this.expandedKeys.has(groupKey);
        const aggValues: Record<string, string | number> = {};
        for (let a = 0; a < aggEntries.length; a++) {
          const [aggKey, aggRule] = aggEntries[a]!;
          const targetField = aggColFieldMap.get(aggKey) ?? aggKey;
          aggValues[aggKey] = computeAggregate(bucket.rows, targetField, aggRule);
        }

        const valLabel =
          bucket.rawValue === null || bucket.rawValue === undefined || bucket.rawValue === ""
            ? "未填写"
            : String(bucket.rawValue);
        const label = cfg.labelFormatter
          ? cfg.labelFormatter({
              field,
              value: bucket.rawValue,
              count: bucket.rows.length,
              level,
              aggValues,
            })
          : `${valLabel} (${bucket.rows.length})`;

        const headerItem: GroupFlattenedHeader<Row> = {
          kind: "group",
          groupKey,
          field,
          value: bucket.rawValue,
          level,
          count: bucket.rows.length,
          isExpanded,
          label,
          aggValues,
          children: bucket.rows,
        };

        if (ancestorExpanded) {
          const headerIdx = this.flattenedItems.length;
          this.groupHeaderIndices.push(headerIdx);
          this.flattenedItems.push(headerItem);

          if (isExpanded) {
            if (hasDeeper) {
              buildGroupLevel(bucket.rows, level + 1, `${parentPath}${bucketKey}/`, true);
            } else {
              for (let r = 0; r < bucket.rows.length; r++) {
                const dataRow = bucket.rows[r]!;
                const dataIndex = rowIndexLookup.get(dataRow) ?? r;
                this.flattenedItems.push({
                  kind: "data",
                  row: dataRow,
                  rowKey: getRowKey(dataRow, dataIndex),
                  dataIndex,
                  parentGroupKey: groupKey,
                });
              }
            }
          }
        }
      }
    };

    buildGroupLevel([...rows], 0, "", true);
    this.initializedDefault = true;
    return this.flattenedItems;
  }

  /**
   * O(log G) 二分查找当前视口顶部行所属的活动吸顶分组头。
   * @param topRenderIndex 当前视口第一条可见渲染行下标
   */
  findActiveStickyGroup(topRenderIndex: number): StickyGroupInfo<Row> | null {
    const indices = this.groupHeaderIndices;
    if (indices.length === 0 || topRenderIndex < 0) return null;

    let low = 0;
    let high = indices.length - 1;
    let ans = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const idx = indices[mid]!;
      if (idx <= topRenderIndex) {
        ans = idx;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    if (ans < 0) return null;
    const item = this.flattenedItems[ans];
    if (!item || item.kind !== "group" || !item.isExpanded) return null;
    return { header: item, renderIndex: ans };
  }

  /**
   * 切换或显式设置某个分组的展开状态。
   * @param groupKey 分组唯一主键
   * @param expanded 可选目标展开态，不传则取反
   */
  toggle(groupKey: RowKey, expanded?: boolean): boolean {
    if (!this.isActive()) return false;
    const current = this.expandedKeys.has(groupKey);
    const next = expanded ?? !current;
    if (next === current) return false;
    if (next) {
      this.expandedKeys.add(groupKey);
    } else {
      this.expandedKeys.delete(groupKey);
    }
    return true;
  }

  /** 展开全部分组头，返回展开集是否发生变化 */
  expandAll(): boolean {
    if (!this.isActive() || this.allGroupKeys.length === 0) return false;
    const prev = this.expandedKeys.size;
    for (let i = 0; i < this.allGroupKeys.length; i++) {
      this.expandedKeys.add(this.allGroupKeys[i]!);
    }
    return this.expandedKeys.size !== prev;
  }

  /** 收起全部分组头，返回展开集是否发生变化 */
  collapseAll(): boolean {
    if (!this.isActive() || this.expandedKeys.size === 0) return false;
    this.expandedKeys.clear();
    return true;
  }

  /** 获取当前处于展开态的分组主键列表 */
  getExpandedKeys(): RowKey[] {
    return [...this.expandedKeys];
  }
}
