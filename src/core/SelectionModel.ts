import type { RowKey, SelectionConfig, SelectionState } from "./types";

/**
 * O(1) 表格多选与单选状态引擎：
 * 通过 selectAllMode + selectedKeys + excludedKeys 反转集合表达全选与反选，
 * 避免 50,000 行全选时遍历数组导致卡顿。
 */
export class SelectionModel<Row = Record<string, unknown>> {
  private readonly checkable?: (row: Row, rowIndex: number) => boolean;
  private selectAllMode = false;
  private readonly selectedKeys = new Set<RowKey>();
  private readonly excludedKeys = new Set<RowKey>();
  private readonly disabledKeys = new Set<RowKey>();
  private totalCount = 0;
  private radioRowKey: RowKey | null = null;

  constructor(config?: SelectionConfig<Row>) {
    this.checkable = config?.checkable;
    if (config?.defaultSelectedRowKeys) {
      for (let i = 0; i < config.defaultSelectedRowKeys.length; i++) {
        this.selectedKeys.add(config.defaultSelectedRowKeys[i]!);
      }
    }
    if (config?.defaultRadioRowKey !== undefined) {
      this.radioRowKey = config.defaultRadioRowKey;
    }
  }

  /**
   * 同步数据源总数与禁用行索引（无 checkable 钩子时为纯 O(1) 操作）。
   * @param rows 当前全量数据
   * @param getRowKey 行主键提取函数
   */
  syncRows(rows: readonly Row[], getRowKey: (row: Row, index: number) => RowKey): void {
    this.totalCount = rows.length;
    this.disabledKeys.clear();
    if (!this.checkable) return;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (!this.checkable(row, i)) {
        const key = getRowKey(row, i);
        this.disabledKeys.add(key);
        this.selectedKeys.delete(key);
        this.excludedKeys.delete(key);
      }
    }
  }

  /** 判断指定行是否允许被勾选或单选 */
  isKeyCheckable(rowKey: RowKey): boolean {
    return !this.disabledKeys.has(rowKey);
  }

  /** 判断指定行是否处于勾选态（O(1)） */
  isSelected(rowKey: RowKey): boolean {
    if (this.disabledKeys.has(rowKey)) return false;
    return this.selectAllMode ? !this.excludedKeys.has(rowKey) : this.selectedKeys.has(rowKey);
  }

  private getSelectableCount(): number {
    return Math.max(0, this.totalCount - this.disabledKeys.size);
  }

  /**
   * 切换或设置单行多选状态（O(1)），返回是否实际发生变更。
   * @param rowKey 目标行主键
   * @param checked 目标状态（不传则自动取反）
   */
  toggleRow(rowKey: RowKey, checked?: boolean): boolean {
    if (this.disabledKeys.has(rowKey)) return false;

    const current = this.isSelected(rowKey);
    const next = checked ?? !current;
    if (next === current) return false;

    const selectableCount = this.getSelectableCount();
    if (this.selectAllMode) {
      if (next) {
        this.excludedKeys.delete(rowKey);
      } else {
        this.excludedKeys.add(rowKey);
        if (this.excludedKeys.size >= selectableCount) {
          this.selectAllMode = false;
          this.selectedKeys.clear();
          this.excludedKeys.clear();
        }
      }
    } else if (next) {
      this.selectedKeys.add(rowKey);
      if (selectableCount > 0 && this.selectedKeys.size >= selectableCount) {
        this.selectAllMode = true;
        this.selectedKeys.clear();
        this.excludedKeys.clear();
      }
    } else {
      this.selectedKeys.delete(rowKey);
    }

    return true;
  }

  /**
   * 批量设置一组主键的勾选状态（用于树形父子节点级联勾选），返回实际变更的主键数组。
   * @param rowKeys 目标主键列表
   * @param checked 目标勾选状态
   */
  setKeysSelected(rowKeys: readonly RowKey[], checked: boolean): RowKey[] {
    const changed: RowKey[] = [];
    for (let i = 0; i < rowKeys.length; i++) {
      const key = rowKeys[i]!;
      if (this.toggleRow(key, checked)) {
        changed.push(key);
      }
    }
    return changed;
  }

  /**
   * O(1) 全选或清空全部可选行，返回是否发生变更。
   * @param checked 显式指定目标状态，不传则依据三态表头取反
   */
  toggleAll(checked?: boolean): boolean {
    const selectableCount = this.getSelectableCount();
    if (selectableCount === 0) return false;

    const currentState = this.getState();
    const nextAll = checked ?? currentState.headerState !== "all";

    if (nextAll && currentState.headerState === "all") return false;
    if (!nextAll && currentState.headerState === "none") return false;

    this.selectAllMode = nextAll;
    this.selectedKeys.clear();
    this.excludedKeys.clear();
    return true;
  }

  /** O(1) 清空全部多选勾选状态 */
  clearSelection(): boolean {
    if (!this.selectAllMode && this.selectedKeys.size === 0 && this.excludedKeys.size === 0) {
      return false;
    }
    this.selectAllMode = false;
    this.selectedKeys.clear();
    this.excludedKeys.clear();
    return true;
  }

  /** 获取当前 O(1) 多选状态与表头三态 */
  getState(): SelectionState {
    const selectableCount = this.getSelectableCount();
    const selectedCount = this.selectAllMode
      ? Math.max(0, selectableCount - this.excludedKeys.size)
      : this.selectedKeys.size;

    let headerState: SelectionState["headerState"] = "none";
    if (selectableCount > 0 && selectedCount > 0) {
      headerState = selectedCount >= selectableCount ? "all" : "indeterminate";
    }

    return {
      selectAllMode: this.selectAllMode,
      selectedKeys: [...this.selectedKeys],
      excludedKeys: [...this.excludedKeys],
      selectedCount,
      headerState,
    };
  }

  /** 根据状态收集已勾选行对象列表 */
  getSelectedRows(rows: readonly Row[], getRowKey: (row: Row, index: number) => RowKey): Row[] {
    if (!this.selectAllMode && this.selectedKeys.size === 0) return [];
    const result: Row[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const key = getRowKey(row, i);
      if (this.isSelected(key)) {
        result.push(row);
      }
    }
    return result;
  }

  /** 获取当前单选行主键 */
  getRadioKey(): RowKey | null {
    return this.radioRowKey;
  }

  /** 设置单选行主键，返回是否实际变更 */
  setRadioKey(rowKey: RowKey | null): boolean {
    if (rowKey !== null && this.disabledKeys.has(rowKey)) return false;
    if (this.radioRowKey === rowKey) return false;
    this.radioRowKey = rowKey;
    return true;
  }

  /** 删除行后清理关联的多选/单选/禁用键 */
  pruneKeys(removedKeys: readonly RowKey[]): { selectionChanged: boolean; radioChanged: boolean } {
    let selectionChanged = false;
    let radioChanged = false;
    for (let i = 0; i < removedKeys.length; i++) {
      const key = removedKeys[i]!;
      if (this.selectedKeys.delete(key)) selectionChanged = true;
      if (this.excludedKeys.delete(key)) selectionChanged = true;
      this.disabledKeys.delete(key);
      if (this.radioRowKey === key) {
        this.radioRowKey = null;
        radioChanged = true;
      }
    }
    return { selectionChanged, radioChanged };
  }
}
