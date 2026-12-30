import {
  getValueByPath,
  inheritAutoRowKey,
  isNumber,
  isObject,
  SearchModel,
  setValueByPathImmutable,
  type FieldChange,
  type GridLocale,
  type HistoryFieldChange,
  type HistoryPathAnchor,
  type LayoutColumn,
  type RowKey,
  type SearchConfig,
  type SearchHighlightMode,
  type SearchMatch,
  type SearchResult,
} from "../core";
import {
  extractTreePathAnchors,
  mapDisplayPathToSourcePath,
  type GridDataRenderItem,
  type GridRowPatchResult,
  type GridRowRekeyBatchEntry,
  type GridRowRekeyEntry,
  type GridTreeStructureBatchResult,
  type GridTreeStructurePatch,
  type SourceArrayKeyIndexCache,
} from "./GridDataStore";
import { SearchBarController } from "./SearchBarController";
import { SearchTextHighlighter } from "./SearchTextHighlighter";

/** 单行批量替换聚合桶 */
export interface SearchReplacementRowBucket<Row> {
  row: Row;
  dataIndex: number;
  changes: FieldChange[];
}

/** GridSearchController 初始化参数 */
export interface GridSearchControllerOptions<Row> {
  rootEl: HTMLDivElement;
  searchConfig: boolean | SearchConfig | undefined;
  getLocale: () => GridLocale;
  isDestroyed: () => boolean;
  getRowKey: (row: Row, index: number) => RowKey;
  getSourceIndex: (rowKey: RowKey) => number | undefined;
  getRenderCount: () => number;
  getItemAtRenderIndex: (renderIndex: number) => {
    row: Row;
    rowKey: RowKey;
    dataIndex: number;
  } | null;
  getRowByKey: (rowKey: RowKey) => GridDataRenderItem<Row> | null;
  getDisplayColumns: () => readonly LayoutColumn<Row>[];
  scrollToCell: (rowKey: RowKey, colId: string) => void;
  syncAllVisualHighlights: () => void;
  emitSearchChange: (res: SearchResult) => void;
  recordOriginalField: (
    rowKey: RowKey,
    field: string,
    oldValue: unknown,
    baseRow?: Row,
    afterRow?: Row,
    precomputedAnchors?: ReadonlyArray<HistoryPathAnchor>,
  ) => void;
  applyCellPatch: (
    rowKey: RowKey,
    row: Row,
    field: string,
    oldValue: unknown,
    newValue: unknown,
  ) => GridRowPatchResult<Row>;
  applyRowPatch: (
    rowKey: RowKey,
    row: Row,
    entries: ReadonlyArray<readonly [string, unknown]>,
    deferRekey?: boolean,
  ) => GridRowPatchResult<Row>;
  markRowUpdated: (rowKey: RowKey, row: Row) => void;
  hasKeyCollision: (plannedRekeys: ReadonlyArray<GridRowRekeyEntry>) => boolean;
  validateBatchRowPatches?: (
    patches: ReadonlyArray<{
      prevKey: RowKey;
      nextKey: RowKey;
      baseRow: Row;
      nextRow: Row;
    }>,
  ) => boolean;
  isTreeActive?: () => boolean;
  getTreeChildrenField?: () => string;
  applyTreeStructureBatch?: (
    patches: ReadonlyArray<GridTreeStructurePatch>,
    options?: { skipMissingOnAncestorReplace?: boolean; isHistoryReplay?: boolean },
  ) => GridTreeStructureBatchResult<Row> | null;
  commitRekeyBatch: (pairs: ReadonlyArray<GridRowRekeyBatchEntry<Row>>) => void;
  recordHistory: (histBatch: HistoryFieldChange[]) => void;
  markRowChanged: (rowKey: RowKey, singleRenderIndex?: number) => void;
  emitRowChange: (payload: {
    row: Row;
    rowKey: RowKey;
    rowIndex: number;
    changes: FieldChange[];
    source: "api";
  }) => void;
  revalidateRowIfNeeded: (row: Row, dataIndex: number, rowKey: RowKey) => void;
  afterReplaceRender: (flashTargets: ReadonlyArray<{ rowKey: RowKey; colId: string }>) => void;
}

/**
 * 在不丢失数值类型的前提下执行关键词文本替换
 * @param oldValue 原单元格值
 * @param query 查找关键词
 * @param replacement 替换文本
 * @param caseSensitive 是否区分大小写
 * @returns 替换后的值（原值为数字且替换结果仍为合法有限数字时保留 number 类型）
 */
function replaceCellQueryValue(
  oldValue: unknown,
  query: string,
  replacement: string,
  caseSensitive: boolean,
): unknown {
  const baseText = oldValue !== null && oldValue !== undefined ? String(oldValue) : "";
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(escaped, caseSensitive ? "g" : "gi");
  const nextStr = baseText.replace(regex, replacement);
  if (nextStr === baseText) return oldValue;
  if (isNumber(oldValue)) {
    const trimmed = nextStr.trim();
    const num = Number(trimmed);
    if (trimmed !== "" && !Number.isNaN(num) && Number.isFinite(num)) {
      return num;
    }
  }
  return nextStr;
}

/**
 * 表格内查找与批量替换协调器
 * 封装 SearchModel、SearchBarController、异步分片搜索取消句柄及替换写回流程
 */
export class GridSearchController<Row> {
  readonly enabled: boolean;
  private readonly maxMatches: number;
  private readonly model = new SearchModel<Row>();
  private readonly bar: SearchBarController;
  private readonly textHighlighter: SearchTextHighlighter | null;
  private readonly opts: GridSearchControllerOptions<Row>;
  private cancelActiveAsync: (() => void) | null = null;
  private readonly activeReplaceFrames: Array<{
    targets: Array<{ rowKey: RowKey; removed: boolean }>;
    startIndex: number;
    aborted: boolean;
  }> = [];

  constructor(opts: GridSearchControllerOptions<Row>) {
    this.opts = opts;
    const searchObj = isObject(opts.searchConfig) ? opts.searchConfig : undefined;
    this.enabled = Boolean(
      opts.searchConfig && (opts.searchConfig === true || opts.searchConfig.enabled !== false),
    );
    this.maxMatches = Math.max(100, searchObj?.maxMatches ?? 20_000);
    const highlightMode: SearchHighlightMode = searchObj?.highlightMode ?? "both";
    this.textHighlighter = this.enabled
      ? new SearchTextHighlighter(opts.rootEl, highlightMode)
      : null;

    this.bar = new SearchBarController({
      rootEl: opts.rootEl,
      getConfig: () => opts.searchConfig,
      getLocale: opts.getLocale,
      getRowCount: opts.getRenderCount,
      onSearch: (query, caseSensitive) => this.runSearch(query, caseSensitive, true),
      onNext: () => this.findNext(),
      onPrev: () => this.findPrev(),
      onReplaceActive: (replacement) => {
        this.replaceActive(replacement);
      },
      onReplaceAll: (replacement) => {
        this.replaceAll(replacement);
      },
      onClose: () => {
        this.close();
      },
    });
  }

  /** 将当前搜索命中格滚动定位入视口 */
  private scrollToMatch(match: SearchMatch | null): void {
    if (!match) return;
    this.opts.scrollToCell(match.rowKey, match.colId);
  }

  /** 中止进行中的大表异步分片搜索 */
  cancelAsync(): void {
    if (this.cancelActiveAsync) {
      this.cancelActiveAsync();
      this.cancelActiveAsync = null;
    }
  }

  /**
   * 替换事件派发期间标记被外部回调删除的目标行，防止向复用主键的新增替代行派发旧变更事件
   * @param keys 本次被移除的行主键列表
   */
  notifyRowsRemoved(keys: readonly RowKey[]): void {
    if (this.activeReplaceFrames.length === 0 || keys.length === 0) return;
    const removedSet = keys.length === 1 ? null : new Set<RowKey>(keys);
    const singleKey = keys.length === 1 ? keys[0]! : undefined;
    for (let f = 0; f < this.activeReplaceFrames.length; f++) {
      const frame = this.activeReplaceFrames[f]!;
      for (let i = frame.startIndex; i < frame.targets.length; i++) {
        const target = frame.targets[i]!;
        if (target.removed) continue;
        if (removedSet ? removedSet.has(target.rowKey) : target.rowKey === singleKey) {
          target.removed = true;
        }
      }
    }
  }

  /**
   * 替换事件派发期间同步迁移尚未派发目标行的主键，防止跳过或误命中复用旧键的新行
   * @param prevKey 变更前的行主键
   * @param nextKey 变更后的行主键
   */
  notifyRowKeyChanged(prevKey: RowKey, nextKey: RowKey): void {
    if (this.activeReplaceFrames.length === 0 || prevKey === nextKey) return;
    for (let f = 0; f < this.activeReplaceFrames.length; f++) {
      const frame = this.activeReplaceFrames[f]!;
      for (let i = frame.startIndex; i < frame.targets.length; i++) {
        const target = frame.targets[i]!;
        if (!target.removed && target.rowKey === prevKey) {
          target.rowKey = nextKey;
        }
      }
    }
  }

  /**
   * 替换事件派发期间按单次原子映射批量迁移尚未派发目标行的主键，避免互换或链式改键冲突
   * @param pairs 主键变更映射列表
   */
  notifyBatchRowKeysChanged(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): void {
    if (this.activeReplaceFrames.length === 0 || pairs.length === 0) return;
    const keyMap = new Map<RowKey, RowKey>();
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey) {
        keyMap.set(prevKey, nextKey);
      }
    }
    if (keyMap.size === 0) return;
    for (let f = 0; f < this.activeReplaceFrames.length; f++) {
      const frame = this.activeReplaceFrames[f]!;
      for (let i = frame.startIndex; i < frame.targets.length; i++) {
        const target = frame.targets[i]!;
        if (target.removed) continue;
        const nextKey = keyMap.get(target.rowKey);
        if (nextKey !== undefined) {
          target.rowKey = nextKey;
        }
      }
    }
  }

  /**
   * 数据源整体替换时立即中止进行中的替换事件派发与收尾动作，防止旧事件落到新数据集
   */
  notifyDataReplaced(): void {
    for (let f = 0; f < this.activeReplaceFrames.length; f++) {
      this.activeReplaceFrames[f]!.aborted = true;
    }
  }

  /**
   * 统一记录替换历史并在目标栈保护下逐行派发 row-change 与复检
   * @param histBatch 本次替换的历史变更批次
   * @param targets 待派发事件的目标行列表
   * @param singleRenderIndex 单行替换时的已知渲染下标
   * @returns 派发期间是否因外部换源而中止
   */
  private commitAndEmitReplacements(
    histBatch: HistoryFieldChange[],
    targets: Array<{
      rowKey: RowKey;
      removed: boolean;
      changes: FieldChange[];
    }>,
    singleRenderIndex?: number,
  ): boolean {
    for (let i = 0; i < targets.length; i++) {
      this.opts.markRowChanged(targets[i]!.rowKey, singleRenderIndex);
    }
    const replaceFrame = {
      targets,
      startIndex: 0,
      aborted: false,
    };
    this.activeReplaceFrames.push(replaceFrame);
    try {
      this.opts.recordHistory(histBatch);
      if (replaceFrame.aborted) return true;
      for (let i = 0; i < targets.length; i++) {
        if (replaceFrame.aborted) break;
        replaceFrame.startIndex = i;
        const target = targets[i]!;
        if (target.removed) continue;
        const latestBeforeEmit = this.opts.getRowByKey(target.rowKey);
        if (!latestBeforeEmit) continue;
        this.opts.emitRowChange({
          row: latestBeforeEmit.row,
          rowKey: target.rowKey,
          rowIndex: latestBeforeEmit.dataIndex,
          changes: target.changes,
          source: "api",
        });
        if (replaceFrame.aborted) break;
        if (!target.removed) {
          const latestAfterEmit = this.opts.getRowByKey(target.rowKey);
          if (latestAfterEmit) {
            this.opts.revalidateRowIfNeeded(
              latestAfterEmit.row,
              latestAfterEmit.dataIndex,
              target.rowKey,
            );
          }
        }
      }
      return replaceFrame.aborted;
    } finally {
      const frameIdx = this.activeReplaceFrames.lastIndexOf(replaceFrame);
      if (frameIdx >= 0) {
        this.activeReplaceFrames.splice(frameIdx, 1);
      }
    }
  }

  /** 当前是否存在搜索命中项 */
  hasMatches(): boolean {
    return this.model.hasMatches();
  }

  /**
   * 获取指定单元格的搜索命中高亮状态
   * @param rowKey 行主键
   * @param colId 列 ID
   * @returns 0 无命中 / 1 普通命中 / 2 当前激活命中
   */
  getMatchState(rowKey: RowKey, colId: string): 0 | 1 | 2 {
    return this.model.getMatchState(rowKey, colId);
  }

  /** 查找浮层当前是否处于打开状态 */
  isOpen(): boolean {
    return this.bar.isOpen();
  }

  /**
   * 打开表内查找浮层
   * @param initialQuery 可选初始搜索关键词
   */
  open(initialQuery?: string): void {
    if (!this.enabled) return;
    this.bar.open(initialQuery);
  }

  /** 同步当前视口内命中格的关键词文本高亮（并预约下一帧补齐 Vue Teleport 异步插槽） */
  private syncTextHighlights(res: SearchResult = this.model.getResult()): void {
    if (!this.textHighlighter) return;
    if (res.total === 0) {
      this.textHighlighter.clear();
      return;
    }
    this.textHighlighter.sync(res.query, res.caseSensitive);
    this.scheduleTextHighlightSync();
  }

  /** 在虚拟滚动重绘或插槽异步挂载后，合帧刷新当前视口的关键词文本高亮 */
  scheduleTextHighlightSync(): void {
    if (!this.textHighlighter || !this.model.hasMatches()) return;
    this.textHighlighter.scheduleSync(() => {
      const res = this.model.getResult();
      return { query: res.query, caseSensitive: res.caseSensitive };
    });
  }

  /** 关闭查找浮层并清空高亮与命中状态 */
  close(): void {
    this.cancelAsync();
    if (this.bar.isOpen()) {
      this.bar.close();
    }
    const res = this.model.clear();
    this.textHighlighter?.clear();
    this.opts.syncAllVisualHighlights();
    this.opts.emitSearchChange(res);
  }

  /** 按数据规模自动选择同步或时间片异步搜索 */
  private runSearch(
    query: string,
    caseSensitive: boolean,
    jumpToFirst: boolean,
  ): SearchResult | void {
    const { opts } = this;
    if (opts.getRenderCount() <= 5000) {
      return this.find(query, { caseSensitive, jumpToFirst });
    }
    this.cancelAsync();
    let jumpedFirst = !jumpToFirst;
    this.cancelActiveAsync = this.model.searchAsync(
      {
        query,
        caseSensitive,
        maxMatches: this.maxMatches,
        getRowCount: opts.getRenderCount,
        getItemAtRenderIndex: opts.getItemAtRenderIndex,
        columns: opts.getDisplayColumns(),
      },
      {
        onProgress: (res) => {
          if (opts.isDestroyed()) return;
          this.bar.syncResult(res);
          if (!jumpedFirst && res.activeMatch) {
            jumpedFirst = true;
            opts.syncAllVisualHighlights();
            this.scrollToMatch(res.activeMatch);
            this.syncTextHighlights(res);
          }
        },
        onComplete: (res) => {
          this.cancelActiveAsync = null;
          if (opts.isDestroyed()) return;
          this.bar.syncResult(res);
          opts.syncAllVisualHighlights();
          if (!jumpedFirst && res.activeMatch) {
            this.scrollToMatch(res.activeMatch);
          }
          this.syncTextHighlights(res);
          opts.emitSearchChange(res);
        },
      },
    );
  }

  /** 数据重置时清空旧命中状态；若查找面板处于打开态则保留用户输入关键词 */
  clearOnDataReset(): void {
    if (!this.enabled) return;
    this.cancelAsync();
    const isOpen = this.bar.isOpen();
    const willRerun = isOpen && Boolean(this.bar.getQuery().trim());
    const res = this.model.clear();
    this.textHighlighter?.clear();
    this.bar.syncResult(res, { preserveInput: isOpen });
    if (!willRerun) {
      this.opts.emitSearchChange(res);
    }
  }

  /** 数据重置渲染完成后，若查找面板仍打开且存在关键词则基于新数据静默重搜（不抢焦点、不跳滚） */
  rerunIfOpen(): void {
    if (!this.enabled || !this.bar.isOpen()) return;
    const query = this.bar.getQuery();
    if (!query.trim()) return;
    this.runSearch(query, this.bar.isCaseSensitive(), false);
  }

  /**
   * 同步执行全表关键词查找
   * @param query 搜索关键词
   * @param opts 大小写与自动跳首项配置
   * @returns 搜索结果快照
   */
  find(
    query: string,
    opts?: { caseSensitive?: boolean; jumpToFirst?: boolean },
  ): SearchResult {
    this.cancelAsync();
    const res = this.model.search({
      query,
      caseSensitive: opts?.caseSensitive,
      maxMatches: this.maxMatches,
      getRowCount: this.opts.getRenderCount,
      getItemAtRenderIndex: this.opts.getItemAtRenderIndex,
      columns: this.opts.getDisplayColumns(),
    });
    this.bar.syncResult(res);
    this.opts.syncAllVisualHighlights();
    if (opts?.jumpToFirst !== false && res.activeMatch) {
      this.scrollToMatch(res.activeMatch);
    }
    this.syncTextHighlights(res);
    this.opts.emitSearchChange(res);
    return res;
  }

  /** 跳转到下一条匹配项 */
  findNext(): SearchResult {
    const res = this.model.next();
    this.bar.syncResult(res);
    this.opts.syncAllVisualHighlights();
    this.scrollToMatch(res.activeMatch);
    this.syncTextHighlights(res);
    this.opts.emitSearchChange(res);
    return res;
  }

  /** 跳转到上一条匹配项 */
  findPrev(): SearchResult {
    const res = this.model.prev();
    this.bar.syncResult(res);
    this.opts.syncAllVisualHighlights();
    this.scrollToMatch(res.activeMatch);
    this.syncTextHighlights(res);
    this.opts.emitSearchChange(res);
    return res;
  }

  /**
   * 替换当前激活命中单元格中的匹配文本
   * @param replacement 目标替换文本
   * @returns 是否成功执行了替换
   */
  replaceActive(replacement: string): boolean {
    const snapshot = this.model.getResult();
    const match = snapshot.activeMatch;
    if (!match || !match.field) return false;
    const displayCols = this.opts.getDisplayColumns();
    for (let i = 0; i < displayCols.length; i++) {
      const col = displayCols[i]!;
      if (col.colId === match.colId) {
        if (col.def.searchValue) return false;
        break;
      }
    }
    const item = this.opts.getItemAtRenderIndex(match.renderIndex);
    if (!item) return false;
    const sourceItem = this.opts.getRowByKey(item.rowKey);
    if (!sourceItem) return false;
    const sourceField = mapDisplayPathToSourcePath(
      item.row,
      sourceItem.row,
      match.field,
      this.opts.getRowKey,
    );
    if (sourceField === null) return false;
    const oldValue = getValueByPath(sourceItem.row, sourceField);
    const newValue = replaceCellQueryValue(
      oldValue,
      snapshot.query,
      replacement,
      snapshot.caseSensitive,
    );
    if (Object.is(oldValue, newValue)) return false;

    const replaceFrame = {
      targets: [] as Array<{ rowKey: RowKey; removed: boolean }>,
      startIndex: 0,
      aborted: false,
    };
    this.activeReplaceFrames.push(replaceFrame);
    let effectiveRowKey: RowKey;
    try {
      const patched = this.opts.applyCellPatch(
        item.rowKey,
        sourceItem.row,
        sourceField,
        oldValue,
        newValue,
      );
      if (replaceFrame.aborted || patched.aborted) return true;
      if (patched.rejected) return false;
      effectiveRowKey = patched.rowKey;
      const isTree = this.opts.isTreeActive?.() ?? false;
      const childrenField = isTree ? (this.opts.getTreeChildrenField?.() ?? "children") : "";
      const pathAnchors = isTree
        ? extractTreePathAnchors(
            sourceItem.row,
            patched.row,
            sourceField,
            childrenField,
            this.opts.getRowKey,
          )
        : undefined;
      const aborted = this.commitAndEmitReplacements(
        [
          {
            rowKey: effectiveRowKey,
            colId: match.colId,
            field: sourceField,
            oldValue,
            newValue,
            pathAnchors,
          },
        ],
        [
          {
            rowKey: effectiveRowKey,
            removed: false,
            changes: [{ field: sourceField, oldValue, newValue, colId: match.colId }],
          },
        ],
        effectiveRowKey === item.rowKey ? match.renderIndex : undefined,
      );
      if (aborted || replaceFrame.aborted) return true;
    } finally {
      const frameIdx = this.activeReplaceFrames.lastIndexOf(replaceFrame);
      if (frameIdx >= 0) {
        this.activeReplaceFrames.splice(frameIdx, 1);
      }
    }

    const nextRes = this.model.search({
      query: snapshot.query,
      caseSensitive: snapshot.caseSensitive,
      maxMatches: this.maxMatches,
      getRowCount: this.opts.getRenderCount,
      getItemAtRenderIndex: this.opts.getItemAtRenderIndex,
      columns: this.opts.getDisplayColumns(),
    });
    this.bar.syncResult(nextRes);
    this.opts.afterReplaceRender([{ rowKey: effectiveRowKey, colId: match.colId }]);
    this.syncTextHighlights(nextRes);
    this.opts.emitSearchChange(nextRes);
    return true;
  }

  /**
   * 批量替换当前全部命中单元格中的匹配文本
   * @param replacement 目标替换文本
   * @returns 实际替换的单元格数量
   */
  replaceAll(replacement: string): number {
    const snapshot = this.model.getResult();
    const allMatches = this.model.getMatches();
    if (!snapshot.query.trim() || allMatches.length === 0) return 0;

    const seenRowField = new Map<RowKey, Set<string>>();
    const searchValueColIds = new Set<string>();
    const displayCols = this.opts.getDisplayColumns();
    for (let c = 0; c < displayCols.length; c++) {
      const col = displayCols[c]!;
      if (col.def.searchValue) {
        searchValueColIds.add(col.colId);
      }
    }

    // 按原始行主键预归组所有待替换单元格，每行内按映射后的源字段路径去重，保留原始主键类型并隔离含冒号键值
    const pathLookupCache: SourceArrayKeyIndexCache = new WeakMap();
    const isTree = this.opts.isTreeActive?.() ?? false;
    const childrenField = isTree ? (this.opts.getTreeChildrenField?.() ?? "children") : "";
    let hasChildrenChange = false;
    const matchesByRowKey = new Map<RowKey, Array<{ field: string; colId: string }>>();
    for (let i = 0; i < allMatches.length; i++) {
      const match = allMatches[i]!;
      if (!match.field || searchValueColIds.has(match.colId)) continue;
      const origKey = match.rowKey;
      const sourceItem = this.opts.getRowByKey(origKey);
      if (!sourceItem) continue;
      const viewItem = this.opts.getItemAtRenderIndex(match.renderIndex);
      const sourceField = viewItem
        ? mapDisplayPathToSourcePath(
            viewItem.row,
            sourceItem.row,
            match.field,
            this.opts.getRowKey,
            pathLookupCache,
          )
        : match.field;
      if (sourceField === null) continue;
      let seenFields = seenRowField.get(origKey);
      if (!seenFields) {
        seenFields = new Set<string>();
        seenRowField.set(origKey, seenFields);
      }
      if (seenFields.has(sourceField)) continue;
      seenFields.add(sourceField);
      let list = matchesByRowKey.get(origKey);
      if (!list) {
        list = [];
        matchesByRowKey.set(origKey, list);
      }
      list.push({ field: sourceField, colId: match.colId });
    }

    const plannedRows: Array<{
      origKey: RowKey;
      item: GridDataRenderItem<Row>;
      fieldUpdates: Array<[string, unknown]>;
      changes: FieldChange[];
      previewRow: Row;
      plannedNextKey: RowKey;
    }> = [];
    const plannedRekeys: GridRowRekeyEntry[] = [];

    for (const [origKey, cellList] of matchesByRowKey) {
      const item = this.opts.getRowByKey(origKey);
      if (!item) continue;
      const fieldUpdates: Array<[string, unknown]> = [];
      const changes: FieldChange[] = [];
      let previewRow = item.row;

      for (let i = 0; i < cellList.length; i++) {
        const { field, colId } = cellList[i]!;
        const oldValue = getValueByPath(item.row, field);
        const newValue = replaceCellQueryValue(
          oldValue,
          snapshot.query,
          replacement,
          snapshot.caseSensitive,
        );
        if (Object.is(oldValue, newValue)) continue;
        fieldUpdates.push([field, newValue]);
        changes.push({ field, oldValue, newValue, colId });
        previewRow = setValueByPathImmutable(previewRow, field, newValue);
      }

      if (changes.length === 0) continue;
      if (
        isTree &&
        (item.row as Record<string, unknown>)[childrenField] !==
          (previewRow as Record<string, unknown>)[childrenField]
      ) {
        hasChildrenChange = true;
      }
      inheritAutoRowKey(item.row, previewRow);
      const sourceIdx = this.opts.getSourceIndex(origKey) ?? -1;
      const plannedNextKey = this.opts.getRowKey(previewRow, sourceIdx);
      if (plannedNextKey !== origKey) {
        plannedRekeys.push({ prevKey: origKey, nextKey: plannedNextKey });
      }
      plannedRows.push({
        origKey,
        item,
        fieldUpdates,
        changes,
        previewRow,
        plannedNextKey,
      });
    }

    if (plannedRows.length === 0) return 0;

    const useTreeStructureBatch = hasChildrenChange && Boolean(this.opts.applyTreeStructureBatch);
    if (!useTreeStructureBatch) {
      if (this.opts.validateBatchRowPatches) {
        if (
          !this.opts.validateBatchRowPatches(
            plannedRows.map((p) => ({
              prevKey: p.origKey,
              nextKey: p.plannedNextKey,
              baseRow: p.item.row,
              nextRow: p.previewRow,
            })),
          )
        ) {
          return 0;
        }
      } else if (plannedRekeys.length > 0 && this.opts.hasKeyCollision(plannedRekeys)) {
        return 0;
      }
    }

    const deferRekey = plannedRekeys.length > 0;
    const histBatch: HistoryFieldChange[] = [];
    const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];
    const rekeyBatchEntries: GridRowRekeyBatchEntry<Row>[] = [];
    const grouped = new Map<RowKey, SearchReplacementRowBucket<Row>>();
    const replaceFrame = {
      targets: [] as Array<{ rowKey: RowKey; removed: boolean }>,
      startIndex: 0,
      aborted: false,
    };
    this.activeReplaceFrames.push(replaceFrame);
    let replacedCount = 0;
    try {
      if (useTreeStructureBatch) {
        const batchResult = this.opts.applyTreeStructureBatch!(
          plannedRows.map((p) => ({
            prevKey: p.origKey,
            fieldUpdates: p.fieldUpdates,
          })),
        );
        if (!batchResult) return 0;
        if (replaceFrame.aborted || batchResult.aborted) {
          let appliedCells = 0;
          for (let i = 0; i < batchResult.results.length; i++) {
            const res = batchResult.results[i]!;
            if (res.applied) {
              appliedCells += plannedRows[res.index]!.changes.length;
            }
          }
          return appliedCells;
        }
        for (let i = 0; i < batchResult.results.length; i++) {
          const res = batchResult.results[i]!;
          if (!res.applied) continue;
          const plan = plannedRows[res.index]!;
          const effectiveRowKey = res.nextKey;
          for (let j = 0; j < plan.changes.length; j++) {
            const ch = plan.changes[j]!;
            const pathAnchors = extractTreePathAnchors(
              plan.item.row,
              res.row,
              ch.field,
              childrenField,
              this.opts.getRowKey,
            );
            this.opts.recordOriginalField(
              effectiveRowKey,
              ch.field,
              ch.oldValue,
              plan.item.row,
              res.row,
              pathAnchors,
            );
            const colId = ch.colId ?? "";
            histBatch.push({
              rowKey: effectiveRowKey,
              colId,
              field: ch.field,
              oldValue: ch.oldValue,
              newValue: ch.newValue,
              pathAnchors,
            });
            if (flashTargets.length < 60) {
              flashTargets.push({ rowKey: effectiveRowKey, colId });
            }
          }
          grouped.set(effectiveRowKey, {
            row: res.row,
            dataIndex: plan.item.dataIndex,
            changes: plan.changes,
          });
        }
      } else {
        for (let i = 0; i < plannedRows.length; i++) {
          if (replaceFrame.aborted) break;
          const plan = plannedRows[i]!;
          const patched = this.opts.applyRowPatch(
            plan.origKey,
            plan.item.row,
            plan.fieldUpdates,
            deferRekey,
          );
          if (replaceFrame.aborted || patched.aborted) break;
          if (patched.rejected) continue;
          const { row: nextRow, rowKey: effectiveRowKey } = patched;
          const rowAnchors: Array<HistoryPathAnchor[] | undefined> = [];
          for (let j = 0; j < plan.changes.length; j++) {
            const ch = plan.changes[j]!;
            const pathAnchors = isTree
              ? extractTreePathAnchors(
                  plan.item.row,
                  nextRow,
                  ch.field,
                  childrenField,
                  this.opts.getRowKey,
                )
              : undefined;
            if (isTree) rowAnchors.push(pathAnchors);
            this.opts.recordOriginalField(
              plan.origKey,
              ch.field,
              ch.oldValue,
              plan.item.row,
              deferRekey ? undefined : nextRow,
              pathAnchors,
            );
          }
          if (effectiveRowKey !== plan.origKey) {
            rekeyBatchEntries.push({
              prevKey: plan.origKey,
              nextKey: effectiveRowKey,
              nextRow,
            });
          }
          grouped.set(effectiveRowKey, {
            row: nextRow,
            dataIndex: plan.item.dataIndex,
            changes: plan.changes,
          });
          for (let j = 0; j < plan.changes.length; j++) {
            const ch = plan.changes[j]!;
            const colId = ch.colId ?? "";
            histBatch.push({
              rowKey: effectiveRowKey,
              colId,
              field: ch.field,
              oldValue: ch.oldValue,
              newValue: ch.newValue,
              pathAnchors: isTree ? rowAnchors[j] : undefined,
            });
            if (flashTargets.length < 60) {
              flashTargets.push({ rowKey: effectiveRowKey, colId });
            }
          }
        }
      }

      if (replaceFrame.aborted) return histBatch.length;
      if (histBatch.length === 0) return 0;

      if (rekeyBatchEntries.length > 0) {
        this.opts.commitRekeyBatch(rekeyBatchEntries);
        if (replaceFrame.aborted) return histBatch.length;
      }
      const targets: Array<{
        rowKey: RowKey;
        removed: boolean;
        changes: FieldChange[];
      }> = [];
      for (const [rowKey, bucket] of grouped) {
        const latestItem = this.opts.getRowByKey(rowKey);
        if (latestItem) {
          bucket.row = latestItem.row;
          bucket.dataIndex = latestItem.dataIndex;
        }
        this.opts.markRowUpdated(rowKey, bucket.row);
        targets.push({
          rowKey,
          removed: false,
          changes: bucket.changes,
        });
      }

      replacedCount = histBatch.length;
      const aborted = this.commitAndEmitReplacements(histBatch, targets);
      if (aborted || replaceFrame.aborted) {
        return replacedCount;
      }
    } finally {
      const frameIdx = this.activeReplaceFrames.lastIndexOf(replaceFrame);
      if (frameIdx >= 0) {
        this.activeReplaceFrames.splice(frameIdx, 1);
      }
    }

    const nextRes = this.model.search({
      query: snapshot.query,
      caseSensitive: snapshot.caseSensitive,
      maxMatches: this.maxMatches,
      getRowCount: this.opts.getRenderCount,
      getItemAtRenderIndex: this.opts.getItemAtRenderIndex,
      columns: this.opts.getDisplayColumns(),
    });
    this.bar.syncResult(nextRes);
    this.opts.afterReplaceRender(flashTargets);
    this.syncTextHighlights(nextRes);
    this.opts.emitSearchChange(nextRes);
    return replacedCount;
  }

  /**
   * 同步粘性表头吸顶偏移到查找浮条
   * @param top 吸顶偏移量（px）
   */
  setStickyTop(top: number): void {
    this.bar.setStickyTop(top);
  }

  /** 刷新查找浮层多语言文案 */
  applyLocale(): void {
    this.bar.applyLocale();
  }

  /** 销毁查找浮层并中止异步搜索 */
  destroy(): void {
    this.textHighlighter?.destroy();
    this.bar.destroy();
    this.cancelAsync();
    this.model.clear();
  }
}
