import { getValueByPath, isArray, setValueByPathImmutable } from "../core";
import type { FieldChange, RowChangeSource, RowKey } from "../core";
import type { RenderEntry } from "./RowPool";

/** 渲染槽位中对应的数据行描述 */
export interface GridDataRenderItem<Row> {
  row: Row;
  rowKey: RowKey;
  dataIndex: number;
}

/** 增量数据事务参数 */
export interface GridDataTransaction<Row> {
  add?: Row[];
  update?: Row[];
  remove?: RowKey[];
}

/** 脏数据记录集快照 */
export interface GridRecordset<Row> {
  insertRecords: Row[];
  updateRecords: Row[];
  removeRecords: Row[];
}

/** row-change 事件载荷 */
export interface GridRowChangePayload<Row> {
  row: Row;
  rowKey: RowKey;
  rowIndex: number;
  changes: FieldChange[];
  source: RowChangeSource;
}

/** GridDataStore 初始化参数 */
export interface GridDataStoreOptions<Row> {
  /** 获取行主键 */
  getRowKey: (row: Row, index: number) => RowKey;
  /** 获取当前源数据数组 */
  getSourceRows: () => Row[];
  /** 回写源数据数组（如事务删除过滤后替换引用） */
  setSourceRows: (rows: Row[]) => void;
  /** 获取当前排序/筛选后的显示数组 */
  getDisplayRows: () => Row[];
  /** 获取当前实际渲染数组（分页切片或与 displayRows 同一引用） */
  getRenderedRows: () => Row[];
  /** 获取树形模式下扁平节点全集 */
  getLastTreeAllNodes: () => Row[];
  /** 获取分组/展开态混排渲染项列表（普通列表模式为 null） */
  getRenderEntries: () => RenderEntry<Row>[] | null;
  /** 是否处于树形模式 */
  isTreeActive: () => boolean;
  /** 获取树形子节点字段名 */
  getTreeChildrenField: () => string;
  /** 根据行主键查询当前渲染索引 */
  getRenderIndex: (rowKey: RowKey) => number | undefined;
  /** 根据渲染索引获取对应数据行信息 */
  getDataAtRenderIndex: (renderIndex: number) => GridDataRenderItem<Row> | null;
  /** 清除指定行已缓存的自动实测行高（用于 updateRow / applyTransaction） */
  invalidateMeasuredRow: (renderIndex: number | undefined, rowKey: RowKey) => void;
  /** 撤销单行时清理自动实测行高并按需失效虚拟行高，返回是否需要清除 DOM 最小高度 */
  invalidateRevertedRowHeight: (renderIndex: number | undefined, rowKey: RowKey) => boolean;
  /** 批量清理指定行的 DOM 最小高度缓存 */
  clearMinHeights: (rowKeys: RowKey[]) => void;
  /** 标记指定行需要重绘 */
  markRowDirty: (rowKey: RowKey) => void;
  /** 触发单行增量校验重算 */
  revalidateRowIfNeeded: (row: Row, dataIndex: number, rowKey: RowKey) => void;
  /** 派发 row-change 事件 */
  emitRowChange: (payload: GridRowChangePayload<Row>) => void;
  /** 数据发生原地变更后推进数据版本并标记强制渲染 */
  onDataMutated: () => void;
  /** 调度下一帧异步渲染 */
  scheduleRender: () => void;
  /** 同步立即渲染 */
  renderSync: () => void;
  /** 刷新状态栏统计信息 */
  refreshStatusBar: () => void;
  /** 事务删除行后同步清理校验错误、展开态与选择态 */
  onRowsRemoved: (removedKeys: RowKey[]) => void;
  /** 事务提交且有变更后重建排序/筛选/分组模型并同步渲染与状态栏 */
  onTransactionCommitted: () => void;
  /** 全量 revertData 时清空撤销重做栈、通知历史变更并标记全行脏 */
  onFullRevert: () => void;
}

/**
 * 表格数据变更与脏追踪存储模块
 * 封装源数据主键索引、行级写时复制（CoW）同步、增删改脏追踪集合、增量事务及数据回滚逻辑
 */
export class GridDataStore<Row> {
  private readonly opts: GridDataStoreOptions<Row>;
  private readonly sourceIndexMap = new Map<RowKey, number>();
  private readonly insertedKeys = new Set<RowKey>();
  private readonly updatedRowMap = new Map<RowKey, Row>();
  private readonly originalRowMap = new Map<RowKey, Row>();
  private readonly originalFieldMap = new Map<RowKey, Map<string, unknown>>();
  private readonly removedRows: Row[] = [];

  /**
   * 构造表格数据变更与脏追踪存储实例
   * @param options 与渲染器交互的读写与副作用回调集合
   */
  constructor(options: GridDataStoreOptions<Row>) {
    this.opts = options;
  }

  /**
   * 记录非新增行某字段首次被修改前的原始值
   * @param rowKey 目标行主键
   * @param field 字段路径
   * @param oldValue 修改前的原始值
   */
  recordOriginalField(rowKey: RowKey, field: string, oldValue: unknown): void {
    if (this.insertedKeys.has(rowKey)) return;
    let origMap = this.originalFieldMap.get(rowKey);
    if (!origMap) {
      origMap = new Map<string, unknown>();
      this.originalFieldMap.set(rowKey, origMap);
    }
    if (!origMap.has(field)) {
      origMap.set(field, oldValue);
    }
  }

  /**
   * 按当前源数据数组顺序重建 rowKey -> 源数组下标的 O(1) 映射表
   */
  rebuildSourceIndexMap(): void {
    this.sourceIndexMap.clear();
    const sourceRows = this.opts.getSourceRows();
    for (let i = 0; i < sourceRows.length; i++) {
      this.sourceIndexMap.set(this.opts.getRowKey(sourceRows[i]!, i), i);
    }
  }

  /**
   * 根据行主键查询其在当前源数据数组中的下标
   * @param rowKey 目标行主键
   * @returns 源数组下标，不存在时返回 undefined
   */
  getSourceIndex(rowKey: RowKey): number | undefined {
    return this.sourceIndexMap.get(rowKey);
  }

  /**
   * 递归在树形源节点数组中将指定旧行引用替换为新行引用
   * @param nodes 当前层级的树节点数组
   * @param childrenField 子节点数组字段名
   * @param prevRow 替换前的行对象引用
   * @param nextRow 替换后的新行对象引用
   * @returns 是否已找到并完成替换
   */
  replaceRowInTree(
    nodes: Row[],
    childrenField: string,
    prevRow: Row,
    nextRow: Row,
  ): boolean {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      if (node === prevRow) {
        nodes[i] = nextRow;
        return true;
      }
      const children = (node as Record<string, unknown>)[childrenField];
      if (isArray(children) && children.length > 0) {
        if (this.replaceRowInTree(children as Row[], childrenField, prevRow, nextRow)) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * 行级写时复制（CoW）后同步替换内部源数组、树节点、显示数组与渲染项中的行引用
   * @param rowKey 目标行主键
   * @param prevRow 替换前的行对象引用
   * @param nextRow 替换后的新行对象引用
   */
  replaceRowRef(rowKey: RowKey, prevRow: Row, nextRow: Row): void {
    if (prevRow === nextRow) return;
    const sourceRows = this.opts.getSourceRows();
    const srcIdx = this.sourceIndexMap.get(rowKey);
    if (srcIdx !== undefined && sourceRows[srcIdx] === prevRow) {
      sourceRows[srcIdx] = nextRow;
    } else if (this.opts.isTreeActive()) {
      const childrenField = this.opts.getTreeChildrenField();
      this.replaceRowInTree(sourceRows, childrenField, prevRow, nextRow);
      const lastTreeAllNodes = this.opts.getLastTreeAllNodes();
      const treeIdx = lastTreeAllNodes.indexOf(prevRow);
      if (treeIdx !== -1) {
        lastTreeAllNodes[treeIdx] = nextRow;
      }
    }
    const renderIdx = this.opts.getRenderIndex(rowKey);
    const renderedRows = this.opts.getRenderedRows();
    if (renderIdx !== undefined) {
      const renderEntries = this.opts.getRenderEntries();
      if (renderEntries) {
        const entry = renderEntries[renderIdx];
        if (entry && entry.kind === "data") {
          entry.row = nextRow;
          if (renderedRows[entry.dataIndex] === prevRow) {
            renderedRows[entry.dataIndex] = nextRow;
          }
        }
      } else if (renderedRows[renderIdx] === prevRow) {
        renderedRows[renderIdx] = nextRow;
      }
    }
    const displayRows = this.opts.getDisplayRows();
    if (renderedRows !== displayRows) {
      const dispIdx = displayRows.indexOf(prevRow);
      if (dispIdx !== -1) {
        displayRows[dispIdx] = nextRow;
      }
    }
  }

  /**
   * 以行级写时复制（CoW）方式写入多个字段，确保不修改外部传入的原始行对象
   * @param rowKey 目标行主键
   * @param currentRow 当前行对象
   * @param entries 待写入的 [字段路径, 新值] 列表
   * @returns 写时复制后的新行对象（entries 为空时原样返回 currentRow）
   */
  applyImmutableRowPatch(
    rowKey: RowKey,
    currentRow: Row,
    entries: ReadonlyArray<readonly [string, unknown]>,
  ): Row {
    if (entries.length === 0) return currentRow;
    if (!this.insertedKeys.has(rowKey) && !this.originalRowMap.has(rowKey)) {
      this.originalRowMap.set(rowKey, currentRow);
    }
    let nextRow = currentRow;
    for (let i = 0; i < entries.length; i++) {
      const [field, newValue] = entries[i]!;
      nextRow = setValueByPathImmutable(nextRow, field, newValue);
    }
    this.replaceRowRef(rowKey, currentRow, nextRow);
    return nextRow;
  }

  /**
   * 将非新增行登记到已修改行映射中
   * @param rowKey 目标行主键
   * @param row 修改后的最新行对象
   */
  markUpdated(rowKey: RowKey, row: Row): void {
    if (!this.insertedKeys.has(rowKey)) {
      this.updatedRowMap.set(rowKey, row);
    }
  }

  /**
   * 组合执行单字段原值记录、CoW 写回与已修改登记
   * @param rowKey 目标行主键
   * @param currentRow 当前行对象
   * @param field 字段路径
   * @param oldValue 修改前原值
   * @param newValue 修改后新值
   * @returns 写时复制后的新行对象
   */
  applyFieldPatch(
    rowKey: RowKey,
    currentRow: Row,
    field: string,
    oldValue: unknown,
    newValue: unknown,
  ): Row {
    this.recordOriginalField(rowKey, field, oldValue);
    const nextRow = this.applyImmutableRowPatch(rowKey, currentRow, [[field, newValue]]);
    this.markUpdated(rowKey, nextRow);
    return nextRow;
  }

  /**
   * 清空全部增删改脏追踪集合（用于 setData 全量重置数据源时）
   */
  clearTracking(): void {
    this.insertedKeys.clear();
    this.updatedRowMap.clear();
    this.originalRowMap.clear();
    this.originalFieldMap.clear();
    this.removedRows.length = 0;
  }

  /**
   * 判断指定行是否存在未提交的新增或修改变更
   * @param rowKey 目标行主键
   * @returns 该行是否处于脏状态
   */
  isRowDirty(rowKey: RowKey): boolean {
    return this.insertedKeys.has(rowKey) || this.updatedRowMap.has(rowKey);
  }

  /**
   * 获取所有处于新增或已修改状态的行主键列表（去重）
   * @returns 脏行主键数组
   */
  getChangedRowKeys(): RowKey[] {
    return [...new Set([...this.insertedKeys, ...this.updatedRowMap.keys()])];
  }

  /**
   * 按主键增量更新单行字段，同步脏追踪、校验重算、row-change 事件与渲染调度
   * @param rowKey 目标行主键
   * @param patch 待合并的局部字段补丁
   * @param source 变更来源（默认 "api"）
   */
  updateRow(rowKey: RowKey, patch: Partial<Row>, source: RowChangeSource = "api"): void {
    const renderIdx = this.opts.getRenderIndex(rowKey);
    const item = renderIdx !== undefined ? this.opts.getDataAtRenderIndex(renderIdx) : null;
    const srcIdx = item ? undefined : this.sourceIndexMap.get(rowKey);
    const sourceRows = this.opts.getSourceRows();
    const currentRow = item ? item.row : srcIdx !== undefined ? sourceRows[srcIdx] : undefined;
    if (!currentRow) return;
    const dataIndex = item ? item.dataIndex : (srcIdx ?? -1);

    const changes: FieldChange[] = [];
    const fieldUpdates: Array<[string, unknown]> = [];
    const entries = Object.entries(patch as Record<string, unknown>);
    for (let i = 0; i < entries.length; i++) {
      const [field, newValue] = entries[i]!;
      const oldValue = getValueByPath(currentRow, field);
      if (oldValue !== newValue) {
        this.recordOriginalField(rowKey, field, oldValue);
        fieldUpdates.push([field, newValue]);
        changes.push({ field, oldValue, newValue });
      }
    }
    if (changes.length === 0) return;

    const nextRow = this.applyImmutableRowPatch(rowKey, currentRow, fieldUpdates);
    this.markUpdated(rowKey, nextRow);
    if (renderIdx !== undefined) {
      this.opts.invalidateMeasuredRow(renderIdx, rowKey);
      this.opts.markRowDirty(rowKey);
    }
    this.opts.onDataMutated();
    this.opts.emitRowChange({ row: nextRow, rowKey, rowIndex: dataIndex, changes, source });
    if (item) {
      this.opts.revalidateRowIfNeeded(nextRow, dataIndex, rowKey);
    }
    this.opts.scheduleRender();
    this.opts.refreshStatusBar();
  }

  /**
   * 批量执行行级增删改事务，同步脏追踪、校验、选择态清理与模型重建
   * @param tx 事务载荷（支持 remove / update / add 组合）
   */
  applyTransaction(tx: GridDataTransaction<Row>): void {
    let changed = false;

    if (tx.remove && tx.remove.length > 0) {
      const removeSet = new Set<RowKey>(tx.remove);
      const removedKeys: RowKey[] = [];
      const nextSourceRows = this.opts.getSourceRows().filter((row, idx) => {
        const key = this.opts.getRowKey(row, idx);
        if (removeSet.has(key)) {
          if (!this.insertedKeys.has(key)) this.removedRows.push(row);
          this.insertedKeys.delete(key);
          this.updatedRowMap.delete(key);
          this.originalRowMap.delete(key);
          this.originalFieldMap.delete(key);
          removedKeys.push(key);
          changed = true;
          return false;
        }
        return true;
      });
      this.opts.setSourceRows(nextSourceRows);
      if (removedKeys.length > 0) {
        this.opts.onRowsRemoved(removedKeys);
      }
    }

    if (tx.update && tx.update.length > 0) {
      const sourceRows = this.opts.getSourceRows();
      const keyIndexMap = new Map<RowKey, number>();
      for (let i = 0; i < sourceRows.length; i++) {
        keyIndexMap.set(this.opts.getRowKey(sourceRows[i]!, i), i);
      }
      for (let i = 0; i < tx.update.length; i++) {
        const nextRow = tx.update[i]!;
        const key = this.opts.getRowKey(nextRow, i);
        const srcIdx = keyIndexMap.get(key);
        const target = srcIdx !== undefined ? sourceRows[srcIdx] : undefined;
        if (target && srcIdx !== undefined) {
          const nextEntries = Object.entries(nextRow as Record<string, unknown>);
          if (!this.insertedKeys.has(key)) {
            if (!this.originalRowMap.has(key)) {
              this.originalRowMap.set(key, target);
            }
            for (let j = 0; j < nextEntries.length; j++) {
              const [field, newValue] = nextEntries[j]!;
              const oldValue = (target as Record<string, unknown>)[field];
              if (oldValue !== newValue) {
                this.recordOriginalField(key, field, oldValue);
              }
            }
          }
          const mergedRow = {
            ...(target as Record<string, unknown>),
            ...(nextRow as Record<string, unknown>),
          } as Row;
          sourceRows[srcIdx] = mergedRow;
          this.markUpdated(key, mergedRow);
          const displayIdx = this.opts.getRenderIndex(key);
          this.opts.invalidateMeasuredRow(displayIdx, key);
          this.opts.markRowDirty(key);
          const item =
            displayIdx !== undefined ? this.opts.getDataAtRenderIndex(displayIdx) : null;
          if (item) {
            this.opts.revalidateRowIfNeeded(mergedRow, item.dataIndex, key);
          }
          changed = true;
        }
      }
    }

    if (tx.add && tx.add.length > 0) {
      const sourceRows = this.opts.getSourceRows();
      for (let i = 0; i < tx.add.length; i++) {
        const row = tx.add[i]!;
        const key = this.opts.getRowKey(row, sourceRows.length);
        this.insertedKeys.add(key);
        sourceRows.push(row);
      }
      changed = true;
    }

    if (changed) {
      this.opts.onTransactionCommitted();
    }
  }

  /**
   * 批量追加新行并纳入新增脏追踪（applyTransaction({ add }) 的便捷封装）
   * @param rows 待追加的行数据列表
   */
  insertRows(rows: Row[]): void {
    if (rows.length === 0) return;
    this.applyTransaction({ add: rows });
  }

  /**
   * 按主键批量删除行并同步清理脏追踪与关联状态（applyTransaction({ remove }) 的便捷封装）
   * @param rowKeys 待删除的行主键列表
   */
  removeRows(rowKeys: RowKey[]): void {
    if (rowKeys.length === 0) return;
    this.applyTransaction({ remove: rowKeys });
  }

  /**
   * 获取当前自上次 setData 以来累积的新增、修改与删除记录集快照
   * @returns 包含 insertRecords / updateRecords / removeRecords 的记录集对象
   */
  getRecordset(): GridRecordset<Row> {
    const insertRecords: Row[] = [];
    const sourceRows = this.opts.getSourceRows();
    for (let i = 0; i < sourceRows.length; i++) {
      const row = sourceRows[i]!;
      if (this.insertedKeys.has(this.opts.getRowKey(row, i))) {
        insertRecords.push(row);
      }
    }
    return {
      insertRecords,
      updateRecords: [...this.updatedRowMap.values()],
      removeRecords: [...this.removedRows],
    };
  }

  /**
   * 将指定行（或全部已修改行）回滚至首次编辑前的原始快照，并同步行高缓存、校验与渲染
   * @param rowKeys 可选目标行主键列表；省略或为空时回滚全部已修改行并清空历史栈
   */
  revertData(rowKeys?: RowKey[]): void {
    const targets =
      rowKeys && rowKeys.length > 0
        ? rowKeys
        : [...new Set([...this.originalRowMap.keys(), ...this.originalFieldMap.keys()])];
    const invalidatedKeys: RowKey[] = [];
    const sourceRows = this.opts.getSourceRows();

    for (let i = 0; i < targets.length; i++) {
      const rowKey = targets[i]!;
      const origRow = this.originalRowMap.get(rowKey);
      const renderIdx = this.opts.getRenderIndex(rowKey);
      const item = renderIdx !== undefined ? this.opts.getDataAtRenderIndex(renderIdx) : null;
      const srcIdx = item ? undefined : this.sourceIndexMap.get(rowKey);
      const currentRow = item ? item.row : srcIdx !== undefined ? sourceRows[srcIdx] : undefined;
      if (origRow && currentRow) {
        this.replaceRowRef(rowKey, currentRow, origRow);
        if (this.opts.invalidateRevertedRowHeight(renderIdx, rowKey)) {
          invalidatedKeys.push(rowKey);
        }
        if (renderIdx !== undefined) {
          this.opts.markRowDirty(rowKey);
        }
        if (item) {
          this.opts.revalidateRowIfNeeded(origRow, item.dataIndex, rowKey);
        }
      }
      this.originalRowMap.delete(rowKey);
      this.originalFieldMap.delete(rowKey);
      this.updatedRowMap.delete(rowKey);
    }

    if (invalidatedKeys.length > 0) {
      this.opts.clearMinHeights(invalidatedKeys);
    }
    if (!rowKeys || rowKeys.length === 0) {
      this.updatedRowMap.clear();
      this.originalRowMap.clear();
      this.originalFieldMap.clear();
      this.opts.onFullRevert();
    }
    this.opts.onDataMutated();
    this.opts.renderSync();
    this.opts.refreshStatusBar();
  }
}
