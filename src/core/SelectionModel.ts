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
  private currentSelectedCount = 0;
  private activeExcludedCount = 0;
  private totalCount = 0;
  private radioRowKey: RowKey | null = null;
  private lastSyncFiltered = false;
  /** 最近一次 syncRows 的源数据与取值器快照，用于按需惰性校验主键合法性与 O(K) 获取已选行 */
  private lastRows: readonly Row[] = [];
  private lastGetRowKey: ((row: Row, index: number) => RowKey) | null = null;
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
   * @param opts 可选控制项（pruneDisabledRadio 为 true 时同步清除已禁用的单选行，默认保留初始化 defaultRadioRowKey）
   */
  syncRows(
    rows: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
    opts?: { pruneDisabledRadio?: boolean; isFiltered?: boolean },
  ): { selectionChanged: boolean; radioChanged: boolean } {
    this.totalCount = rows.length;
    this.lastRows = rows;
    this.lastGetRowKey = getRowKey;
    this.lastRowIndexMap = null;
    const trackSelectAllDisabled = this.selectAllMode && Boolean(this.checkable);
    const prevDisabledKeys =
      trackSelectAllDisabled && this.disabledKeys.size > 0
        ? new Set(this.disabledKeys)
        : null;
    this.disabledKeys.clear();
    this.currentSelectedCount = 0;
    this.activeExcludedCount = 0;
    this.lastSyncFiltered = Boolean(opts?.isFiltered);

    const pruneDisabledRadio = Boolean(opts?.pruneDisabledRadio);
    const trackActiveExcluded = this.selectAllMode && this.excludedKeys.size > 0;
    const trackCurrentSelected = !this.selectAllMode && this.selectedKeys.size > 0;
    if (!this.checkable && !this.reserveSelection && !trackActiveExcluded && !trackCurrentSelected) {
      if (
        this.selectAllMode &&
        !this.lastSyncFiltered &&
        (rows.length > 0 || opts?.isFiltered === false) &&
        this.activeExcludedCount >= this.getSelectableCount()
      ) {
        this.selectAllMode = false;
        this.excludedKeys.clear();
        this.activeExcludedCount = 0;
      }
      return { selectionChanged: false, radioChanged: false };
    }

    let selectionChanged = false;
    let radioChanged = false;

    if (this.reserveSelection) {
      const indexMap = new Map<RowKey, number>();
      let selectedInCurrent = 0;
      let activeExcluded = 0;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        const key = getRowKey(row, i);
        indexMap.set(key, i);
        if (this.checkable && !this.checkable(row, i)) {
          this.disabledKeys.add(key);
          const removedSelected = this.selectedKeys.delete(key);
          const wasExcluded = this.excludedKeys.delete(key);
          if (this.selectAllMode) {
            if (!wasExcluded && !prevDisabledKeys?.has(key)) selectionChanged = true;
          } else if (removedSelected) {
            selectionChanged = true;
          }
          if (pruneDisabledRadio && this.radioRowKey === key) {
            this.radioRowKey = null;
            radioChanged = true;
          }
        } else {
          if (this.selectedKeys.has(key)) {
            selectedInCurrent += 1;
          }
          if (trackSelectAllDisabled && prevDisabledKeys?.has(key)) {
            this.excludedKeys.add(key);
            activeExcluded += 1;
          } else if (trackActiveExcluded && this.excludedKeys.has(key)) {
            activeExcluded += 1;
          }
        }
      }
      this.lastRowIndexMap = indexMap;
      this.currentSelectedCount = selectedInCurrent;
      this.activeExcludedCount = activeExcluded;
      if (
        this.selectAllMode &&
        !this.lastSyncFiltered &&
        (rows.length > 0 || opts?.isFiltered === false) &&
        this.activeExcludedCount >= this.getSelectableCount()
      ) {
        this.selectAllMode = false;
        this.excludedKeys.clear();
        this.activeExcludedCount = 0;
      }
      return { selectionChanged, radioChanged };
    }

    let selectedInCurrent = 0;
    let activeExcluded = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (this.checkable && !this.checkable(row, i)) {
        const key = getRowKey(row, i);
        this.disabledKeys.add(key);
        const removedSelected = this.selectedKeys.delete(key);
        const wasExcluded = this.excludedKeys.delete(key);
        if (this.selectAllMode) {
          if (!wasExcluded && !prevDisabledKeys?.has(key)) selectionChanged = true;
        } else if (removedSelected) {
          selectionChanged = true;
        }
        if (pruneDisabledRadio && this.radioRowKey === key) {
          this.radioRowKey = null;
          radioChanged = true;
        }
      } else if (trackCurrentSelected || trackActiveExcluded || prevDisabledKeys !== null) {
        const key = getRowKey(row, i);
        if (trackCurrentSelected && this.selectedKeys.has(key)) {
          selectedInCurrent += 1;
        }
        if (trackSelectAllDisabled && prevDisabledKeys?.has(key)) {
          this.excludedKeys.add(key);
          activeExcluded += 1;
        } else if (trackActiveExcluded && this.excludedKeys.has(key)) {
          activeExcluded += 1;
        }
      }
    }
    this.currentSelectedCount = selectedInCurrent;
    this.activeExcludedCount = activeExcluded;
    if (
      this.selectAllMode &&
      !this.lastSyncFiltered &&
      (rows.length > 0 || opts?.isFiltered === false) &&
      this.activeExcludedCount >= this.getSelectableCount()
    ) {
      this.selectAllMode = false;
      this.excludedKeys.clear();
      this.activeExcludedCount = 0;
    }
    return { selectionChanged, radioChanged };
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
        this.activeExcludedCount = 0;
        this.currentSelectedCount = 0;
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
      this.activeExcludedCount = 0;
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
      this.currentSelectedCount = this.selectedKeys.size;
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
    this.currentSelectedCount = this.selectedKeys.size;
  }

  /** 当前是否处于全选压缩模式（O(1)，零对象分配） */
  isSelectAllMode(): boolean {
    return this.selectAllMode;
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
    if (syncedIndex === undefined) {
      return { changed: false, selectionChanged: false };
    }

    const wasDisabled = this.disabledKeys.has(rowKey);
    const nextDisabled = !this.checkable(row, syncedIndex);
    if (wasDisabled === nextDisabled) {
      return { changed: false, selectionChanged: false };
    }

    let selectionChanged = false;
    if (nextDisabled) {
      this.disabledKeys.add(rowKey);
      const removedSelected = this.selectedKeys.delete(rowKey);
      const wasExcluded = this.excludedKeys.delete(rowKey);
      if (wasExcluded && this.activeExcludedCount > 0) {
        this.activeExcludedCount -= 1;
      }
      if (this.selectAllMode) {
        if (!wasExcluded) selectionChanged = true;
      } else if (removedSelected) {
        selectionChanged = true;
        if (this.currentSelectedCount > 0) {
          this.currentSelectedCount -= 1;
        }
      }
      if (this.radioRowKey === rowKey) {
        this.radioRowKey = null;
      }
      if (
        this.selectAllMode &&
        !this.lastSyncFiltered &&
        this.activeExcludedCount >= this.getSelectableCount()
      ) {
        this.selectAllMode = false;
        this.excludedKeys.clear();
        this.activeExcludedCount = 0;
      }
    } else {
      this.disabledKeys.delete(rowKey);
      if (this.selectAllMode) {
        if (!this.excludedKeys.has(rowKey)) {
          this.excludedKeys.add(rowKey);
          this.activeExcludedCount += 1;
        }
      } else if (this.selectedKeys.has(rowKey)) {
        this.currentSelectedCount += 1;
      }
    }
    return { changed: true, selectionChanged };
  }

  private hasKnownRowKey(rowKey: RowKey): boolean {
    if (this.reserveSelection || !this.lastGetRowKey) return true;
    return this.ensureLastRowIndexMap()!.has(rowKey);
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
        if (this.lastRowIndexMap?.has(rowKey)) {
          this.currentSelectedCount += 1;
        }
      } else {
        this.selectedKeys.delete(rowKey);
        if (this.lastRowIndexMap?.has(rowKey)) {
          this.currentSelectedCount = Math.max(0, this.currentSelectedCount - 1);
        }
      }
      return true;
    }

    const selectableCount = this.getSelectableCount();
    if (this.selectAllMode) {
      if (next) {
        if (this.excludedKeys.delete(rowKey) && this.activeExcludedCount > 0) {
          this.activeExcludedCount -= 1;
        }
      } else {
        if (!this.excludedKeys.has(rowKey)) {
          this.excludedKeys.add(rowKey);
          this.activeExcludedCount += 1;
        }
        if (!this.lastSyncFiltered && this.activeExcludedCount >= selectableCount) {
          this.selectAllMode = false;
          this.selectedKeys.clear();
          this.excludedKeys.clear();
          this.activeExcludedCount = 0;
          this.currentSelectedCount = 0;
        }
      }
    } else if (next) {
      this.selectedKeys.add(rowKey);
      if (this.lastGetRowKey) {
        this.currentSelectedCount += 1;
      }
    } else {
      this.selectedKeys.delete(rowKey);
      if (this.lastGetRowKey && this.currentSelectedCount > 0) {
        this.currentSelectedCount -= 1;
      }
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
   * 全量覆盖设置多选勾选集合（仅保留有效且未禁用的主键），返回是否实际发生变更。
   * @param rowKeys 目标已勾选主键集合
   */
  replaceSelectedKeys(rowKeys: readonly RowKey[]): boolean {
    if (rowKeys.length === 0) {
      return this.clearSelection();
    }

    const nextKeys = new Set<RowKey>();
    for (let i = 0; i < rowKeys.length; i++) {
      const key = rowKeys[i]!;
      if (!this.disabledKeys.has(key) && this.hasKnownRowKey(key)) {
        nextKeys.add(key);
      }
    }

    if (nextKeys.size === 0) {
      return this.clearSelection();
    }

    if (!this.selectAllMode && this.selectedKeys.size === nextKeys.size) {
      let unchanged = true;
      for (const key of nextKeys) {
        if (!this.selectedKeys.has(key)) {
          unchanged = false;
          break;
        }
      }
      if (unchanged) return false;
    }

    this.selectAllMode = false;
    this.selectedKeys.clear();
    this.excludedKeys.clear();
    this.activeExcludedCount = 0;
    this.currentSelectedCount = 0;

    const indexMap = this.ensureLastRowIndexMap();
    for (const key of nextKeys) {
      this.selectedKeys.add(key);
      if (indexMap?.has(key)) {
        this.currentSelectedCount += 1;
      }
    }
    return true;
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
      if (this.lastRowIndexMap) {
        if (nextAll) {
          let count = 0;
          for (const key of this.lastRowIndexMap.keys()) {
            if (!this.disabledKeys.has(key)) {
              this.selectedKeys.add(key);
              count += 1;
            }
          }
          this.currentSelectedCount = count;
        } else {
          for (const key of this.lastRowIndexMap.keys()) {
            if (!this.disabledKeys.has(key)) {
              this.selectedKeys.delete(key);
            }
          }
          this.currentSelectedCount = 0;
        }
      }
      return true;
    }

    this.selectAllMode = nextAll;
    this.selectedKeys.clear();
    this.excludedKeys.clear();
    this.activeExcludedCount = 0;
    this.currentSelectedCount = 0;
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
    this.activeExcludedCount = 0;
    this.currentSelectedCount = 0;
    return true;
  }

  /** O(1) 读取当前已勾选行数（零对象、零数组分配） */
  getSelectedCount(): number {
    return this.selectAllMode
      ? Math.max(0, this.getSelectableCount() - this.activeExcludedCount)
      : this.selectedKeys.size;
  }

  /** O(1) 读取表头复选框三态（零数组拷贝） */
  getHeaderState(): SelectionState["headerState"] {
    const selectableCount = this.getSelectableCount();
    if (selectableCount === 0) return "none";
    const headerCount = this.selectAllMode ? this.getSelectedCount() : this.currentSelectedCount;
    if (headerCount <= 0) return "none";
    return headerCount >= selectableCount ? "all" : "indeterminate";
  }

  /** 获取当前 O(1) 多选状态与表头三态 */
  getState(): SelectionState {
    const selectedCount = this.getSelectedCount();
    return {
      selectAllMode: this.selectAllMode,
      selectedKeys: [...this.selectedKeys],
      excludedKeys: [...this.excludedKeys],
      selectedCount,
      headerState: this.getHeaderState(),
    };
  }

  /** 根据状态收集已勾选行主键列表（非全选态 O(K) 直接返回，全选态单次遍历避免构造中间行数组） */
  getSelectedRowKeys(
    rows: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
  ): RowKey[] {
    if (!this.selectAllMode) return [...this.selectedKeys];
    const result: RowKey[] = [];
    for (let i = 0; i < rows.length; i++) {
      const key = getRowKey(rows[i]!, i);
      if (this.isSelected(key)) {
        result.push(key);
      }
    }
    return result;
  }

  /**
   * 根据状态收集已勾选行对象列表：
   * - 非全选态（!selectAllMode）：仅遍历 selectedKeys 并通过主键索引映射 O(1) 读取行对象，复杂度 O(K)、零 getRowKey 调用；
   * - 全选态（selectAllMode）：单次遍历 rows 收集未排除且未禁用的行对象，复杂度 O(N)。
   */
  getSelectedRows(rows: readonly Row[], getRowKey: (row: Row, index: number) => RowKey): Row[] {
    if (!this.selectAllMode) {
      if (this.selectedKeys.size === 0) return [];
      if (rows === this.lastRows && rows.length === this.totalCount && getRowKey === this.lastGetRowKey) {
        const indexMap = this.ensureLastRowIndexMap()!;
        const result: Row[] = [];
        for (const key of this.selectedKeys) {
          if (this.disabledKeys.has(key)) continue;
          const idx = indexMap.get(key);
          if (idx !== undefined) {
            result.push(rows[idx]!);
          }
        }
        return result;
      }
    }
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

  /** 在集合中原位批量替换指定主键（两阶段原子迁移，保留原有迭代顺序），返回是否命中并完成替换 */
  private replaceKeysInSet(set: Set<RowKey>, keyMap: ReadonlyMap<RowKey, RowKey>): boolean {
    if (set.size === 0) return false;
    let hit = false;
    if (set.size <= keyMap.size) {
      for (const key of set) {
        if (keyMap.has(key)) {
          hit = true;
          break;
        }
      }
    } else {
      for (const prevKey of keyMap.keys()) {
        if (set.has(prevKey)) {
          hit = true;
          break;
        }
      }
    }
    if (!hit) return false;
    const prevKeys = [...set];
    set.clear();
    for (let i = 0; i < prevKeys.length; i++) {
      const k = prevKeys[i]!;
      set.add(keyMap.has(k) ? keyMap.get(k)! : k);
    }
    return true;
  }

  /**
   * 批量原子迁移行主键（支持重叠 `[1, 2] -> [2, 3]` 与互换 `[1, 2] -> [2, 1]` 场景）：
   * 采用「读取快照 → 统一删除旧键 → 统一写入新键」两阶段迁移，保留选中顺序并维护计数不变量。
   * @param pairs 主键变更映射列表
   * @returns 是否发生任何选区、单选、禁用态或索引映射键迁移
   */
  rekeyBatch(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): boolean {
    if (pairs.length === 0) return false;
    const keyMap = new Map<RowKey, RowKey>();
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey) {
        keyMap.set(prevKey, nextKey);
      }
    }
    if (keyMap.size === 0) return false;

    let changed = false;

    // 1. 原子迁移 lastRowIndexMap（先快照，再统一删旧键，再统一写新键）
    const indexMap = this.lastRowIndexMap;
    if (indexMap !== null) {
      const movedEntries: Array<{ prevKey: RowKey; nextKey: RowKey; idx: number }> = [];
      for (const [prevKey, nextKey] of keyMap) {
        const idx = indexMap.get(prevKey);
        if (idx !== undefined) {
          movedEntries.push({ prevKey, nextKey, idx });
        }
      }
      if (movedEntries.length > 0) {
        for (let i = 0; i < movedEntries.length; i++) {
          indexMap.delete(movedEntries[i]!.prevKey);
        }
        for (let i = 0; i < movedEntries.length; i++) {
          const entry = movedEntries[i]!;
          indexMap.set(entry.nextKey, entry.idx);
        }
        changed = true;
      }
    }

    // 2. 原子迁移 disabledKeys
    const disabledChanged = this.replaceKeysInSet(this.disabledKeys, keyMap);
    if (disabledChanged) {
      changed = true;
    }

    // 3. 原子迁移 selectedKeys 并维护 currentSelectedCount 不变量
    const prevSelectedSize = this.selectedKeys.size;
    const selectedChanged = this.replaceKeysInSet(this.selectedKeys, keyMap);
    if (selectedChanged) {
      changed = true;
      if (!this.selectAllMode) {
        if (indexMap !== null) {
          let count = 0;
          for (const k of this.selectedKeys) {
            if (indexMap.has(k) && !this.disabledKeys.has(k)) {
              count += 1;
            }
          }
          this.currentSelectedCount = count;
        } else {
          const shrunk = prevSelectedSize - this.selectedKeys.size;
          if (shrunk > 0) {
            this.currentSelectedCount = Math.max(0, this.currentSelectedCount - shrunk);
          }
        }
      }
    }

    // 4. 原子迁移 excludedKeys 并维护 activeExcludedCount 不变量
    const prevExcludedSize = this.excludedKeys.size;
    const excludedChanged = this.replaceKeysInSet(this.excludedKeys, keyMap);
    if (excludedChanged) {
      changed = true;
      if (this.selectAllMode) {
        if (indexMap !== null) {
          let count = 0;
          for (const k of this.excludedKeys) {
            if (indexMap.has(k) && !this.disabledKeys.has(k)) {
              count += 1;
            }
          }
          this.activeExcludedCount = count;
        } else {
          const shrunk = prevExcludedSize - this.excludedKeys.size;
          if (shrunk > 0) {
            this.activeExcludedCount = Math.max(0, this.activeExcludedCount - shrunk);
          }
        }
      }
    }

    // 5. 原子迁移单选键 radioRowKey
    if (this.radioRowKey !== null && keyMap.has(this.radioRowKey)) {
      this.radioRowKey = keyMap.get(this.radioRowKey)!;
      changed = true;
    }

    return changed;
  }

  /**
   * 行主键原地变更（如编辑/粘贴/撤销/重做/updateRow 修改主键字段）时迁移选区、单选与索引映射键。
   * @param prevKey 变更前旧主键
   * @param nextKey 变更后新主键
   * @returns 是否发生任何选区/单选/映射键迁移
   */
  rekeyRow(prevKey: RowKey, nextKey: RowKey): boolean {
    if (prevKey === nextKey) return false;
    return this.rekeyBatch([{ prevKey, nextKey }]);
  }

  /** 删除行后清理关联的多选/单选/禁用键（全选态删除未排除的可选行同样标记 selectionChanged） */
  pruneKeys(removedKeys: readonly RowKey[]): { selectionChanged: boolean; radioChanged: boolean } {
    if (removedKeys.length === 0) {
      return { selectionChanged: false, radioChanged: false };
    }
    const indexMap =
      this.totalCount > 0 && this.lastRows.length > 0 && this.lastGetRowKey
        ? this.ensureLastRowIndexMap()
        : null;
    let selectionChanged = false;
    let radioChanged = false;
    for (let i = 0; i < removedKeys.length; i++) {
      const key = removedKeys[i]!;
      const wasDisabled = this.disabledKeys.delete(key);
      const wasSelected = this.selectedKeys.delete(key);
      const wasExcluded = this.excludedKeys.delete(key);
      const wasInIndexMap = indexMap !== null ? indexMap.delete(key) : false;
      if (wasExcluded && wasInIndexMap && !wasDisabled && this.activeExcludedCount > 0) {
        this.activeExcludedCount -= 1;
      }
      if (!this.selectAllMode && wasInIndexMap && !wasDisabled && wasSelected && this.currentSelectedCount > 0) {
        this.currentSelectedCount -= 1;
      }
      if (wasSelected || wasExcluded || (this.selectAllMode && !wasDisabled && wasInIndexMap)) {
        selectionChanged = true;
      }
      if (wasInIndexMap && this.totalCount > 0) {
        this.totalCount -= 1;
      }
      if (this.radioRowKey === key) {
        this.radioRowKey = null;
        radioChanged = true;
      }
    }
    if (
      this.selectAllMode &&
      !this.lastSyncFiltered &&
      this.activeExcludedCount >= this.getSelectableCount()
    ) {
      this.selectAllMode = false;
      this.excludedKeys.clear();
      this.activeExcludedCount = 0;
    }
    return { selectionChanged, radioChanged };
  }
}
