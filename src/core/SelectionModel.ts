import type { RowKey, SelectionConfig, SelectionState } from "./types";

/**
 * 大数据量表格多选与单选状态管理：
 * 全选时只记录被取消勾选的少数行，避免 50,000 行全选时逐行打标导致卡顿。
 */
export class SelectionModel<Row = Record<string, unknown>> {
  private readonly checkable?: (row: Row, rowIndex: number) => boolean;
  private readonly reserveSelection: boolean;
  private selectAllMode = false;
  private readonly selectedKeys = new Set<RowKey>();
  private readonly excludedKeys = new Set<RowKey>();
  private readonly disabledKeys = new Set<RowKey>();
  private currentRowKeySet: Set<RowKey> | null = null;
  private currentSelectedCount = 0;
  private totalCount = 0;
  private radioRowKey: RowKey | null = null;
  /** 最近一次 syncRows 的源数据与取值器快照，用于按需惰性校验主键合法性以防幽灵键污染 */
  private lastRows: readonly Row[] = [];
  private lastGetRowKey: ((row: Row, index: number) => RowKey) | null = null;
  private knownRowKeySet: Set<RowKey> | null = null;
  private lastRowIndexMap: Map<RowKey, number> | null = null;

  constructor(config?: SelectionConfig<Row>) {
    this.checkable = config?.checkable;
    this.reserveSelection = Boolean(config?.reserveSelection);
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
   * 同步数据源总数、禁用行与当前页跨页统计（常规无 checkable 且未开启 reserveSelection 时为纯 O(1)）。
   * @param rows 当前全量数据
   * @param getRowKey 行主键提取函数
   */
  syncRows(rows: readonly Row[], getRowKey: (row: Row, index: number) => RowKey): void {
    this.totalCount = rows.length;
    this.lastRows = rows;
    this.lastGetRowKey = getRowKey;
    this.knownRowKeySet = null;
    this.lastRowIndexMap = null;
    this.disabledKeys.clear();

    if (!this.checkable && !this.reserveSelection) {
      return;
    }

    if (this.reserveSelection) {
      const keySet = new Set<RowKey>();
      let selectedInCurrent = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        const key = getRowKey(row, i);
        if (this.checkable && !this.checkable(row, i)) {
          this.disabledKeys.add(key);
          this.selectedKeys.delete(key);
          this.excludedKeys.delete(key);
        } else {
          keySet.add(key);
          if (this.selectedKeys.has(key)) {
            selectedInCurrent += 1;
          }
        }
      }
      this.currentRowKeySet = keySet;
      this.currentSelectedCount = selectedInCurrent;
      return;
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (!this.checkable!(row, i)) {
        const key = getRowKey(row, i);
        this.disabledKeys.add(key);
        this.selectedKeys.delete(key);
        this.excludedKeys.delete(key);
      }
    }
  }

  /**
   * 整体替换数据源（setData / reload）时协调选中集合：
   * - 默认（reserveSelection = false）：重置全选态避免自动全选新数据，仅保留在新数据中依然存在的主键（无选中时纯 O(1)）；
   * - reserveSelection = true：保留所有跨页已选主键。
   */
  reconcileOnDataReplace(
    prevRows: readonly Row[],
    nextRows: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
  ): void {
    if (this.reserveSelection) {
      if (this.selectAllMode) {
        for (let i = 0; i < prevRows.length; i++) {
          const key = getRowKey(prevRows[i]!, i);
          if (!this.disabledKeys.has(key) && !this.excludedKeys.has(key)) {
            this.selectedKeys.add(key);
          }
        }
        this.selectAllMode = false;
        this.excludedKeys.clear();
      }
      return;
    }

    const wasSelectAll = this.selectAllMode;
    if (!wasSelectAll && this.selectedKeys.size === 0 && this.radioRowKey === null) {
      return;
    }

    if (wasSelectAll) {
      // 全选态压缩下需基于旧行实化集合做交集保留，同时退出全选态防止新增行被自动勾选
      const prevSelected = new Set<RowKey>();
      for (let i = 0; i < prevRows.length; i++) {
        const key = getRowKey(prevRows[i]!, i);
        if (!this.disabledKeys.has(key) && !this.excludedKeys.has(key)) {
          prevSelected.add(key);
        }
      }
      this.selectAllMode = false;
      this.excludedKeys.clear();
      this.selectedKeys.clear();

      let keptRadio = this.radioRowKey === null;
      for (let i = 0; i < nextRows.length; i++) {
        const key = getRowKey(nextRows[i]!, i);
        if (prevSelected.has(key)) {
          this.selectedKeys.add(key);
        }
        if (!keptRadio && key === this.radioRowKey) {
          keptRadio = true;
        }
      }
      if (!keptRadio) {
        this.radioRowKey = null;
      }
      return;
    }

    const keptKeys = new Set<RowKey>();
    const targetSize = this.selectedKeys.size;
    let keptRadio = this.radioRowKey === null;

    for (let i = 0; i < nextRows.length; i++) {
      const key = getRowKey(nextRows[i]!, i);
      if (targetSize > 0 && this.selectedKeys.has(key)) {
        keptKeys.add(key);
      }
      if (!keptRadio && key === this.radioRowKey) {
        keptRadio = true;
      }
      if (keptKeys.size >= targetSize && keptRadio) {
        break;
      }
    }

    this.selectedKeys.clear();
    for (const k of keptKeys) {
      this.selectedKeys.add(k);
    }
    if (!keptRadio) {
      this.radioRowKey = null;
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

  /** 获取当前可选行数量（总行数减去 checkable 禁用行数） */
  getSelectableCount(): number {
    return Math.max(0, this.totalCount - this.disabledKeys.size);
  }

  /** 按需惰性构建最近一次 syncRows 的主键 -> 索引映射（未调用单行增量同步时零开销） */
  private ensureLastRowIndexMap(): Map<RowKey, number> | null {
    if (!this.lastGetRowKey) return null;
    if (!this.lastRowIndexMap) {
      const map = new Map<RowKey, number>();
      for (let i = 0; i < this.lastRows.length; i++) {
        map.set(this.lastGetRowKey(this.lastRows[i]!, i), i);
      }
      this.lastRowIndexMap = map;
    }
    return this.lastRowIndexMap;
  }

  /** 按主键从最近一次同步的全量视图中 O(1) 获取行对象（用于局部回滚跨页/折叠子节点） */
  getSyncedRowByKey(rowKey: RowKey): Row | undefined {
    const idx = this.ensureLastRowIndexMap()?.get(rowKey);
    return idx !== undefined ? this.lastRows[idx] : undefined;
  }

  /**
   * 单行数据变更后 O(1) 增量重算该行的 checkable 禁用态（大表 updateRow/编辑零遍历）：
   * - 仅处理存在于最近一次 syncRows 视图内的主键，自动忽略被筛选隐藏的行以防污染计数；
   * - 使用与 syncRows 相同的视图下标传给 checkable(row, syncedIndex)。
   * @param rowKey 目标行主键
   * @param row 变更后的行对象
   * @returns changed 表示禁用态或三态变化；selectionChanged 表示实际已选行集合发生变化
   */
  syncRowCheckable(
    rowKey: RowKey,
    row: Row,
  ): { changed: boolean; selectionChanged: boolean } {
    if (!this.checkable) return { changed: false, selectionChanged: false };
    const syncedIndex = this.ensureLastRowIndexMap()?.get(rowKey);
    if (syncedIndex === undefined) return { changed: false, selectionChanged: false };

    const wasDisabled = this.disabledKeys.has(rowKey);
    const nextDisabled = !this.checkable(row, syncedIndex);
    if (wasDisabled === nextDisabled) return { changed: false, selectionChanged: false };

    let selectionChanged = false;
    if (nextDisabled) {
      this.disabledKeys.add(rowKey);
      const removedSelected = this.selectedKeys.delete(rowKey);
      const wasExcluded = this.excludedKeys.delete(rowKey);
      if (this.reserveSelection) {
        const removedFromCurrent = this.currentRowKeySet?.delete(rowKey) ?? false;
        if (removedSelected) {
          selectionChanged = true;
          if (removedFromCurrent && this.currentSelectedCount > 0) {
            this.currentSelectedCount -= 1;
          }
        }
      } else if (this.selectAllMode) {
        if (!wasExcluded) selectionChanged = true;
      } else if (removedSelected) {
        selectionChanged = true;
      }
      if (this.selectAllMode && this.getSelectableCount() === 0) {
        this.selectAllMode = false;
        this.excludedKeys.clear();
      }
    } else {
      this.disabledKeys.delete(rowKey);
      if (this.reserveSelection) {
        this.currentRowKeySet?.add(rowKey);
        if (this.selectedKeys.has(rowKey)) {
          this.currentSelectedCount += 1;
        }
      } else if (this.selectAllMode) {
        this.excludedKeys.add(rowKey);
      }
    }
    return { changed: true, selectionChanged };
  }

  private hasKnownRowKey(rowKey: RowKey): boolean {
    if (this.reserveSelection || !this.lastGetRowKey) return true;
    if (!this.knownRowKeySet) {
      const set = new Set<RowKey>();
      for (let i = 0; i < this.lastRows.length; i++) {
        set.add(this.lastGetRowKey(this.lastRows[i]!, i));
      }
      this.knownRowKeySet = set;
    }
    return this.knownRowKeySet.has(rowKey);
  }

  /**
   * 切换或设置单行多选状态（O(1)），返回是否实际发生变更。
   * @param rowKey 目标行主键
   * @param checked 目标状态（不传则自动取反）
   */
  toggleRow(rowKey: RowKey, checked?: boolean): boolean {
    if (this.disabledKeys.has(rowKey) || !this.hasKnownRowKey(rowKey)) return false;

    const current = this.isSelected(rowKey);
    const next = checked ?? !current;
    if (next === current) return false;

    if (this.reserveSelection) {
      if (next) {
        this.selectedKeys.add(rowKey);
        if (this.currentRowKeySet?.has(rowKey)) {
          this.currentSelectedCount += 1;
        }
      } else {
        this.selectedKeys.delete(rowKey);
        if (this.currentRowKeySet?.has(rowKey)) {
          this.currentSelectedCount = Math.max(0, this.currentSelectedCount - 1);
        }
      }
      return true;
    }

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
   * O(1) 全选或清空全部可选行（开启 reserveSelection 时仅切换当前页全部可选行），返回是否发生变更。
   * @param checked 显式指定目标状态，不传则依据三态表头取反
   */
  toggleAll(checked?: boolean): boolean {
    const selectableCount = this.getSelectableCount();
    if (selectableCount === 0) return false;

    const currentState = this.getState();
    const nextAll = checked ?? currentState.headerState !== "all";

    if (nextAll && currentState.headerState === "all") return false;
    if (!nextAll && currentState.headerState === "none") return false;

    if (this.reserveSelection) {
      if (this.currentRowKeySet) {
        if (nextAll) {
          for (const key of this.currentRowKeySet) {
            this.selectedKeys.add(key);
          }
          this.currentSelectedCount = this.currentRowKeySet.size;
        } else {
          for (const key of this.currentRowKeySet) {
            this.selectedKeys.delete(key);
          }
          this.currentSelectedCount = 0;
        }
      }
      return true;
    }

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
    this.currentSelectedCount = 0;
    return true;
  }

  /** 获取当前 O(1) 多选状态与表头三态 */
  getState(): SelectionState {
    const selectableCount = this.getSelectableCount();
    const selectedCount = this.selectAllMode
      ? Math.max(0, selectableCount - this.excludedKeys.size)
      : this.selectedKeys.size;
    const headerCount = this.reserveSelection ? this.currentSelectedCount : selectedCount;

    let headerState: SelectionState["headerState"] = "none";
    if (selectableCount > 0 && headerCount > 0) {
      headerState = headerCount >= selectableCount ? "all" : "indeterminate";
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
    if (rowKey !== null && (this.disabledKeys.has(rowKey) || !this.hasKnownRowKey(rowKey))) {
      return false;
    }
    if (this.radioRowKey === rowKey) return false;
    this.radioRowKey = rowKey;
    return true;
  }

  /** 删除行后清理关联的多选/单选/禁用键（全选态删除未排除的可选行同样标记 selectionChanged） */
  pruneKeys(removedKeys: readonly RowKey[]): { selectionChanged: boolean; radioChanged: boolean } {
    let selectionChanged = false;
    let radioChanged = false;
    for (let i = 0; i < removedKeys.length; i++) {
      const key = removedKeys[i]!;
      const wasDisabled = this.disabledKeys.delete(key);
      const wasSelected = this.selectedKeys.delete(key);
      const wasExcluded = this.excludedKeys.delete(key);
      const hadKnownSet = this.knownRowKeySet !== null;
      const wasKnown = hadKnownSet ? this.knownRowKeySet!.delete(key) : true;
      this.lastRowIndexMap?.delete(key);
      if (this.currentRowKeySet?.delete(key) && wasSelected) {
        this.currentSelectedCount = Math.max(0, this.currentSelectedCount - 1);
      }
      if (wasSelected || wasExcluded || (this.selectAllMode && !wasDisabled && wasKnown)) {
        selectionChanged = true;
      }
      if (this.selectAllMode && wasKnown && this.totalCount > 0) {
        this.totalCount -= 1;
      }
      if (this.radioRowKey === key) {
        this.radioRowKey = null;
        radioChanged = true;
      }
    }
    if (this.selectAllMode && this.getSelectableCount() === 0) {
      this.selectAllMode = false;
      this.excludedKeys.clear();
    }
    return { selectionChanged, radioChanged };
  }
}
