import type {
  ColumnModel,
  FullWidthRowConfig,
  GroupModel,
  RowHeightMode,
  RowKey,
  VirtualEngine,
} from "../core";
import { isFunction, isNumber, DEFAULT_ROW_HEIGHT } from "../core";
import type { PluginRuntime } from "./PluginRuntime";
import type { RenderEntry } from "./RowPool";
import { computeRowHeight } from "./gridHelpers";

/** 派生附属行渲染键前缀（前置附属行 / 展开详情行 / 后置附属行） */
const DERIVED_ROW_KEY_PREFIX = {
  before: "__ut_row_before_",
  expand: "__ut_row_expand_",
  after: "__ut_row_after_",
} as const;

type DerivedRowKind = keyof typeof DERIVED_ROW_KEY_PREFIX;

/**
 * 为展开行或前后附属行生成唯一渲染键（附带类型标签，避免数字主键与同值字符串主键冲突）。
 * @param kind 派生行类型
 * @param rowKey 宿主数据行主键
 */
function buildDerivedRowRenderKey(kind: DerivedRowKind, rowKey: RowKey): string {
  const tag = isNumber(rowKey) ? "n:" : "s:";
  return `${DERIVED_ROW_KEY_PREFIX[kind]}${tag}${String(rowKey)}`;
}

/**
 * 清理指定数据行及其关联展开行/前后附属行的实测行高缓存。
 * @param measuredHeightByKey 实测行高缓存表
 * @param rowKey 待清理的宿主数据行主键
 */
export function deleteRowMeasuredHeights(
  measuredHeightByKey: Map<RowKey, number>,
  rowKey: RowKey,
): void {
  if (measuredHeightByKey.size === 0) return;
  measuredHeightByKey.delete(rowKey);
  measuredHeightByKey.delete(buildDerivedRowRenderKey("before", rowKey));
  measuredHeightByKey.delete(buildDerivedRowRenderKey("expand", rowKey));
  measuredHeightByKey.delete(buildDerivedRowRenderKey("after", rowKey));
}

export interface BodyPipelineInput<Row> {
  displayRows: Row[];
  preserveDefaultHeight: boolean;
  rowHeightMode: RowHeightMode<Row> | undefined;
  rowGap: number;
  getRowKey: (row: Row, index: number) => RowKey;
  columnModel: ColumnModel<Row>;
  groupModel: GroupModel<Row>;
  virtualEngine: VirtualEngine<Row>;
  pluginRuntime: PluginRuntime<Row>;
  expandedRowKeys: Set<RowKey>;
  isRowExpandable: (row: Row, dataIndex: number) => boolean;
  expandableConfig: {
    height?: RowHeightMode<Row>;
    className?: string;
    renderer: FullWidthRowConfig<Row>["renderer"];
  } | undefined;
  getRowBefore?: (row: Row, index: number) => FullWidthRowConfig<Row> | null;
  getRowAfter?: (row: Row, index: number) => FullWidthRowConfig<Row> | null;
  measuredHeightByKey: Map<RowKey, number>;
  manualRowHeightKeys: Set<RowKey>;
  rowIndexMap: Map<RowKey, number>;
}

/**
 * 构建表体渲染队列、同步插件 flatten 变换并重置 FenwickTree 虚拟高度索引。
 * @returns 若使用分组/展开/附属/flatten 插件则返回 RenderEntry[]，纯平铺高速路径返回 null
 */
export function buildGridBodyPipeline<Row>(input: BodyPipelineInput<Row>): RenderEntry<Row>[] | null {
  const {
    displayRows,
    preserveDefaultHeight,
    rowHeightMode,
    rowGap,
    getRowKey,
    columnModel,
    groupModel,
    virtualEngine,
    pluginRuntime,
    expandedRowKeys,
    isRowExpandable,
    expandableConfig,
    getRowBefore,
    getRowAfter,
    measuredHeightByKey,
    manualRowHeightKeys,
    rowIndexMap,
  } = input;

  const fallbackDataHeight = isNumber(rowHeightMode)
    ? rowHeightMode
    : preserveDefaultHeight
      ? virtualEngine.getDefaultRowHeight()
      : DEFAULT_ROW_HEIGHT;
  const isFixedRowMode = isNumber(rowHeightMode) || isFunction(rowHeightMode);
  const hasFlattenPlugins = pluginRuntime.hasStageTransforms("flatten");

  // 1. 分组模式管线（无 flatten 插件时直出定长 Float64Array）
  if (groupModel.isActive()) {
    const grouped = groupModel.rebuild(displayRows, getRowKey, columnModel.getDisplayColumns());
    let entries: RenderEntry<Row>[] = [];
    for (let i = 0; i < grouped.length; i++) {
      const gItem = grouped[i]!;
      if (gItem.kind === "group") {
        entries.push({ kind: "group", item: gItem });
      } else {
        entries.push({
          kind: "data",
          row: gItem.row,
          rowKey: gItem.rowKey,
          dataIndex: gItem.dataIndex,
        });
      }
    }
    if (hasFlattenPlugins) {
      entries = pluginRuntime.applyFlattenStage(entries, getRowKey);
    }

    const heights = new Float64Array(entries.length);
    const measuredFlags = new Uint8Array(entries.length);
    const groupH = groupModel.getGroupRowHeight();
    let hasDynamicAuto = rowHeightMode === "auto" || rowHeightMode === undefined;
    rowIndexMap.clear();

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (entry.kind === "group") {
        heights[i] = groupH;
        measuredFlags[i] = 1;
      } else if (entry.kind === "data") {
        rowIndexMap.set(entry.rowKey, i);
        const cached = preserveDefaultHeight ? measuredHeightByKey.get(entry.rowKey) : undefined;
        if (cached !== undefined) {
          heights[i] = cached;
          measuredFlags[i] = 1;
        } else {
          heights[i] = computeRowHeight(
            rowHeightMode,
            entry.row,
            entry.dataIndex,
            fallbackDataHeight,
          );
          measuredFlags[i] = isFixedRowMode ? 1 : 0;
        }
      } else {
        const fwMode = entry.config.height;
        if (fwMode === "auto") hasDynamicAuto = true;
        const cached = preserveDefaultHeight ? measuredHeightByKey.get(entry.renderKey) : undefined;
        if (cached !== undefined) {
          heights[i] = cached;
          measuredFlags[i] = 1;
        } else {
          heights[i] = computeRowHeight(fwMode, entry.row, entry.dataIndex, 36);
          measuredFlags[i] = fwMode === "auto" ? 0 : 1;
        }
      }
    }

    virtualEngine.resetWithEntryHeights(
      heights,
      hasDynamicAuto,
      rowGap,
      preserveDefaultHeight,
      measuredFlags,
    );
    return entries;
  }

  // 2. 纯平铺高速路径（无展开行、无前后附属行且无 flatten 插件）
  const hasSpecialRows =
    expandedRowKeys.size > 0 || Boolean(getRowBefore) || Boolean(getRowAfter) || hasFlattenPlugins;

  if (!hasSpecialRows) {
    rowIndexMap.clear();
    const hasDynamicAuto = rowHeightMode === "auto" || rowHeightMode === undefined;
    const canReuseMeasured =
      (preserveDefaultHeight && hasDynamicAuto && measuredHeightByKey.size > 0) ||
      manualRowHeightKeys.size > 0;
    const heights = canReuseMeasured ? new Float64Array(displayRows.length) : null;
    const measuredFlags = canReuseMeasured ? new Uint8Array(displayRows.length) : null;

    for (let i = 0; i < displayRows.length; i++) {
      const key = getRowKey(displayRows[i]!, i);
      rowIndexMap.set(key, i);
      if (heights && measuredFlags) {
        const cached =
          manualRowHeightKeys.has(key) || (preserveDefaultHeight && hasDynamicAuto)
            ? measuredHeightByKey.get(key)
            : undefined;
        if (cached !== undefined) {
          heights[i] = cached;
          measuredFlags[i] = 1;
        } else {
          heights[i] = computeRowHeight(
            rowHeightMode,
            displayRows[i]!,
            i,
            fallbackDataHeight,
          );
          measuredFlags[i] = isFixedRowMode ? 1 : 0;
        }
      }
    }

    if (heights && measuredFlags) {
      virtualEngine.resetWithEntryHeights(
        heights,
        hasDynamicAuto,
        rowGap,
        preserveDefaultHeight && hasDynamicAuto,
        measuredFlags,
      );
    } else {
      virtualEngine.reset(displayRows, rowHeightMode, rowGap, preserveDefaultHeight);
    }
    return null;
  }

  // 3. 含展开行 / 前后附属行 / flatten 插件管线
  let entries: RenderEntry<Row>[] = [];
  let hasDynamicAuto = rowHeightMode === "auto" || rowHeightMode === undefined;

  for (let i = 0; i < displayRows.length; i++) {
    const row = displayRows[i]!;
    const rowKey = getRowKey(row, i);

    const beforeCfg = getRowBefore?.(row, i);
    if (beforeCfg) {
      if (beforeCfg.height === "auto") hasDynamicAuto = true;
      entries.push({
        kind: "full-width",
        row,
        rowKey,
        renderKey: buildDerivedRowRenderKey("before", rowKey),
        dataIndex: i,
        config: beforeCfg,
      });
    }

    entries.push({ kind: "data", row, rowKey, dataIndex: i });

    if (expandableConfig && expandedRowKeys.has(rowKey) && isRowExpandable(row, i)) {
      const expHeightMode = expandableConfig.height ?? "auto";
      if (expHeightMode === "auto") hasDynamicAuto = true;
      entries.push({
        kind: "expand",
        row,
        rowKey,
        renderKey: buildDerivedRowRenderKey("expand", rowKey),
        dataIndex: i,
        config: {
          height: expHeightMode,
          className: expandableConfig.className,
          renderer: expandableConfig.renderer,
        },
      });
    }

    const afterCfg = getRowAfter?.(row, i);
    if (afterCfg) {
      if (afterCfg.height === "auto") hasDynamicAuto = true;
      entries.push({
        kind: "full-width",
        row,
        rowKey,
        renderKey: buildDerivedRowRenderKey("after", rowKey),
        dataIndex: i,
        config: afterCfg,
      });
    }
  }

  if (hasFlattenPlugins) {
    entries = pluginRuntime.applyFlattenStage(entries, getRowKey);
  }

  const heights = new Float64Array(entries.length);
  const measuredFlags = new Uint8Array(entries.length);
  const groupH = groupModel.getGroupRowHeight();
  rowIndexMap.clear();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.kind === "data") {
      rowIndexMap.set(entry.rowKey, i);
      const cached =
        manualRowHeightKeys.has(entry.rowKey) || (preserveDefaultHeight && !isFixedRowMode)
          ? measuredHeightByKey.get(entry.rowKey)
          : undefined;
      if (cached !== undefined) {
        heights[i] = cached;
        measuredFlags[i] = 1;
      } else {
        heights[i] = computeRowHeight(
          rowHeightMode,
          entry.row,
          entry.dataIndex,
          fallbackDataHeight,
        );
        measuredFlags[i] = isFixedRowMode ? 1 : 0;
      }
    } else if (entry.kind === "group") {
      heights[i] = groupH;
      measuredFlags[i] = 1;
    } else {
      const cfgMode = entry.config.height;
      if (cfgMode === "auto") hasDynamicAuto = true;
      const fallbackFw = entry.kind === "expand" ? 120 : 36;
      const cached = preserveDefaultHeight ? measuredHeightByKey.get(entry.renderKey) : undefined;
      if (cached !== undefined) {
        heights[i] = cached;
        measuredFlags[i] = 1;
      } else {
        heights[i] = computeRowHeight(cfgMode, entry.row, entry.dataIndex, fallbackFw);
        measuredFlags[i] = cfgMode === "auto" ? 0 : 1;
      }
    }
  }

  virtualEngine.resetWithEntryHeights(
    heights,
    hasDynamicAuto,
    rowGap,
    preserveDefaultHeight,
    measuredFlags,
  );
  return entries;
}
