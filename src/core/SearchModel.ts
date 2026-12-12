import type { ResolvedColumn } from "./ColumnModel";
import type { RowKey, SearchMatch, SearchResult } from "./types";
import { getValueByPath } from "./utils";

const makeMatchKey = (rowKey: RowKey, colId: string): string => `${String(rowKey)}:${colId}`;

/**
 * 表内全文查找引擎：
 * - 面向 50,000 行高速紧凑遍历，对超过 80 列宽表自动跳过无 `field`/`fields` 绑定纯装饰派生列以保证毫秒级检索；
 * - 维护命中哈希表支持渲染热路径 O(1) 查询普通命中 / 当前激活命中状态。
 */
export class SearchModel<Row = Record<string, unknown>> {
  private query = "";
  private caseSensitive = false;
  private matches: SearchMatch[] = [];
  private activeIndex = -1;
  private truncated = false;
  private readonly matchSet = new Set<string>();

  /**
   * 扫描指定行视图集合构建最新匹配结果。
   */
  search(params: {
    query: string;
    caseSensitive?: boolean;
    maxMatches?: number;
    getRowCount: () => number;
    getItemAtRenderIndex: (
      renderIndex: number,
    ) => { row: Row; rowKey: RowKey; dataIndex: number } | null;
    columns: readonly ResolvedColumn<Row>[];
  }): SearchResult {
    const rawQuery = params.query;
    const caseSensitive = Boolean(params.caseSensitive);
    const maxMatches = Math.max(1, params.maxMatches ?? 20_000);

    this.query = rawQuery;
    this.caseSensitive = caseSensitive;
    this.matches = [];
    this.activeIndex = -1;
    this.truncated = false;
    this.matchSet.clear();

    const trimmed = rawQuery.trim();
    if (!trimmed) {
      return this.getResult();
    }

    const needle = caseSensitive ? trimmed : trimmed.toLowerCase();
    const cols = params.columns;
    const allowFormatterOnNoField = cols.length <= 60;

    // 预筛参与检索的列，避免 500 列纯派生派生格在 5 万行上触发千万次 formatter 调用
    const searchableCols: ResolvedColumn<Row>[] = [];
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]!;
      if (col.def.type) continue;
      if (col.def.field || (col.def.fields && col.def.fields.length > 0)) {
        searchableCols.push(col);
      } else if (allowFormatterOnNoField && col.def.formatter) {
        searchableCols.push(col);
      }
    }

    const totalRows = params.getRowCount();
    outer: for (let r = 0; r < totalRows; r++) {
      const item = params.getItemAtRenderIndex(r);
      if (!item) continue;
      const { row, rowKey, dataIndex } = item;

      for (let c = 0; c < searchableCols.length; c++) {
        const col = searchableCols[c]!;
        let matchedField = col.def.field;
        let hit = false;

        if (col.def.field) {
          const rawVal = getValueByPath(row, col.def.field);
          const text = col.def.formatter
            ? col.def.formatter({ value: rawVal, row, rowIndex: dataIndex })
            : rawVal !== undefined && rawVal !== null
              ? String(rawVal)
              : "";
          if (text) {
            const hay = caseSensitive ? text : text.toLowerCase();
            if (hay.includes(needle)) hit = true;
          }
        } else if (col.def.formatter) {
          const text = col.def.formatter({ value: undefined, row, rowIndex: dataIndex });
          if (text) {
            const hay = caseSensitive ? text : text.toLowerCase();
            if (hay.includes(needle)) hit = true;
          }
        }

        if (!hit && col.def.fields) {
          for (let f = 0; f < col.def.fields.length; f++) {
            const extraField = col.def.fields[f]!;
            if (extraField === col.def.field) continue;
            const extraVal = getValueByPath(row, extraField);
            if (extraVal === undefined || extraVal === null) continue;
            const str = String(extraVal);
            const hay = caseSensitive ? str : str.toLowerCase();
            if (hay.includes(needle)) {
              hit = true;
              matchedField = extraField;
              break;
            }
          }
        }

        if (hit) {
          this.matches.push({
            rowKey,
            renderIndex: r,
            colId: col.colId,
            field: matchedField,
          });
          this.matchSet.add(makeMatchKey(rowKey, col.colId));
          if (this.matches.length >= maxMatches) {
            this.truncated = true;
            break outer;
          }
        }
      }
    }

    if (this.matches.length > 0) {
      this.activeIndex = 0;
    }
    return this.getResult();
  }

  /** 跳转至下一条命中 */
  next(): SearchResult {
    if (this.matches.length === 0) return this.getResult();
    this.activeIndex = (this.activeIndex + 1) % this.matches.length;
    return this.getResult();
  }

  /** 跳转至上一条命中 */
  prev(): SearchResult {
    if (this.matches.length === 0) return this.getResult();
    this.activeIndex = (this.activeIndex - 1 + this.matches.length) % this.matches.length;
    return this.getResult();
  }

  /** 是否有任何命中（供单元格渲染热路径短路） */
  hasMatches(): boolean {
    return this.matchSet.size > 0;
  }

  /** 返回单元格匹配状态：0=未命中，1=普通命中，2=当前激活命中 */
  getMatchState(rowKey: RowKey, colId: string): 0 | 1 | 2 {
    if (this.matchSet.size === 0) return 0;
    const active = this.activeIndex >= 0 ? this.matches[this.activeIndex] : undefined;
    if (active && active.rowKey === rowKey && active.colId === colId) {
      return 2;
    }
    return this.matchSet.has(makeMatchKey(rowKey, colId)) ? 1 : 0;
  }

  /** 获取当前全部命中列表 */
  getMatches(): readonly SearchMatch[] {
    return this.matches;
  }

  /** 清空全部命中高亮与关键词 */
  clear(): SearchResult {
    this.query = "";
    this.matches = [];
    this.activeIndex = -1;
    this.truncated = false;
    this.matchSet.clear();
    return this.getResult();
  }

  /** 读取当前搜索结果快照 */
  getResult(): SearchResult {
    const activeMatch =
      this.activeIndex >= 0 && this.activeIndex < this.matches.length
        ? this.matches[this.activeIndex]!
        : null;
    return {
      query: this.query,
      caseSensitive: this.caseSensitive,
      total: this.matches.length,
      activeIndex: this.activeIndex,
      activeMatch,
      truncated: this.truncated,
    };
  }
}
