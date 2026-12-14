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

    // 预筛并展平列存取描述符，避免 5 万×500 列内层循环重复解引用与点路径检测
    interface SearchableColMeta<R> {
      colId: string;
      field?: string;
      directKey: string | null;
      extraDirectKeys: Array<{ field: string; directKey: string | null }> | null;
      formatter?: ResolvedColumn<R>["def"]["formatter"];
    }
    const searchableCols: SearchableColMeta<Row>[] = [];
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]!;
      const def = col.def;
      if (def.type) continue;
      const field = def.field;
      const hasFields = Boolean(def.fields && def.fields.length > 0);
      if (!field && !hasFields && !(allowFormatterOnNoField && def.formatter)) {
        continue;
      }
      let extraDirectKeys: Array<{ field: string; directKey: string | null }> | null = null;
      if (def.fields && def.fields.length > 0) {
        extraDirectKeys = [];
        for (let f = 0; f < def.fields.length; f++) {
          const ef = def.fields[f]!;
          if (ef !== field) {
            extraDirectKeys.push({ field: ef, directKey: ef.includes(".") ? null : ef });
          }
        }
        if (extraDirectKeys.length === 0) extraDirectKeys = null;
      }
      searchableCols.push({
        colId: col.colId,
        field,
        directKey: field ? (field.includes(".") ? null : field) : null,
        extraDirectKeys,
        formatter: def.formatter,
      });
    }

    const totalRows = params.getRowCount();
    const colLen = searchableCols.length;
    outer: for (let r = 0; r < totalRows; r++) {
      const item = params.getItemAtRenderIndex(r);
      if (!item) continue;
      const { row, rowKey, dataIndex } = item;
      const record = row as Record<string, unknown>;

      for (let c = 0; c < colLen; c++) {
        const meta = searchableCols[c]!;
        let matchedField = meta.field;
        let hit = false;

        if (meta.field) {
          const rawVal = meta.directKey !== null ? record[meta.directKey] : getValueByPath(row, meta.field);
          if (meta.formatter) {
            const text = meta.formatter({ value: rawVal, row, rowIndex: dataIndex });
            if (text) {
              const hay = caseSensitive ? text : text.toLowerCase();
              if (hay.includes(needle)) hit = true;
            }
          } else if (rawVal !== undefined && rawVal !== null) {
            const text = typeof rawVal === "string" ? rawVal : String(rawVal);
            const hay = caseSensitive ? text : text.toLowerCase();
            if (hay.includes(needle)) hit = true;
          }
        } else if (meta.formatter) {
          const text = meta.formatter({ value: undefined, row, rowIndex: dataIndex });
          if (text) {
            const hay = caseSensitive ? text : text.toLowerCase();
            if (hay.includes(needle)) hit = true;
          }
        }

        if (!hit && meta.extraDirectKeys) {
          const extras = meta.extraDirectKeys;
          for (let f = 0; f < extras.length; f++) {
            const ex = extras[f]!;
            const extraVal = ex.directKey !== null ? record[ex.directKey] : getValueByPath(row, ex.field);
            if (extraVal === undefined || extraVal === null) continue;
            const str = String(extraVal);
            const hay = caseSensitive ? str : str.toLowerCase();
            if (hay.includes(needle)) {
              hit = true;
              matchedField = ex.field;
              break;
            }
          }
        }

        if (hit) {
          this.matches.push({
            rowKey,
            renderIndex: r,
            colId: meta.colId,
            field: matchedField,
          });
          this.matchSet.add(makeMatchKey(rowKey, meta.colId));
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
