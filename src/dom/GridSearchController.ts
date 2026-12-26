import {
  getValueByPath,
  isNumber,
  isObject,
  SearchModel,
  type FieldChange,
  type GridLocale,
  type HistoryFieldChange,
  type LayoutColumn,
  type RowKey,
  type SearchConfig,
  type SearchHighlightMode,
  type SearchMatch,
  type SearchResult,
} from "../core";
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
  getRenderCount: () => number;
  getItemAtRenderIndex: (renderIndex: number) => {
    row: Row;
    rowKey: RowKey;
    dataIndex: number;
  } | null;
  getDisplayColumns: () => readonly LayoutColumn<Row>[];
  scrollToCell: (rowKey: RowKey, colId: string) => void;
  syncAllVisualHighlights: () => void;
  emitSearchChange: (res: SearchResult) => void;
  applyCellPatch: (rowKey: RowKey, row: Row, field: string, oldValue: unknown, newValue: unknown) => Row;
  commitReplacements: (params: {
    histBatch: HistoryFieldChange[];
    grouped: Map<RowKey, SearchReplacementRowBucket<Row>>;
    singleRenderIndex?: number;
  }) => void;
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
    const oldValue = getValueByPath(item.row, match.field);
    const newValue = replaceCellQueryValue(
      oldValue,
      snapshot.query,
      replacement,
      snapshot.caseSensitive,
    );
    if (Object.is(oldValue, newValue)) return false;

    const nextRow = this.opts.applyCellPatch(
      item.rowKey,
      item.row,
      match.field,
      oldValue,
      newValue,
    );
    const grouped = new Map<RowKey, SearchReplacementRowBucket<Row>>([
      [
        item.rowKey,
        {
          row: nextRow,
          dataIndex: item.dataIndex,
          changes: [{ field: match.field, oldValue, newValue, colId: match.colId }],
        },
      ],
    ]);
    this.opts.commitReplacements({
      histBatch: [
        { rowKey: item.rowKey, colId: match.colId, field: match.field, oldValue, newValue },
      ],
      grouped,
      singleRenderIndex: match.renderIndex,
    });

    const nextRes = this.model.search({
      query: snapshot.query,
      caseSensitive: snapshot.caseSensitive,
      maxMatches: this.maxMatches,
      getRowCount: this.opts.getRenderCount,
      getItemAtRenderIndex: this.opts.getItemAtRenderIndex,
      columns: this.opts.getDisplayColumns(),
    });
    this.bar.syncResult(nextRes);
    this.opts.afterReplaceRender([{ rowKey: item.rowKey, colId: match.colId }]);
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

    const histBatch: HistoryFieldChange[] = [];
    const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];
    const grouped = new Map<RowKey, SearchReplacementRowBucket<Row>>();
    const seenCell = new Set<string>();
    const searchValueColIds = new Set<string>();
    const displayCols = this.opts.getDisplayColumns();
    for (let c = 0; c < displayCols.length; c++) {
      const col = displayCols[c]!;
      if (col.def.searchValue) {
        searchValueColIds.add(col.colId);
      }
    }

    for (let i = 0; i < allMatches.length; i++) {
      const match = allMatches[i]!;
      if (!match.field || searchValueColIds.has(match.colId)) continue;
      const cellToken = `${String(match.rowKey)}:${match.field}`;
      if (seenCell.has(cellToken)) continue;
      seenCell.add(cellToken);

      const item = this.opts.getItemAtRenderIndex(match.renderIndex);
      if (!item) continue;
      const oldValue = getValueByPath(item.row, match.field);
      const newValue = replaceCellQueryValue(
        oldValue,
        snapshot.query,
        replacement,
        snapshot.caseSensitive,
      );
      if (Object.is(oldValue, newValue)) continue;

      const nextRow = this.opts.applyCellPatch(
        item.rowKey,
        item.row,
        match.field,
        oldValue,
        newValue,
      );
      histBatch.push({
        rowKey: item.rowKey,
        colId: match.colId,
        field: match.field,
        oldValue,
        newValue,
      });

      let bucket = grouped.get(item.rowKey);
      if (!bucket) {
        bucket = { row: nextRow, dataIndex: item.dataIndex, changes: [] };
        grouped.set(item.rowKey, bucket);
      } else {
        bucket.row = nextRow;
      }
      bucket.changes.push({
        field: match.field,
        oldValue,
        newValue,
        colId: match.colId,
      });
      if (flashTargets.length < 60) {
        flashTargets.push({ rowKey: item.rowKey, colId: match.colId });
      }
    }

    if (histBatch.length === 0) return 0;

    this.opts.commitReplacements({ histBatch, grouped });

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
    return histBatch.length;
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
