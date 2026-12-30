import { getValueByPath, inheritAutoRowKey, isArray, isObject, setValueByPathImmutable } from "../core";
import type { FieldChange, HistoryPathAnchor, RowChangeSource, RowKey } from "../core";
import type { RenderEntry } from "./RowPool";

/** 同批次源数组主键到下标的惰性缓存，避免多列筛选路径映射与锚点定位出现平方级线性扫描 */
export type SourceArrayKeyIndexCache = WeakMap<readonly unknown[], Map<RowKey, number>>;

/** 长度前缀编码主键（区分 number/string 且免疫 `:` / `|` 等分隔符碰撞） */
function encodeRowKeyPart(key: RowKey): string {
  const str = String(key);
  return `${key === str ? "s" : "n"}${str.length}:${str}`;
}

/** 从源数组缓存获取或惰性构建 rowKey -> 首个下标映射（O(1) 复用） */
function getOrBuildSourceArrayKeyMap<Row>(
  arr: readonly unknown[],
  getRowKey: (row: Row, index: number) => RowKey,
  cache: SourceArrayKeyIndexCache,
): Map<RowKey, number> {
  let keyMap = cache.get(arr);
  if (!keyMap) {
    keyMap = new Map<RowKey, number>();
    for (let j = 0; j < arr.length; j++) {
      const candidate = arr[j];
      if (isObject(candidate)) {
        const candidateKey = getRowKey(candidate as Row, j);
        if (!keyMap.has(candidateKey)) {
          keyMap.set(candidateKey, j);
        }
      }
    }
    cache.set(arr, keyMap);
  }
  return keyMap;
}

/** 构建带锚点且无分隔符碰撞的嵌套字段规范键 */
function buildAnchoredFieldKey(
  anchors: ReadonlyArray<{ segmentIndex: number; nodeKey: RowKey }>,
  field: string,
): string {
  const segments = field.split(".");
  let anchorPos = 0;
  let out = "";
  for (let i = 0; i < segments.length; i++) {
    const anchor = anchorPos < anchors.length ? anchors[anchorPos] : undefined;
    if (anchor && anchor.segmentIndex === i) {
      out += `#${i}:${encodeRowKeyPart(anchor.nodeKey)}/`;
      anchorPos++;
    } else {
      const seg = segments[i]!;
      out += `.${seg.length}:${seg}/`;
    }
  }
  return out;
}

/**
 * 判断字段路径是否整体替换 children 数组或某个树节点对象（如 `children` / `children.0` / `children.0.children`）
 */
function isWholeTreeNodeOrChildrenPath(field: string, childrenField: string): boolean {
  if (!childrenField) return false;
  if (field === childrenField) return true;
  if (!field.startsWith(`${childrenField}.`)) return false;
  const segments = field.split(".");
  for (let i = 0; i < segments.length; i += 2) {
    if (segments[i] !== childrenField) return false;
    if (i + 1 >= segments.length) return true;
    if (!/^\d+$/.test(segments[i + 1]!)) return false;
    if (i + 2 === segments.length) return true;
  }
  return false;
}

/**
 * 合成主键变更条目列表：合并连续链（`A -> B`, `B -> C` => `A -> C`），剔除恒等环（`A -> B -> A`），
 * 保留并发互换（`1 <-> 2`）与有效终点，返回可直接用于迁移与回调派发的 disjoint/permutation 集合。
 */
function composeRekeyEntries<Row>(
  entries: ReadonlyArray<GridRowRekeyEntry>,
  finalNodeMap: ReadonlyMap<RowKey, Row>,
): {
  rekeyedBatch: GridRowRekeyBatchEntry<Row>[];
  rekeyed: GridRowRekeyEntry[];
  rekeyedPrevKeys: Set<RowKey>;
  rekeyedNextKeys: Set<RowKey>;
  composedMap: Map<RowKey, RowKey>;
} {
  const composedMap = new Map<RowKey, RowKey>();
  const rekeyedBatch: GridRowRekeyBatchEntry<Row>[] = [];
  const rekeyed: GridRowRekeyEntry[] = [];
  const rekeyedPrevKeys = new Set<RowKey>();
  const rekeyedNextKeys = new Set<RowKey>();
  if (entries.length === 0) {
    return { rekeyedBatch, rekeyed, rekeyedPrevKeys, rekeyedNextKeys, composedMap };
  }

  const nextByPrev = new Map<RowKey, RowKey>();
  for (let i = 0; i < entries.length; i++) {
    const { prevKey, nextKey } = entries[i]!;
    if (prevKey !== nextKey) {
      nextByPrev.set(prevKey, nextKey);
    }
  }

  const consumedIntermediates = new Set<RowKey>();
  for (const [startPrev, firstNext] of nextByPrev) {
    if (consumedIntermediates.has(startPrev)) continue;
    let cur = firstNext;
    const visited = new Set<RowKey>([startPrev]);
    while (!finalNodeMap.has(cur)) {
      const hopped = nextByPrev.get(cur);
      if (hopped === undefined) break;
      consumedIntermediates.add(cur);
      if (visited.has(hopped)) {
        cur = hopped;
        break;
      }
      visited.add(cur);
      cur = hopped;
    }
    if (cur === startPrev) continue;
    const finalRow = finalNodeMap.get(cur);
    if (finalRow === undefined) continue;
    if (rekeyedPrevKeys.has(startPrev) || rekeyedNextKeys.has(cur)) continue;
    rekeyedBatch.push({ prevKey: startPrev, nextKey: cur, nextRow: finalRow });
    rekeyed.push({ prevKey: startPrev, nextKey: cur });
    rekeyedPrevKeys.add(startPrev);
    rekeyedNextKeys.add(cur);
    composedMap.set(startPrev, cur);
  }

  return { rekeyedBatch, rekeyed, rekeyedPrevKeys, rekeyedNextKeys, composedMap };
}

/**
 * 将展示行（可能经过 FilterModel 浅拷贝筛选）上的点路径逐层按主键映射回源行点路径。
 * 若任意数组层级因筛选发生下标偏移且无法在源数组中找到对应主键，则返回 null 表示拒绝写入。
 * @param viewRow 展示层行对象
 * @param sourceRow 源数据层行对象
 * @param field 原始列字段点路径
 * @param getRowKey 行/子节点主键提取函数
 * @param sourceKeyIndexCache 可选批次级源数组主键下标缓存
 * @returns 映射后的源数据点路径；不可映射时返回 null
 */
export function mapDisplayPathToSourcePath<Row>(
  viewRow: Row,
  sourceRow: Row,
  field: string,
  getRowKey: (row: Row, index: number) => RowKey,
  sourceKeyIndexCache?: SourceArrayKeyIndexCache,
): string | null {
  if (!field.includes(".") || viewRow === sourceRow) return field;
  const segments = field.split(".");
  let mapped: string[] | null = null;
  let viewCur: unknown = viewRow;
  let sourceCur: unknown = sourceRow;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (isArray(viewCur) && isArray(sourceCur)) {
      if (viewCur !== sourceCur && /^\d+$/.test(seg)) {
        const viewIdx = Number(seg);
        if (viewIdx < 0 || viewIdx >= viewCur.length) return null;
        const viewChild = viewCur[viewIdx];
        if (!isObject(viewChild)) return null;
        let sourceIdx = -1;
        if (viewIdx < sourceCur.length && sourceCur[viewIdx] === viewChild) {
          sourceIdx = viewIdx;
        } else {
          const targetKey = getRowKey(viewChild as Row, viewIdx);
          if (sourceKeyIndexCache) {
            sourceIdx =
              getOrBuildSourceArrayKeyMap(sourceCur, getRowKey, sourceKeyIndexCache).get(
                targetKey,
              ) ?? -1;
          } else {
            for (let j = 0; j < sourceCur.length; j++) {
              const candidate = sourceCur[j];
              if (candidate === viewChild) {
                sourceIdx = j;
                break;
              }
              if (isObject(candidate) && getRowKey(candidate as Row, j) === targetKey) {
                sourceIdx = j;
                break;
              }
            }
          }
        }
        if (sourceIdx === -1) return null;
        if (sourceIdx !== viewIdx) {
          if (!mapped) mapped = segments.slice();
          mapped[i] = String(sourceIdx);
        }
        viewCur = viewChild;
        sourceCur = sourceCur[sourceIdx];
        continue;
      }
      const idx = Number(seg);
      viewCur = /^\d+$/.test(seg) ? viewCur[idx] : undefined;
      sourceCur = /^\d+$/.test(seg) ? sourceCur[idx] : undefined;
      continue;
    }
    if (isObject(viewCur) && isObject(sourceCur)) {
      viewCur = (viewCur as Record<string, unknown>)[seg];
      sourceCur = (sourceCur as Record<string, unknown>)[seg];
      continue;
    }
    break;
  }

  return mapped ? mapped.join(".") : field;
}

/**
 * 仅从根部连续匹配的 `(childrenField, 数字下标)` 树形层级提取变更前后主键锚点，
 * 避免误将普通嵌套对象字段（如 `meta.children.0.name`）当作树节点路径。
 * @param baseRow 变更前的源行对象
 * @param nextRow 变更后的行对象
 * @param field 源行上的点路径
 * @param childrenField 树形子节点数组字段名
 * @param getRowKey 节点主键提取函数
 */
export function extractTreePathAnchors<Row>(
  baseRow: Row,
  nextRow: Row,
  field: string,
  childrenField: string,
  getRowKey: (row: Row, index: number) => RowKey,
): HistoryPathAnchor[] | undefined {
  if (!childrenField || !field.startsWith(`${childrenField}.`)) return undefined;
  const segments = field.split(".");
  let baseCur: unknown = baseRow;
  let nextCur: unknown = nextRow;
  let anchors: HistoryPathAnchor[] | undefined;

  for (let i = 0; i + 1 < segments.length; i += 2) {
    if (segments[i] !== childrenField) break;
    const idxSeg = segments[i + 1]!;
    if (!/^\d+$/.test(idxSeg) || !isObject(baseCur)) break;
    const arr = (baseCur as Record<string, unknown>)[childrenField];
    const nextArr = isObject(nextCur)
      ? (nextCur as Record<string, unknown>)[childrenField]
      : undefined;
    if (!isArray(arr)) break;
    const idx = Number(idxSeg);
    if (idx < 0 || idx >= arr.length) break;
    const beforeItem = arr[idx];
    const afterItem = isArray(nextArr) && idx < nextArr.length ? nextArr[idx] : undefined;
    if (!isObject(beforeItem)) break;
    const beforeKey = getRowKey(beforeItem as Row, idx);
    const afterKey = isObject(afterItem) ? getRowKey(afterItem as Row, idx) : beforeKey;
    if (!anchors) anchors = [];
    anchors.push({ segmentIndex: i + 1, beforeKey, afterKey });
    baseCur = beforeItem;
    nextCur = afterItem;
  }

  return anchors;
}

/**
 * 按主键锚点在当前行对象上定位树形嵌套点路径（直查原下标快路径 + 可选批次缓存 O(1) 查找）；
 * 任一锚点节点不存在时返回 null，严禁回退旧下标。
 * @param row 当前源行对象
 * @param field 原始记录的点路径
 * @param anchors 目标位置的主键锚点列表
 * @param getRowKey 节点主键提取函数
 * @param sourceKeyIndexCache 可选批次级源数组主键下标缓存
 */
export function locateAnchoredTreePath<Row>(
  row: Row,
  field: string,
  anchors: ReadonlyArray<{ segmentIndex: number; nodeKey: RowKey }>,
  getRowKey: (row: Row, index: number) => RowKey,
  sourceKeyIndexCache?: SourceArrayKeyIndexCache,
): string | null {
  if (anchors.length === 0) return field;
  const segments = field.split(".");
  let mapped: string[] | null = null;
  let anchorPos = 0;
  let cur: unknown = row;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const anchor = anchorPos < anchors.length ? anchors[anchorPos] : undefined;
    if (anchor && anchor.segmentIndex === i) {
      if (!isArray(cur)) return null;
      let foundIdx = -1;
      if (/^\d+$/.test(seg)) {
        const directIdx = Number(seg);
        if (directIdx >= 0 && directIdx < cur.length) {
          const directItem = cur[directIdx];
          if (isObject(directItem) && getRowKey(directItem as Row, directIdx) === anchor.nodeKey) {
            foundIdx = directIdx;
          }
        }
      }
      if (foundIdx === -1) {
        if (sourceKeyIndexCache) {
          foundIdx =
            getOrBuildSourceArrayKeyMap(cur, getRowKey, sourceKeyIndexCache).get(anchor.nodeKey) ??
            -1;
        } else {
          for (let j = 0; j < cur.length; j++) {
            const candidate = cur[j];
            if (isObject(candidate) && getRowKey(candidate as Row, j) === anchor.nodeKey) {
              foundIdx = j;
              break;
            }
          }
        }
      }
      if (foundIdx === -1) return null;
      if (String(foundIdx) !== seg) {
        if (!mapped) mapped = segments.slice();
        mapped[i] = String(foundIdx);
      }
      cur = cur[foundIdx];
      anchorPos++;
      continue;
    }
    if (isArray(cur)) {
      if (!/^\d+$/.test(seg)) return null;
      const idx = Number(seg);
      if (idx < 0 || idx >= cur.length) return null;
      cur = cur[idx];
      continue;
    }
    if (isObject(cur)) {
      cur = (cur as Record<string, unknown>)[seg];
      continue;
    }
    return null;
  }

  return anchorPos === anchors.length ? (mapped ? mapped.join(".") : field) : null;
}

/** 渲染槽位中对应的数据行描述 */
export interface GridDataRenderItem<Row> {
  row: Row;
  rowKey: RowKey;
  dataIndex: number;
}

/** 行级写时复制补丁应用结果 */
export interface GridRowPatchResult<Row> {
  row: Row;
  rowKey: RowKey;
  prevKey: RowKey;
  rejected?: boolean;
  aborted?: boolean;
  structureChanged?: boolean;
}

/** 行主键变更映射条目 */
export interface GridRowRekeyEntry {
  prevKey: RowKey;
  nextKey: RowKey;
}

/** 批量行主键变更映射条目（含变更后最新行对象） */
export interface GridRowRekeyBatchEntry<Row> extends GridRowRekeyEntry {
  nextRow: Row;
}

/** 树形结构批次单行补丁入参 */
export interface GridTreeStructurePatch {
  prevKey: RowKey;
  fieldUpdates: ReadonlyArray<readonly [string, unknown]>;
}

/** 树形结构批次单行应用结果 */
export interface GridTreeStructurePatchResult<Row> {
  index: number;
  prevKey: RowKey;
  nextKey: RowKey;
  row: Row;
  applied: boolean;
}

/** 树形结构批次原子提交结果 */
export interface GridTreeStructureBatchResult<Row> {
  results: GridTreeStructurePatchResult<Row>[];
  rekeyed: GridRowRekeyEntry[];
  aborted?: boolean;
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
  /** 当前是否配置了行校验规则（用于无校验器时跳过额外后代对比扫描） */
  hasValidator?: () => boolean;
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
  /** 单行更新导致主键发生变化（如草稿行原地回填真实 ID）时重建索引并刷新视图 */
  onRowKeyChanged?: (oldKey: RowKey, newKey: RowKey) => void;
  /** 批量主键变更完成后统一迁移选区、历史并重建索引与渲染 */
  onBatchRowKeysChanged?: (pairs: readonly GridRowRekeyEntry[]) => void;
  /** 局部回滚完成后通知清理关联历史记录与主键迁移 */
  onRowsReverted?: (
    revertedKeys: readonly RowKey[],
    rekeyed: readonly GridRowRekeyEntry[],
  ) => void;
  /** 全量 revertData 时清空撤销重做栈、通知历史变更、主键迁移并标记全行脏 */
  onFullRevert: (rekeyed: readonly GridRowRekeyEntry[]) => void;
}

/** 树节点同级容器数组包装盒（用于 CoW 写时复制时 O(1) 同步所有兄弟节点引用） */
interface TreeArrayBox<Row> {
  arr: Row[];
}

/** 树节点在源树中的位置信息 */
interface SourceTreeLoc<Row> {
  box: TreeArrayBox<Row>;
  index: number;
  parentKey: RowKey | undefined;
}

/** 工作副本树节点位置信息（持直接父位置指针与初始主键，隔离父行改键、链式改键与跨分支暂态冲突） */
interface WorkingTreeLoc<Row> {
  box: TreeArrayBox<Row>;
  index: number;
  parentLoc: WorkingTreeLoc<Row> | null;
  originKey: RowKey;
}

/**
 * 表格数据变更与脏追踪存储模块
 * 封装源数据主键索引、行级写时复制（CoW）同步、增删改脏追踪集合、增量事务及数据回滚逻辑
 */
export class GridDataStore<Row> {
  private readonly opts: GridDataStoreOptions<Row>;
  private readonly sourceIndexMap = new Map<RowKey, number>();
  private sourceTreeLocMap: Map<RowKey, SourceTreeLoc<Row>> | null = null;
  private lastTreeAllNodesRef: Row[] | null = null;
  private lastTreeAllNodesIndexMap: Map<Row, number> | null = null;
  private lastTreeAllNodesKeyMap: Map<RowKey, number> | null = null;
  private displayRowsRef: Row[] | null = null;
  private displayRowsIndexMap: Map<Row, number> | null = null;
  private displayRowsKeyMap: Map<RowKey, number> | null = null;
  private pendingTreeStructureDirty = false;
  private ownedChildArrays = new WeakSet<Row[]>();
  private ownedViewChildArrays = new WeakSet<Row[]>();
  private viewChildrenIndexMaps = new WeakMap<Row[], Map<Row, number>>();
  private replacedSubtreeNodes = new WeakSet<object>();
  private dataGeneration = 0;
  private editSeq = 0;
  private readonly insertedKeys = new Set<RowKey>();
  private readonly updatedRowMap = new Map<RowKey, Row>();
  private readonly originalRowMap = new Map<RowKey, Row>();
  private readonly originalRowSeq = new Map<RowKey, number>();
  private readonly originalFieldMap = new Map<RowKey, Map<string, unknown>>();
  private readonly anchoredOriginalFields = new Map<
    RowKey,
    Map<
      string,
      {
        field: string;
        anchors: Array<{ segmentIndex: number; nodeKey: RowKey }>;
        oldValue: unknown;
        seq: number;
      }
    >
  >();
  /** 反向索引：被嵌套路径锚点引用的子节点主键 -> 所属父行主键集合（仅存在嵌套编辑时有条目） */
  private readonly anchorChildToParents = new Map<RowKey, Set<RowKey>>();
  private readonly removedRows: Row[] = [];
  private readonly removedKeySet = new Set<RowKey>();

  /**
   * 构造表格数据变更与脏追踪存储实例
   * @param options 与渲染器交互的读写与副作用回调集合
   */
  constructor(options: GridDataStoreOptions<Row>) {
    this.opts = options;
  }

  /** 获取当前数据源代际号，用于调用方检测回调内是否发生了 setData 换源 */
  getDataGeneration(): number {
    return this.dataGeneration;
  }

  private linkParentAnchors(
    parentKey: RowKey,
    anchors: ReadonlyArray<{ nodeKey: RowKey }>,
  ): void {
    for (let i = 0; i < anchors.length; i++) {
      const childKey = anchors[i]!.nodeKey;
      let parents = this.anchorChildToParents.get(childKey);
      if (!parents) {
        parents = new Set<RowKey>();
        this.anchorChildToParents.set(childKey, parents);
      }
      parents.add(parentKey);
    }
  }

  private unlinkParentAnchors(
    parentKey: RowKey,
    anchoredMap: ReadonlyMap<string, { anchors: ReadonlyArray<{ nodeKey: RowKey }> }>,
  ): void {
    for (const entry of anchoredMap.values()) {
      for (let i = 0; i < entry.anchors.length; i++) {
        const childKey = entry.anchors[i]!.nodeKey;
        const parents = this.anchorChildToParents.get(childKey);
        if (parents && parents.delete(parentKey) && parents.size === 0) {
          this.anchorChildToParents.delete(childKey);
        }
      }
    }
  }

  private removeAnchoredParent(parentKey: RowKey): void {
    const anchoredMap = this.anchoredOriginalFields.get(parentKey);
    if (!anchoredMap) return;
    this.unlinkParentAnchors(parentKey, anchoredMap);
    this.anchoredOriginalFields.delete(parentKey);
  }

  private migrateAnchoredEntriesByKeyMap(rekeyMap: ReadonlyMap<RowKey, RowKey>): void {
    if (this.anchorChildToParents.size === 0 || rekeyMap.size === 0) return;
    const affectedParents = new Set<RowKey>();
    for (const prevKey of rekeyMap.keys()) {
      const parents = this.anchorChildToParents.get(prevKey);
      if (parents) {
        for (const parentKey of parents) {
          affectedParents.add(parentKey);
        }
      }
    }
    if (affectedParents.size === 0) return;
    for (const parentKey of affectedParents) {
      const anchoredMap = this.anchoredOriginalFields.get(parentKey);
      if (!anchoredMap) continue;
      this.unlinkParentAnchors(parentKey, anchoredMap);
      const nextMap = new Map<
        string,
        {
          field: string;
          anchors: Array<{ segmentIndex: number; nodeKey: RowKey }>;
          oldValue: unknown;
          seq: number;
        }
      >();
      for (const [canonKey, entry] of anchoredMap) {
        let changed = false;
        for (let j = 0; j < entry.anchors.length; j++) {
          const anchor = entry.anchors[j]!;
          const mapped = rekeyMap.get(anchor.nodeKey);
          if (mapped !== undefined && mapped !== anchor.nodeKey) {
            anchor.nodeKey = mapped;
            changed = true;
          }
        }
        const nextCanonKey = changed ? buildAnchoredFieldKey(entry.anchors, entry.field) : canonKey;
        if (!nextMap.has(nextCanonKey)) {
          nextMap.set(nextCanonKey, entry);
        }
        this.linkParentAnchors(parentKey, entry.anchors);
      }
      this.anchoredOriginalFields.set(parentKey, nextMap);
    }
  }

  /**
   * 记录非新增行某字段首次被修改前的原始值；树形嵌套路径同步记录节点主键锚点以防兄弟行删改后下标漂移
   * @param rowKey 目标行主键
   * @param field 字段路径
   * @param oldValue 修改前的原始值
   * @param baseRow 变更前的源行对象（用于提取节点主键锚点）
   * @param afterRow 变更后的行对象（传入时以新主键作为活跃锚点，适用于非延后改键路径）
   * @param precomputedAnchors 调用方已提取的主键锚点（传入时避免重复遍历路径）
   */
  recordOriginalField(
    rowKey: RowKey,
    field: string,
    oldValue: unknown,
    baseRow?: Row,
    afterRow?: Row,
    precomputedAnchors?: ReadonlyArray<HistoryPathAnchor>,
  ): void {
    if (this.insertedKeys.has(rowKey)) return;
    let origMap = this.originalFieldMap.get(rowKey);
    if (!origMap) {
      origMap = new Map<string, unknown>();
      this.originalFieldMap.set(rowKey, origMap);
    }
    if (!origMap.has(field)) {
      origMap.set(field, oldValue);
    }
    if (!this.opts.isTreeActive()) return;
    const childrenField = this.opts.getTreeChildrenField();
    if (!childrenField || !field.startsWith(`${childrenField}.`)) return;
    let rawAnchors = precomputedAnchors;
    if (!rawAnchors) {
      const anchorBase = baseRow ?? this.getRowByKey(rowKey)?.row;
      if (!anchorBase) return;
      rawAnchors = extractTreePathAnchors(
        anchorBase,
        afterRow ?? anchorBase,
        field,
        childrenField,
        this.opts.getRowKey,
      );
    }
    if (!rawAnchors || rawAnchors.length === 0) return;
    const nodeAnchors = rawAnchors.map((a) => ({
      segmentIndex: a.segmentIndex,
      nodeKey: afterRow ? a.afterKey : a.beforeKey,
    }));
    const canonicalKey = buildAnchoredFieldKey(nodeAnchors, field);
    let anchoredMap = this.anchoredOriginalFields.get(rowKey);
    if (!anchoredMap) {
      anchoredMap = new Map();
      this.anchoredOriginalFields.set(rowKey, anchoredMap);
    }
    if (!anchoredMap.has(canonicalKey)) {
      anchoredMap.set(canonicalKey, {
        field,
        anchors: nodeAnchors,
        oldValue,
        seq: ++this.editSeq,
      });
      this.linkParentAnchors(rowKey, nodeAnchors);
    }
  }

  /**
   * 按当前源数据数组顺序重建 rowKey -> 源数组下标的 O(1) 映射表，并失效树形位置缓存
   */
  rebuildSourceIndexMap(): void {
    this.sourceIndexMap.clear();
    this.sourceTreeLocMap = null;
    this.lastTreeAllNodesRef = null;
    this.lastTreeAllNodesIndexMap = null;
    this.lastTreeAllNodesKeyMap = null;
    this.displayRowsRef = null;
    this.displayRowsIndexMap = null;
    this.displayRowsKeyMap = null;
    this.ownedViewChildArrays = new WeakSet<Row[]>();
    this.viewChildrenIndexMaps = new WeakMap<Row[], Map<Row, number>>();
    this.pendingTreeStructureDirty = false;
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
   * 递归遍历完整源树收集所有节点的共享容器盒、下标与父节点主键
   * @param nodes 当前层级树节点数组
   * @param childrenField 子节点数组字段名
   * @param out 输出位置映射表
   * @param parentKey 当前层级的父节点主键（根节点层为 undefined）
   */
  private collectSourceTreeLocs(
    nodes: Row[],
    childrenField: string,
    out: Map<RowKey, SourceTreeLoc<Row>>,
    parentKey?: RowKey,
  ): void {
    const box: TreeArrayBox<Row> = { arr: nodes };
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const key = this.opts.getRowKey(node, i);
      out.set(key, { box, index: i, parentKey });
      const children = (node as Record<string, unknown>)[childrenField];
      if (isArray(children) && children.length > 0) {
        this.collectSourceTreeLocs(children as Row[], childrenField, out, key);
      }
    }
  }

  /**
   * 按需构建并缓存完整源树主键位置索引（同批查询与写回均为 O(1)）
   * @returns rowKey -> SourceTreeLoc 映射表
   */
  private ensureSourceTreeLocMap(): Map<RowKey, SourceTreeLoc<Row>> {
    if (!this.sourceTreeLocMap) {
      const map = new Map<RowKey, SourceTreeLoc<Row>>();
      this.collectSourceTreeLocs(this.opts.getSourceRows(), this.opts.getTreeChildrenField(), map);
      this.sourceTreeLocMap = map;
    }
    return this.sourceTreeLocMap;
  }

  /**
   * 写时复制（CoW）确保目标树节点所在的容器数组为内部自有数组，避免污染调用方传入的外部数组或在冻结数组上抛错。
   * 首次分离时同步更新共享 box（同级兄弟节点 O(1) 复用，零 getRowKey 开销）并沿祖先路径向上浅拷贝。
   * @param loc 目标树节点位置信息
   * @param childrenField 子节点数组字段名
   */
  private ensureOwnedTreeArray(loc: SourceTreeLoc<Row>, childrenField: string): void {
    if (loc.box.arr === this.opts.getSourceRows() || this.ownedChildArrays.has(loc.box.arr)) {
      return;
    }
    const cloned = loc.box.arr.slice();
    this.ownedChildArrays.add(cloned);
    loc.box.arr = cloned;

    if (loc.parentKey === undefined) return;
    const parentLoc = this.sourceTreeLocMap?.get(loc.parentKey);
    if (!parentLoc) return;
    this.ensureOwnedTreeArray(parentLoc, childrenField);
    const oldParent = parentLoc.box.arr[parentLoc.index]!;
    const newParent = {
      ...(oldParent as Record<string, unknown>),
      [childrenField]: cloned,
    } as Row;
    inheritAutoRowKey(oldParent, newParent);
    if (this.replacedSubtreeNodes.has(oldParent as unknown as object)) {
      this.replacedSubtreeNodes.add(newParent as unknown as object);
    }
    parentLoc.box.arr[parentLoc.index] = newParent;
    if (this.updatedRowMap.has(loc.parentKey)) {
      this.updatedRowMap.set(loc.parentKey, newParent);
    }
    this.syncViewRowRef(loc.parentKey, oldParent, newParent, true, childrenField);
  }

  /**
   * 按主键查询当前行对象及数据下标（树形模式始终返回完整源树节点，避免命中筛选浅拷贝副本）
   * @param rowKey 目标行主键
   * @returns 命中的行数据条目，不存在时返回 null
   */
  getRowByKey(rowKey: RowKey): GridDataRenderItem<Row> | null {
    if (this.opts.isTreeActive()) {
      const loc = this.ensureSourceTreeLocMap().get(rowKey);
      if (loc) {
        const row = loc.box.arr[loc.index];
        if (row !== undefined) {
          const renderIdx = this.opts.getRenderIndex(rowKey);
          const renderItem =
            renderIdx !== undefined ? this.opts.getDataAtRenderIndex(renderIdx) : null;
          return { row, rowKey, dataIndex: renderItem ? renderItem.dataIndex : loc.index };
        }
      }
      return null;
    }
    const renderIdx = this.opts.getRenderIndex(rowKey);
    if (renderIdx !== undefined) {
      const item = this.opts.getDataAtRenderIndex(renderIdx);
      if (item) return item;
    }
    const srcIdx = this.sourceIndexMap.get(rowKey);
    if (srcIdx !== undefined) {
      const row = this.opts.getSourceRows()[srcIdx];
      if (row !== undefined) {
        return { row, rowKey, dataIndex: srcIdx };
      }
    }
    return null;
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
   * 同步替换视图层（renderEntries / renderedRows / lastTreeAllNodes / displayRows）中的行引用
   * @param rowKey 目标行主键
   * @param prevRow 替换前的行对象引用
   * @param nextRow 替换后的新行对象引用
   * @param isTree 是否处于树形模式
   * @param childrenField 子节点数组字段名
   * @returns 视图层替换前后的行对象引用
   */
  private syncViewRowRef(
    rowKey: RowKey,
    prevRow: Row,
    nextRow: Row,
    isTree: boolean,
    childrenField: string,
  ): { matchedViewRow: Row; viewNextRow: Row } {
    const buildViewNextRow = (viewRow: Row): Row => {
      if (!isTree || viewRow === prevRow) return nextRow;
      const viewRec = viewRow as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(viewRec, childrenField)) {
        const merged = {
          ...(nextRow as Record<string, unknown>),
          [childrenField]: viewRec[childrenField],
        } as Row;
        inheritAutoRowKey(nextRow, merged);
        return merged;
      }
      return nextRow;
    };

    const renderIdx = this.opts.getRenderIndex(rowKey);
    const renderEntries = this.opts.getRenderEntries();
    const renderedRows = this.opts.getRenderedRows();
    let matchedViewRow: Row = prevRow;
    let viewNextRow: Row = nextRow;
    let updatedRenderedRows = false;

    if (renderIdx !== undefined) {
      if (renderEntries) {
        const entry = renderEntries[renderIdx];
        if (entry && entry.kind === "data") {
          matchedViewRow = entry.row;
          viewNextRow = buildViewNextRow(matchedViewRow);
          entry.row = viewNextRow;
          if (renderedRows[entry.dataIndex] === matchedViewRow) {
            renderedRows[entry.dataIndex] = viewNextRow;
            updatedRenderedRows = true;
          }
        }
      } else {
        const curRendered = renderedRows[renderIdx];
        if (curRendered !== undefined && (isTree || curRendered === prevRow)) {
          matchedViewRow = curRendered;
          viewNextRow = buildViewNextRow(matchedViewRow);
          renderedRows[renderIdx] = viewNextRow;
          updatedRenderedRows = true;
        }
      }
    }

    if (!updatedRenderedRows && renderEntries !== null) {
      let rendIdx = renderedRows.indexOf(matchedViewRow);
      if (rendIdx === -1) {
        for (let i = 0; i < renderedRows.length; i++) {
          if (this.opts.getRowKey(renderedRows[i]!, i) === rowKey) {
            rendIdx = i;
            break;
          }
        }
      }
      if (rendIdx !== -1) {
        matchedViewRow = renderedRows[rendIdx]!;
        viewNextRow = buildViewNextRow(matchedViewRow);
        renderedRows[rendIdx] = viewNextRow;
        updatedRenderedRows = true;
      }
    }

    if (isTree) {
      const lastTreeAllNodes = this.opts.getLastTreeAllNodes();
      if (this.lastTreeAllNodesRef !== lastTreeAllNodes || !this.lastTreeAllNodesIndexMap) {
        const indexMap = new Map<Row, number>();
        for (let i = 0; i < lastTreeAllNodes.length; i++) {
          indexMap.set(lastTreeAllNodes[i]!, i);
        }
        this.lastTreeAllNodesRef = lastTreeAllNodes;
        this.lastTreeAllNodesIndexMap = indexMap;
      }
      const treeIdx = this.lastTreeAllNodesIndexMap.get(matchedViewRow);
      if (treeIdx !== undefined) {
        lastTreeAllNodes[treeIdx] = viewNextRow;
        this.lastTreeAllNodesIndexMap.delete(matchedViewRow);
        this.lastTreeAllNodesIndexMap.set(viewNextRow, treeIdx);
      }
    }

    const displayRows = this.opts.getDisplayRows();
    if (renderedRows !== displayRows) {
      if (this.displayRowsRef !== displayRows || !this.displayRowsIndexMap) {
        const indexMap = new Map<Row, number>();
        for (let i = 0; i < displayRows.length; i++) {
          indexMap.set(displayRows[i]!, i);
        }
        this.displayRowsRef = displayRows;
        this.displayRowsIndexMap = indexMap;
      }
      let dispIdx = this.displayRowsIndexMap.get(matchedViewRow);
      if (dispIdx === undefined && renderIdx === undefined && !isTree) {
        for (let i = 0; i < displayRows.length; i++) {
          if (this.opts.getRowKey(displayRows[i]!, i) === rowKey) {
            dispIdx = i;
            break;
          }
        }
      }
      if (dispIdx !== undefined) {
        const prevDispRow = displayRows[dispIdx]!;
        displayRows[dispIdx] = viewNextRow;
        this.displayRowsIndexMap.delete(prevDispRow);
        this.displayRowsIndexMap.set(viewNextRow, dispIdx);
      }
    }

    return { matchedViewRow, viewNextRow };
  }

  /**
   * 筛选状态下父行持有 FilterModel 浅拷贝生成的独立 children 子数组，
   * 当子行引用替换时沿祖先路径同步替换筛选父行内嵌 children 中的对应槽位（保持未命中兄弟节点隐藏）
   * @param childLoc 子节点在源树中的位置信息
   * @param matchedViewRow 子节点在视图层替换前的对象引用
   * @param viewNextRow 子节点在视图层替换后的对象引用
   * @param childrenField 子节点数组字段名
   */
  private syncFilteredAncestorChildren(
    childLoc: SourceTreeLoc<Row>,
    matchedViewRow: Row,
    viewNextRow: Row,
    childrenField: string,
  ): void {
    const treeLocMap = this.sourceTreeLocMap;
    if (!treeLocMap) return;
    let curParentKey = childLoc.parentKey;
    let curBoxArr = childLoc.box.arr;
    let curPrevView = matchedViewRow;
    let curNextView = viewNextRow;

    while (curParentKey !== undefined) {
      let viewParent: Row | undefined;
      const parentRenderIdx = this.opts.getRenderIndex(curParentKey);
      if (parentRenderIdx !== undefined) {
        const renderEntries = this.opts.getRenderEntries();
        const renderedRows = this.opts.getRenderedRows();
        if (renderEntries) {
          const entry = renderEntries[parentRenderIdx];
          if (entry && entry.kind === "data") {
            viewParent = entry.row;
          }
        } else {
          viewParent = renderedRows[parentRenderIdx];
        }
      } else {
        const lastTreeAllNodes = this.opts.getLastTreeAllNodes();
        if (this.lastTreeAllNodesRef !== lastTreeAllNodes || !this.lastTreeAllNodesKeyMap) {
          const keyMap = new Map<RowKey, number>();
          const indexMap = new Map<Row, number>();
          for (let i = 0; i < lastTreeAllNodes.length; i++) {
            const node = lastTreeAllNodes[i]!;
            keyMap.set(this.opts.getRowKey(node, i), i);
            indexMap.set(node, i);
          }
          this.lastTreeAllNodesRef = lastTreeAllNodes;
          this.lastTreeAllNodesIndexMap = indexMap;
          this.lastTreeAllNodesKeyMap = keyMap;
        }
        const treeIdx = this.lastTreeAllNodesKeyMap.get(curParentKey);
        if (treeIdx !== undefined) {
          viewParent = lastTreeAllNodes[treeIdx];
        } else {
          const displayRows = this.opts.getDisplayRows();
          if (this.displayRowsRef !== displayRows || !this.displayRowsKeyMap) {
            const keyMap = new Map<RowKey, number>();
            const indexMap = new Map<Row, number>();
            for (let i = 0; i < displayRows.length; i++) {
              const node = displayRows[i]!;
              keyMap.set(this.opts.getRowKey(node, i), i);
              indexMap.set(node, i);
            }
            this.displayRowsRef = displayRows;
            this.displayRowsIndexMap = indexMap;
            this.displayRowsKeyMap = keyMap;
          }
          const dispIdx = this.displayRowsKeyMap.get(curParentKey);
          if (dispIdx !== undefined) {
            viewParent = displayRows[dispIdx];
          }
        }
      }
      if (viewParent === undefined) break;

      const viewChildren = (viewParent as Record<string, unknown>)[childrenField];
      if (!isArray(viewChildren) || viewChildren === curBoxArr) break;

      const viewArr = viewChildren as Row[];
      let childIndexMap = this.viewChildrenIndexMaps.get(viewArr);
      if (!childIndexMap) {
        childIndexMap = new Map<Row, number>();
        for (let i = 0; i < viewArr.length; i++) {
          childIndexMap.set(viewArr[i]!, i);
        }
        this.viewChildrenIndexMaps.set(viewArr, childIndexMap);
      }
      const childIdx = childIndexMap.get(curPrevView);
      if (childIdx === undefined) break;

      let nextViewParent: Row = viewParent;
      if (this.ownedViewChildArrays.has(viewArr)) {
        viewArr[childIdx] = curNextView;
        childIndexMap.delete(curPrevView);
        childIndexMap.set(curNextView, childIdx);
      } else {
        const nextViewChildren = viewArr.slice();
        nextViewChildren[childIdx] = curNextView;
        this.ownedViewChildArrays.add(nextViewChildren);
        const nextChildIndexMap = new Map<Row, number>(childIndexMap);
        nextChildIndexMap.delete(curPrevView);
        nextChildIndexMap.set(curNextView, childIdx);
        this.viewChildrenIndexMaps.set(nextViewChildren, nextChildIndexMap);
        nextViewParent = {
          ...(viewParent as Record<string, unknown>),
          [childrenField]: nextViewChildren,
        } as Row;
        inheritAutoRowKey(viewParent, nextViewParent);
        this.syncViewRowRef(curParentKey, viewParent, nextViewParent, true, childrenField);
      }

      const parentLoc = treeLocMap.get(curParentKey);
      if (!parentLoc) break;
      curParentKey = parentLoc.parentKey;
      curBoxArr = parentLoc.box.arr;
      curPrevView = viewParent;
      curNextView = nextViewParent;
    }
  }

  /**
   * 行级写时复制（CoW）后同步替换内部源数组、树节点、显示数组与渲染项中的行引用
   * @param rowKey 目标行主键
   * @param prevRow 替换前的行对象引用
   * @param nextRow 替换后的新行对象引用
   */
  replaceRowRef(rowKey: RowKey, prevRow: Row, nextRow: Row): void {
    if (prevRow === nextRow) return;
    const isTree = this.opts.isTreeActive();
    const childrenField = isTree ? this.opts.getTreeChildrenField() : "";
    let treeLoc: SourceTreeLoc<Row> | undefined;
    if (isTree) {
      treeLoc = this.ensureSourceTreeLocMap().get(rowKey);
      if (treeLoc) {
        this.ensureOwnedTreeArray(treeLoc, childrenField);
        treeLoc.box.arr[treeLoc.index] = nextRow;
      }
    } else {
      const sourceRows = this.opts.getSourceRows();
      const srcIdx = this.sourceIndexMap.get(rowKey);
      if (srcIdx !== undefined && sourceRows[srcIdx] === prevRow) {
        sourceRows[srcIdx] = nextRow;
      }
    }

    const { matchedViewRow, viewNextRow } = this.syncViewRowRef(
      rowKey,
      prevRow,
      nextRow,
      isTree,
      childrenField,
    );

    if (isTree && treeLoc) {
      this.syncFilteredAncestorChildren(treeLoc, matchedViewRow, viewNextRow, childrenField);
    }
  }

  /**
   * 以行级写时复制（CoW）方式写入多个字段，确保不修改外部传入的原始行对象
   * @param rowKey 目标行主键
   * @param currentRow 当前行对象
   * @param entries 待写入的 [字段路径, 新值] 列表
   * @param deferRekey 为 true 时延后主键迁移与重建，由调用方整批提交（避免重叠覆盖与重复重建）
   * @param skipStructureValidation 为 true 时跳过单行跨分支主键冲突校验（需由调用方先通过 validateBatchRowPatches 整批校验）
   * @returns 写时复制后的新行对象及写回前后的有效主键
   */
  applyImmutableRowPatch(
    rowKey: RowKey,
    currentRow: Row,
    entries: ReadonlyArray<readonly [string, unknown]>,
    deferRekey = false,
    skipStructureValidation = deferRekey,
  ): GridRowPatchResult<Row> {
    if (entries.length === 0) return { row: currentRow, rowKey, prevKey: rowKey };
    const isTree = this.opts.isTreeActive();
    let baseRow = currentRow;
    if (isTree) {
      const loc = this.ensureSourceTreeLocMap().get(rowKey);
      if (loc) {
        baseRow = loc.box.arr[loc.index]!;
      }
    } else {
      const srcIdx = this.sourceIndexMap.get(rowKey);
      if (srcIdx !== undefined) {
        const srcRow = this.opts.getSourceRows()[srcIdx];
        if (srcRow !== undefined) {
          baseRow = srcRow;
        }
      }
    }
    let nextRow = baseRow;
    for (let i = 0; i < entries.length; i++) {
      const [field, newValue] = entries[i]!;
      nextRow = setValueByPathImmutable(nextRow, field, newValue);
    }
    inheritAutoRowKey(baseRow, nextRow);
    const sourceIdx = isTree
      ? (this.ensureSourceTreeLocMap().get(rowKey)?.index ?? -1)
      : (this.sourceIndexMap.get(rowKey) ?? -1);
    const nextKey = this.opts.getRowKey(nextRow, sourceIdx);

    const childrenField = isTree ? this.opts.getTreeChildrenField() : "";
    const childrenReplaced =
      isTree &&
      (baseRow as Record<string, unknown>)[childrenField] !==
        (nextRow as Record<string, unknown>)[childrenField];

    let childrenValidation: {
      removedDescendantKeys: RowKey[];
      newDescendantMap: Map<RowKey, Row>;
      hasExternalCollision: boolean;
    } | null = null;

    if (childrenReplaced) {
      const treeLocMap = this.ensureSourceTreeLocMap();
      childrenValidation = this.validateTreeChildrenReplacement(
        rowKey,
        nextKey,
        baseRow,
        (nextRow as Record<string, unknown>)[childrenField],
        childrenField,
        treeLocMap,
        skipStructureValidation,
      );
      if (!childrenValidation) {
        return { row: baseRow, rowKey, prevKey: rowKey, rejected: true };
      }
    } else if (
      !deferRekey &&
      nextKey !== rowKey &&
      this.hasKeyCollision([{ prevKey: rowKey, nextKey }])
    ) {
      return { row: baseRow, rowKey, prevKey: rowKey, rejected: true };
    }

    if (!this.insertedKeys.has(rowKey) && !this.originalRowMap.has(rowKey)) {
      this.originalRowMap.set(rowKey, baseRow);
      this.originalRowSeq.set(rowKey, ++this.editSeq);
    }
    this.replaceRowRef(rowKey, baseRow, nextRow);
    this.opts.onDataMutated();

    const prevTreeLocMap = isTree ? this.ensureSourceTreeLocMap() : null;
    const gen = this.dataGeneration;

    if (childrenValidation) {
      let hasWholeChildrenReplace = false;
      const childrenPrefix = `${childrenField}.`;
      for (let i = 0; i < entries.length; i++) {
        if (isWholeTreeNodeOrChildrenPath(entries[i]![0], childrenField)) {
          hasWholeChildrenReplace = true;
          break;
        }
      }
      const derivedChildRekeyList: GridRowRekeyEntry[] = [];
      const derivedChildRekeySet = new Set<RowKey>();
      if (!hasWholeChildrenReplace) {
        for (let i = 0; i < entries.length; i++) {
          const field = entries[i]![0];
          if (!field.startsWith(childrenPrefix)) continue;
          const segCount = field.split(".").length;
          const anchors = extractTreePathAnchors(
            baseRow,
            nextRow,
            field,
            childrenField,
            this.opts.getRowKey,
          );
          if (anchors) {
            for (let k = 0; k < anchors.length; k++) {
              const a = anchors[k]!;
              if (a.segmentIndex < segCount - 1 && a.beforeKey !== a.afterKey) {
                derivedChildRekeyList.push({ prevKey: a.beforeKey, nextKey: a.afterKey });
                derivedChildRekeySet.add(a.beforeKey);
              }
            }
          }
        }
      }

      const effectiveRemovedKeys =
        derivedChildRekeySet.size > 0
          ? childrenValidation.removedDescendantKeys.filter((k) => !derivedChildRekeySet.has(k))
          : childrenValidation.removedDescendantKeys;

      if (effectiveRemovedKeys.length > 0) {
        this.cleanTrackingForKeys(effectiveRemovedKeys);
        this.opts.onRowsRemoved(effectiveRemovedKeys);
        if (this.dataGeneration !== gen) {
          return {
            row: nextRow,
            rowKey: nextKey,
            prevKey: rowKey,
            aborted: true,
            structureChanged: true,
          };
        }
      }

      const rawRekeys: GridRowRekeyEntry[] = [];
      if (nextKey !== rowKey && !deferRekey) {
        rawRekeys.push({ prevKey: rowKey, nextKey });
      }
      if (!deferRekey && derivedChildRekeyList.length > 0) {
        for (let i = 0; i < derivedChildRekeyList.length; i++) {
          rawRekeys.push(derivedChildRekeyList[i]!);
        }
      }

      let composedRekeys: GridRowRekeyBatchEntry<Row>[] = [];
      if (rawRekeys.length > 0) {
        const nodeMapForRekey = new Map<RowKey, Row>(childrenValidation.newDescendantMap);
        nodeMapForRekey.set(nextKey, nextRow);
        composedRekeys = composeRekeyEntries(rawRekeys, nodeMapForRekey).rekeyedBatch;
        if (composedRekeys.length > 0) {
          this.rekeyTrackingBatch(composedRekeys);
        }
      }
      if (hasWholeChildrenReplace) {
        for (const descRow of childrenValidation.newDescendantMap.values()) {
          this.replacedSubtreeNodes.add(descRow as unknown as object);
        }
      }
      const clearedDescendantKeys = this.syncRetainedDescendants(
        childrenValidation.newDescendantMap,
      );
      const deferTreeRebuild =
        deferRekey &&
        (nextKey !== rowKey ||
          childrenValidation.hasExternalCollision ||
          derivedChildRekeyList.length > 0);
      if (deferTreeRebuild) {
        this.pendingTreeStructureDirty = true;
      } else {
        this.sourceTreeLocMap = null;
        if (composedRekeys.length > 0 && this.opts.onBatchRowKeysChanged) {
          this.opts.onBatchRowKeysChanged(composedRekeys);
          if (this.dataGeneration !== gen) {
            return {
              row: nextRow,
              rowKey: nextKey,
              prevKey: rowKey,
              aborted: true,
              structureChanged: true,
            };
          }
        } else {
          if (composedRekeys.length > 0 && this.opts.onRowKeyChanged) {
            for (let i = 0; i < composedRekeys.length; i++) {
              const { prevKey, nextKey: rekeyNext } = composedRekeys[i]!;
              this.opts.onRowKeyChanged(prevKey, rekeyNext);
              if (this.dataGeneration !== gen) {
                return {
                  row: nextRow,
                  rowKey: nextKey,
                  prevKey: rowKey,
                  aborted: true,
                  structureChanged: true,
                };
              }
            }
          }
          this.opts.onTransactionCommitted();
          if (this.dataGeneration !== gen) {
            return {
              row: nextRow,
              rowKey: nextKey,
              prevKey: rowKey,
              aborted: true,
              structureChanged: true,
            };
          }
        }
        if (hasWholeChildrenReplace && clearedDescendantKeys.length > 0) {
          this.opts.onRowsReverted?.(clearedDescendantKeys, []);
          if (this.dataGeneration !== gen) {
            return {
              row: nextRow,
              rowKey: nextKey,
              prevKey: rowKey,
              aborted: true,
              structureChanged: true,
            };
          }
        }
        if (prevTreeLocMap) {
          this.revalidateChangedDescendants(prevTreeLocMap, childrenValidation.newDescendantMap);
        }
      }
      return { row: nextRow, rowKey: nextKey, prevKey: rowKey, structureChanged: true };
    }

    if (nextKey !== rowKey && !deferRekey) {
      this.rekeyTracking(rowKey, nextKey, nextRow);
      this.opts.onRowKeyChanged?.(rowKey, nextKey);
      if (this.dataGeneration !== gen) {
        return { row: nextRow, rowKey: nextKey, prevKey: rowKey, aborted: true };
      }
    }
    return { row: nextRow, rowKey: nextKey, prevKey: rowKey };
  }

  /**
   * 将非新增行登记到已修改行映射中
   * @param rowKey 目标行主键
   * @param row 修改后的最新行对象
   */
  markUpdated(rowKey: RowKey, row: Row): void {
    const hasKnownKey =
      this.sourceIndexMap.has(rowKey) ||
      (this.sourceTreeLocMap !== null && this.sourceTreeLocMap.has(rowKey));
    const effectiveKey = hasKnownKey ? rowKey : this.opts.getRowKey(row, -1);
    if (!this.insertedKeys.has(effectiveKey)) {
      this.updatedRowMap.set(effectiveKey, row);
    }
  }

  /**
   * 组合执行单字段原值记录、CoW 写回与已修改登记
   * @param rowKey 目标行主键
   * @param currentRow 当前行对象
   * @param field 字段路径
   * @param oldValue 修改前原值
   * @param newValue 修改后新值
   * @param deferRekey 为 true 时按旧主键登记已修改并延后主键迁移，待整批统一提交
   * @returns 写时复制后的新行对象及写回前后的有效主键
   */
  applyFieldPatch(
    rowKey: RowKey,
    currentRow: Row,
    field: string,
    oldValue: unknown,
    newValue: unknown,
    deferRekey = false,
  ): GridRowPatchResult<Row> {
    const gen = this.dataGeneration;
    const result = this.applyImmutableRowPatch(rowKey, currentRow, [[field, newValue]], deferRekey);
    if (result.rejected) return result;
    if (result.aborted || this.dataGeneration !== gen) {
      return { ...result, aborted: true };
    }
    const trackingKey = deferRekey ? rowKey : result.rowKey;
    this.recordOriginalField(
      trackingKey,
      field,
      oldValue,
      currentRow,
      deferRekey ? undefined : result.row,
    );
    if (deferRekey) {
      if (!this.insertedKeys.has(rowKey)) {
        this.updatedRowMap.set(rowKey, result.row);
      }
    } else {
      this.markUpdated(result.rowKey, result.row);
    }
    return result;
  }

  /**
   * 校验计划中的整批主键映射是否存在冲突（批次内部新键重复，或与未被迁出的现存行主键冲突）
   * @param plannedRekeys 计划执行的主键映射列表
   * @returns 存在任意冲突时返回 true，否则返回 false
   */
  hasKeyCollision(plannedRekeys: ReadonlyArray<GridRowRekeyEntry>): boolean {
    if (plannedRekeys.length === 0) return false;
    const leavingKeys = new Set<RowKey>();
    for (let i = 0; i < plannedRekeys.length; i++) {
      const { prevKey, nextKey } = plannedRekeys[i]!;
      if (prevKey !== nextKey) {
        leavingKeys.add(prevKey);
      }
    }
    if (leavingKeys.size === 0) return false;

    const treeLocMap = this.opts.isTreeActive() ? this.ensureSourceTreeLocMap() : null;

    const seenNextKeys = new Set<RowKey>();
    for (let i = 0; i < plannedRekeys.length; i++) {
      const { prevKey, nextKey } = plannedRekeys[i]!;
      if (prevKey === nextKey) continue;
      if (seenNextKeys.has(nextKey)) return true;
      seenNextKeys.add(nextKey);
      if (!leavingKeys.has(nextKey)) {
        const exists = treeLocMap ? treeLocMap.has(nextKey) : this.sourceIndexMap.has(nextKey);
        if (exists) return true;
      }
    }
    return false;
  }

  /**
   * 批量历史回放前置校验：在树形模式且批次中包含 childrenField 变更时，
   * 在工作副本树上试运行整批补丁并校验最终全树主键唯一性，避免部分写入后再失败
   * @param patches 待回放的行补丁计划列表
   * @returns 整批写入后全树主键均唯一时返回 true，存在任意冲突时返回 false
   */
  validateBatchRowPatches(
    patches: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey; baseRow: Row; nextRow: Row }>,
  ): boolean {
    if (patches.length === 0) return true;
    const isTree = this.opts.isTreeActive();
    const childrenField = isTree ? this.opts.getTreeChildrenField() : "";
    let hasChildrenChange = false;
    if (isTree) {
      for (let i = 0; i < patches.length; i++) {
        const p = patches[i]!;
        if (
          (p.baseRow as Record<string, unknown>)[childrenField] !==
          (p.nextRow as Record<string, unknown>)[childrenField]
        ) {
          hasChildrenChange = true;
          break;
        }
      }
    }
    if (!hasChildrenChange) {
      const rekeys: GridRowRekeyEntry[] = [];
      for (let i = 0; i < patches.length; i++) {
        const p = patches[i]!;
        if (p.prevKey !== p.nextKey) {
          rekeys.push({ prevKey: p.prevKey, nextKey: p.nextKey });
        }
      }
      return rekeys.length === 0 || !this.hasKeyCollision(rekeys);
    }

    const workingRoots = this.opts.getSourceRows().slice();
    const workingOwnedArrays = new Set<Row[]>();
    const processedNodes = new Set<Row>();
    let workingLocMap: Map<RowKey, SourceTreeLoc<Row>> | null = null;

    for (let i = 0; i < patches.length; i++) {
      const patch = patches[i]!;
      if (!workingLocMap) {
        workingLocMap = new Map<RowKey, SourceTreeLoc<Row>>();
        this.buildWorkingTreeLocMap(
          workingRoots,
          childrenField,
          workingLocMap,
          undefined,
          processedNodes,
        );
      }
      const loc = workingLocMap.get(patch.prevKey);
      if (!loc) return false;
      const curNode = loc.box.arr[loc.index]!;
      const oldChildren = (curNode as Record<string, unknown>)[childrenField];
      const newChildren = (patch.nextRow as Record<string, unknown>)[childrenField];
      const childrenChanged = oldChildren !== newChildren;

      this.ensureWorkingOwnedTreeArray(
        loc,
        workingRoots,
        workingLocMap,
        workingOwnedArrays,
        childrenField,
      );
      loc.box.arr[loc.index] = patch.nextRow;
      processedNodes.add(patch.nextRow);

      if (childrenChanged) {
        if (patch.nextKey !== patch.prevKey) {
          workingLocMap = null;
        } else {
          this.updateWorkingTreeLocMapSubtree(
            workingLocMap,
            patch.prevKey,
            oldChildren,
            newChildren,
            childrenField,
            processedNodes,
          );
        }
      }
    }

    const finalNodeMap = new Map<RowKey, Row>();
    return this.collectAllTreeNodes(workingRoots, childrenField, finalNodeMap);
  }

  /**
   * 树形结构变更整批原子推演与提交：
   * 在独立工作副本树上按顺序将每行补丁作用于最新节点，一次性校验最终全树主键唯一性，
   * 校验通过后再统一落盘源树、按批次起止身份计算真实消失键、迁移主键追踪并刷新树索引与视图。
   * @param patches 待执行的树节点字段补丁列表
   * @param options 行为控制项（skipMissingOnAncestorReplace 允许跳过已被祖先快照覆盖的后代；isHistoryReplay 标记为历史回放避免误清 redo 栈）
   * @returns 校验通过并原子提交时返回逐行结果与改键列表，冲突或目标缺失时返回 null（零副作用）
   */
  applyTreeStructureBatch(
    patches: ReadonlyArray<GridTreeStructurePatch>,
    options?: { skipMissingOnAncestorReplace?: boolean; isHistoryReplay?: boolean },
  ): GridTreeStructureBatchResult<Row> | null {
    if (patches.length === 0) return { results: [], rekeyed: [] };
    const childrenField = this.opts.getTreeChildrenField();
    const initialLocMap = this.ensureSourceTreeLocMap();
    const initialKeys = new Set<RowKey>(initialLocMap.keys());

    const workingRoots = this.opts.getSourceRows().slice();
    const workingOwnedArrays = new Set<Row[]>();
    const workingLocMap = new Map<RowKey, WorkingTreeLoc<Row>>();
    const processedLocs = new Set<WorkingTreeLoc<Row>>();

    const buildWorkingLocMap = (
      nodes: Row[],
      parentLoc: WorkingTreeLoc<Row> | null,
      originOverrides?: ReadonlyMap<RowKey, RowKey>,
    ): void => {
      const box: TreeArrayBox<Row> = { arr: nodes };
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i]!;
        const key = this.opts.getRowKey(node, i);
        const originKey = originOverrides?.get(key) ?? key;
        const loc: WorkingTreeLoc<Row> = { box, index: i, parentLoc, originKey };
        const existing = workingLocMap.get(key);
        if (!existing || processedLocs.has(existing)) {
          workingLocMap.set(key, loc);
        }
        const children = (node as Record<string, unknown>)[childrenField];
        if (isArray(children) && children.length > 0) {
          buildWorkingLocMap(children as Row[], loc, originOverrides);
        }
      }
    };

    const removeWorkingSubtree = (nodes: unknown, parentLoc: WorkingTreeLoc<Row>): void => {
      if (!isArray(nodes) || nodes.length === 0) return;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i] as Row;
        const key = this.opts.getRowKey(node, i);
        const existing = workingLocMap.get(key);
        let matchedLoc: WorkingTreeLoc<Row> | null = null;
        if (existing && existing.parentLoc === parentLoc) {
          workingLocMap.delete(key);
          matchedLoc = existing;
        }
        const sub = (node as Record<string, unknown>)[childrenField];
        if (isArray(sub) && sub.length > 0 && matchedLoc) {
          removeWorkingSubtree(sub, matchedLoc);
        }
      }
    };

    const ensureOwnedWorkingArray = (loc: WorkingTreeLoc<Row>): void => {
      if (loc.box.arr === workingRoots || workingOwnedArrays.has(loc.box.arr)) {
        return;
      }
      const cloned = loc.box.arr.slice();
      workingOwnedArrays.add(cloned);
      loc.box.arr = cloned;

      const parentLoc = loc.parentLoc;
      if (!parentLoc) return;
      ensureOwnedWorkingArray(parentLoc);
      const oldParent = parentLoc.box.arr[parentLoc.index]!;
      const newParent = {
        ...(oldParent as Record<string, unknown>),
        [childrenField]: cloned,
      } as Row;
      inheritAutoRowKey(oldParent, newParent);
      if (this.replacedSubtreeNodes.has(oldParent as unknown as object)) {
        this.replacedSubtreeNodes.add(newParent as unknown as object);
      }
      parentLoc.box.arr[parentLoc.index] = newParent;
    };

    buildWorkingLocMap(workingRoots, null);

    const replacedOldDescendantKeys = new Set<RowKey>();
    const newlyAddedDescendantRows: Row[] = [];
    const newDescendantMap = new Map<RowKey, Row>();
    const parentRekeyReusedOldChildKeys: RowKey[] = [];
    const skippedRekeyCandidates: GridRowRekeyEntry[] = [];
    const derivedChildRekeyMap = new Map<RowKey, RowKey>();
    const rawOriginToKey = new Map<RowKey, RowKey>();
    const resultOriginKeys: Array<RowKey | undefined> = Array.from({ length: patches.length });
    const results: GridTreeStructurePatchResult<Row>[] = Array.from({ length: patches.length });

    let hasFullChildrenReplace = false;
    for (let i = 0; i < patches.length && !hasFullChildrenReplace; i++) {
      const updates = patches[i]!.fieldUpdates;
      for (let j = 0; j < updates.length; j++) {
        if (isWholeTreeNodeOrChildrenPath(updates[j]![0], childrenField)) {
          hasFullChildrenReplace = true;
          break;
        }
      }
    }

    const execOrder = patches.map((_, i) => i);
    if (!hasFullChildrenReplace && patches.length > 1) {
      const depthCache = new Map<RowKey, number>();
      const getDepth = (key: RowKey): number => {
        const cached = depthCache.get(key);
        if (cached !== undefined) return cached;
        let depth = 0;
        let cur = initialLocMap.get(key);
        while (cur && cur.parentKey !== undefined) {
          depth++;
          cur = initialLocMap.get(cur.parentKey);
        }
        depthCache.set(key, depth);
        return depth;
      };
      execOrder.sort((a, b) => {
        const diff = getDepth(patches[b]!.prevKey) - getDepth(patches[a]!.prevKey);
        return diff !== 0 ? diff : a - b;
      });
    }

    for (let ord = 0; ord < execOrder.length; ord++) {
      const i = execOrder[ord]!;
      const { prevKey, fieldUpdates } = patches[i]!;
      const loc = workingLocMap.get(prevKey);
      if (!loc) {
        if (
          options?.skipMissingOnAncestorReplace &&
          replacedOldDescendantKeys.has(prevKey)
        ) {
          const initialLoc = initialLocMap.get(prevKey);
          const initialRow = initialLoc
            ? initialLoc.box.arr[initialLoc.index]!
            : (undefined as unknown as Row);
          let plannedNextKey = prevKey;
          if (initialLoc) {
            let previewRow = initialRow;
            for (let j = 0; j < fieldUpdates.length; j++) {
              const [field, val] = fieldUpdates[j]!;
              previewRow = setValueByPathImmutable(previewRow, field, val);
            }
            inheritAutoRowKey(initialRow, previewRow);
            plannedNextKey = this.opts.getRowKey(previewRow, initialLoc.index);
            if (plannedNextKey !== prevKey) {
              skippedRekeyCandidates.push({ prevKey, nextKey: plannedNextKey });
            }
          }
          results[i] = {
            index: i,
            prevKey,
            nextKey: plannedNextKey,
            row: initialRow,
            applied: false,
          };
          continue;
        }
        return null;
      }

      const baseRow = loc.box.arr[loc.index]!;
      let nextRow = baseRow;
      for (let j = 0; j < fieldUpdates.length; j++) {
        const [field, newValue] = fieldUpdates[j]!;
        nextRow = setValueByPathImmutable(nextRow, field, newValue);
      }
      inheritAutoRowKey(baseRow, nextRow);
      const nextKey = this.opts.getRowKey(nextRow, loc.index);

      ensureOwnedWorkingArray(loc);
      loc.box.arr[loc.index] = nextRow;
      processedLocs.add(loc);

      const oldChildren = (baseRow as Record<string, unknown>)[childrenField];
      const newChildren = (nextRow as Record<string, unknown>)[childrenField];
      const childrenChanged = oldChildren !== newChildren;
      const nodeOriginKey = loc.originKey;
      resultOriginKeys[i] = nodeOriginKey;

      if (childrenChanged) {
        const patchChildRekeyOrigins = new Map<RowKey, RowKey>();
        if (!hasFullChildrenReplace) {
          const childrenPrefix = `${childrenField}.`;
          for (let j = 0; j < fieldUpdates.length; j++) {
            const field = fieldUpdates[j]![0];
            if (!field.startsWith(childrenPrefix)) continue;
            const segCount = field.split(".").length;
            const anchors = extractTreePathAnchors(
              baseRow,
              nextRow,
              field,
              childrenField,
              this.opts.getRowKey,
            );
            if (anchors) {
              for (let k = 0; k < anchors.length; k++) {
                const a = anchors[k]!;
                if (a.segmentIndex < segCount - 1 && a.beforeKey !== a.afterKey) {
                  const childOrigin = workingLocMap.get(a.beforeKey)?.originKey ?? a.beforeKey;
                  derivedChildRekeyMap.set(a.beforeKey, a.afterKey);
                  patchChildRekeyOrigins.set(a.afterKey, childOrigin);
                  rawOriginToKey.set(childOrigin, a.afterKey);
                }
              }
            }
          }
        }
        const oldDescKeys: RowKey[] = [];
        this.collectDescendantKeys(baseRow, childrenField, oldDescKeys);
        for (let j = 0; j < oldDescKeys.length; j++) {
          replacedOldDescendantKeys.add(oldDescKeys[j]!);
        }
        const newDescMap = new Map<RowKey, Row>();
        if (!this.collectSubtreeNodeMap(newChildren, childrenField, newDescMap)) {
          return null;
        }
        if (nextKey !== prevKey && !newDescMap.has(nextKey) && !derivedChildRekeyMap.has(nextKey)) {
          for (let j = 0; j < oldDescKeys.length; j++) {
            if (oldDescKeys[j] === nextKey) {
              parentRekeyReusedOldChildKeys.push(nextKey);
              break;
            }
          }
        }
        removeWorkingSubtree(oldChildren, loc);
        if (isArray(newChildren) && newChildren.length > 0) {
          buildWorkingLocMap(
            newChildren as Row[],
            loc,
            patchChildRekeyOrigins.size > 0 ? patchChildRekeyOrigins : undefined,
          );
        }
        for (const [descKey, descRow] of newDescMap) {
          newlyAddedDescendantRows.push(descRow);
          newDescendantMap.set(descKey, descRow);
        }
      }

      if (nextKey !== prevKey) {
        if (workingLocMap.get(prevKey) === loc) {
          workingLocMap.delete(prevKey);
        }
        const existingNext = workingLocMap.get(nextKey);
        if (!existingNext || processedLocs.has(existingNext)) {
          workingLocMap.set(nextKey, loc);
        }
        rawOriginToKey.set(nodeOriginKey, nextKey);
      } else if (rawOriginToKey.has(nodeOriginKey)) {
        rawOriginToKey.set(nodeOriginKey, nextKey);
      }

      results[i] = {
        index: i,
        prevKey,
        nextKey,
        row: nextRow,
        applied: true,
      };
    }

    const finalNodeMap = new Map<RowKey, Row>();
    if (!this.collectAllTreeNodes(workingRoots, childrenField, finalNodeMap)) {
      return null;
    }

    const rawRekeyEntries: GridRowRekeyEntry[] = [];
    for (const [originKey, finalKey] of rawOriginToKey) {
      rawRekeyEntries.push({ prevKey: originKey, nextKey: finalKey });
    }
    for (let i = 0; i < skippedRekeyCandidates.length; i++) {
      const candidate = skippedRekeyCandidates[i]!;
      if (!rawOriginToKey.has(candidate.prevKey)) {
        rawRekeyEntries.push(candidate);
      }
    }

    const { rekeyedBatch, rekeyed, rekeyedPrevKeys, composedMap } = composeRekeyEntries(
      rawRekeyEntries,
      finalNodeMap,
    );

    if (composedMap.size > 0 || rawOriginToKey.size > 0) {
      for (let i = 0; i < results.length; i++) {
        const res = results[i]!;
        if (!res.applied) continue;
        const originKey = resultOriginKeys[i];
        const candidateKey =
          originKey !== undefined ? (composedMap.get(originKey) ?? originKey) : undefined;
        const finalMappedKey =
          candidateKey !== undefined && finalNodeMap.has(candidateKey)
            ? candidateKey
            : (composedMap.get(res.nextKey) ?? res.nextKey);
        if (finalMappedKey !== res.nextKey) {
          res.nextKey = finalMappedKey;
        }
        const finalRow = finalNodeMap.get(res.nextKey);
        if (finalRow !== undefined) {
          res.row = finalRow;
        }
      }
    }

    for (const arr of workingOwnedArrays) {
      this.ownedChildArrays.add(arr);
    }
    if (!options?.isHistoryReplay && hasFullChildrenReplace) {
      for (let i = 0; i < newlyAddedDescendantRows.length; i++) {
        this.replacedSubtreeNodes.add(newlyAddedDescendantRows[i] as unknown as object);
      }
    }
    for (let i = 0; i < results.length; i++) {
      const res = results[i]!;
      if (!res.applied) continue;
      if (!this.insertedKeys.has(res.prevKey) && !this.originalRowMap.has(res.prevKey)) {
        const initLoc = initialLocMap.get(res.prevKey);
        if (initLoc) {
          this.originalRowMap.set(res.prevKey, initLoc.box.arr[initLoc.index]!);
          this.originalRowSeq.set(res.prevKey, ++this.editSeq);
        }
      }
    }

    this.opts.setSourceRows(workingRoots);
    this.sourceTreeLocMap = null;
    this.pendingTreeStructureDirty = false;
    this.opts.onDataMutated();

    const actuallyRemovedSet = new Set<RowKey>();
    const actuallyRemovedKeys: RowKey[] = [];
    for (const key of initialKeys) {
      if (!finalNodeMap.has(key) && !rekeyedPrevKeys.has(key)) {
        actuallyRemovedSet.add(key);
        actuallyRemovedKeys.push(key);
      }
    }
    for (let i = 0; i < parentRekeyReusedOldChildKeys.length; i++) {
      const key = parentRekeyReusedOldChildKeys[i]!;
      if (!actuallyRemovedSet.has(key) && !rekeyedPrevKeys.has(key)) {
        actuallyRemovedSet.add(key);
        actuallyRemovedKeys.push(key);
      }
    }
    const gen = this.dataGeneration;
    if (actuallyRemovedKeys.length > 0) {
      this.cleanTrackingForKeys(actuallyRemovedKeys);
      this.opts.onRowsRemoved(actuallyRemovedKeys);
      if (this.dataGeneration !== gen) return { results, rekeyed, aborted: true };
    }

    if (rekeyedBatch.length > 0) {
      this.rekeyTrackingBatch(rekeyedBatch);
      if (this.opts.onBatchRowKeysChanged) {
        this.opts.onBatchRowKeysChanged(rekeyedBatch);
      } else if (this.opts.onRowKeyChanged) {
        for (let i = 0; i < rekeyedBatch.length; i++) {
          const { prevKey, nextKey } = rekeyedBatch[i]!;
          this.opts.onRowKeyChanged(prevKey, nextKey);
          if (this.dataGeneration !== gen) return { results, rekeyed, aborted: true };
        }
      }
      if (this.dataGeneration !== gen) return { results, rekeyed, aborted: true };
    }

    let finalDescendantMap: Map<RowKey, Row> | null = null;
    let clearedDescendantKeys: RowKey[] = [];
    if (newDescendantMap.size > 0) {
      finalDescendantMap = new Map<RowKey, Row>();
      for (const descKey of newDescendantMap.keys()) {
        const finalDesc = finalNodeMap.get(descKey);
        if (finalDesc !== undefined) {
          finalDescendantMap.set(descKey, finalDesc);
        }
      }
      clearedDescendantKeys = this.syncRetainedDescendants(finalDescendantMap);
    }

    for (const [updatedKey, prevUpdatedRow] of this.updatedRowMap) {
      const latestRow = finalNodeMap.get(updatedKey);
      if (latestRow !== undefined && latestRow !== prevUpdatedRow) {
        this.updatedRowMap.set(updatedKey, latestRow);
      }
    }

    this.opts.onTransactionCommitted();
    if (this.dataGeneration !== gen) return { results, rekeyed, aborted: true };

    if (!options?.isHistoryReplay && hasFullChildrenReplace && clearedDescendantKeys.length > 0) {
      this.opts.onRowsReverted?.(clearedDescendantKeys, []);
      if (this.dataGeneration !== gen) return { results, rekeyed, aborted: true };
    }

    if (finalDescendantMap && finalDescendantMap.size > 0) {
      this.revalidateChangedDescendants(initialLocMap, finalDescendantMap);
    }

    for (let i = 0; i < results.length; i++) {
      const res = results[i]!;
      if (res.applied) {
        const finalRow = finalNodeMap.get(res.nextKey);
        if (finalRow !== undefined) {
          res.row = finalRow;
        }
      }
    }

    return { results, rekeyed };
  }

  /**
   * 两阶段原子批量迁移全套脏追踪集合并统一重建一次源主键索引（解决重叠 `[1, 2] -> [2, 3]` 与互换 `[1, 2] -> [2, 1]` 覆盖冲突）
   * @param pairs 主键变更与最新行对象列表
   */
  rekeyTrackingBatch(pairs: ReadonlyArray<GridRowRekeyBatchEntry<Row>>): void {
    const snapshots: Array<{
      prevKey: RowKey;
      nextKey: RowKey;
      nextRow: Row;
      wasInserted: boolean;
      wasUpdated: boolean;
      origRow: Row | undefined;
      origRowSeq: number | undefined;
      origFields: Map<string, unknown> | undefined;
      anchoredFields:
        | Map<
            string,
            {
              field: string;
              anchors: Array<{ segmentIndex: number; nodeKey: RowKey }>;
              oldValue: unknown;
              seq: number;
            }
          >
        | undefined;
    }> = [];

    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey, nextRow } = pairs[i]!;
      if (prevKey === nextKey) continue;
      snapshots.push({
        prevKey,
        nextKey,
        nextRow,
        wasInserted: this.insertedKeys.has(prevKey),
        wasUpdated: this.updatedRowMap.has(prevKey),
        origRow: this.originalRowMap.get(prevKey),
        origRowSeq: this.originalRowSeq.get(prevKey),
        origFields: this.originalFieldMap.get(prevKey),
        anchoredFields: this.anchoredOriginalFields.get(prevKey),
      });
    }
    if (snapshots.length === 0) return;

    const rekeyMapAll = new Map<RowKey, RowKey>();
    for (let i = 0; i < snapshots.length; i++) {
      const { prevKey, nextKey } = snapshots[i]!;
      rekeyMapAll.set(prevKey, nextKey);
      this.insertedKeys.delete(prevKey);
      this.updatedRowMap.delete(prevKey);
      this.originalRowMap.delete(prevKey);
      this.originalRowSeq.delete(prevKey);
      this.originalFieldMap.delete(prevKey);
      if (snapshots[i]!.anchoredFields !== undefined) {
        this.unlinkParentAnchors(prevKey, snapshots[i]!.anchoredFields!);
        this.anchoredOriginalFields.delete(prevKey);
      }
    }

    for (let i = 0; i < snapshots.length; i++) {
      const item = snapshots[i]!;
      if (item.wasInserted) {
        this.insertedKeys.add(item.nextKey);
      }
      if (item.wasUpdated) {
        this.updatedRowMap.set(item.nextKey, item.nextRow);
      }
      if (item.origRow !== undefined) {
        this.originalRowMap.set(item.nextKey, item.origRow);
      }
      if (item.origRowSeq !== undefined) {
        this.originalRowSeq.set(item.nextKey, item.origRowSeq);
      }
      if (item.origFields !== undefined) {
        this.originalFieldMap.set(item.nextKey, item.origFields);
      }
      if (item.anchoredFields !== undefined) {
        this.anchoredOriginalFields.set(item.nextKey, item.anchoredFields);
        for (const entry of item.anchoredFields.values()) {
          this.linkParentAnchors(item.nextKey, entry.anchors);
        }
      }
    }
    this.migrateAnchoredEntriesByKeyMap(rekeyMapAll);

    const prevTreeLocMap = this.sourceTreeLocMap;
    if (prevTreeLocMap) {
      const movedLocs: Array<{
        prevKey: RowKey;
        nextKey: RowKey;
        loc: SourceTreeLoc<Row>;
      }> = [];
      const rekeyMap = new Map<RowKey, RowKey>();
      for (let i = 0; i < snapshots.length; i++) {
        const item = snapshots[i]!;
        const loc = prevTreeLocMap.get(item.prevKey);
        if (loc !== undefined) {
          movedLocs.push({ prevKey: item.prevKey, nextKey: item.nextKey, loc });
          rekeyMap.set(item.prevKey, item.nextKey);
        }
      }
      for (let i = 0; i < movedLocs.length; i++) {
        prevTreeLocMap.delete(movedLocs[i]!.prevKey);
      }
      for (let i = 0; i < movedLocs.length; i++) {
        const moved = movedLocs[i]!;
        prevTreeLocMap.set(moved.nextKey, moved.loc);
      }
      if (rekeyMap.size > 0) {
        for (const entry of prevTreeLocMap.values()) {
          if (entry.parentKey !== undefined) {
            const mapped = rekeyMap.get(entry.parentKey);
            if (mapped !== undefined) {
              entry.parentKey = mapped;
            }
          }
        }
      }
    }

    this.rebuildSourceIndexMap();
    if (prevTreeLocMap) {
      this.sourceTreeLocMap = prevTreeLocMap;
    }
  }

  /**
   * 批量提交延迟主键迁移：先原子迁移脏追踪与源索引，再一次性通知外部迁移选区/历史并重建视图
   * @param pairs 主键变更与最新行对象列表
   */
  commitRekeyBatch(pairs: ReadonlyArray<GridRowRekeyBatchEntry<Row>>): void {
    const effective: GridRowRekeyBatchEntry<Row>[] = [];
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i]!;
      if (pair.prevKey !== pair.nextKey) {
        effective.push(pair);
      }
    }
    if (effective.length === 0) return;
    if (this.pendingTreeStructureDirty) {
      this.sourceTreeLocMap = null;
      this.pendingTreeStructureDirty = false;
    }
    this.rekeyTrackingBatch(effective);
    const gen = this.dataGeneration;
    if (this.opts.onBatchRowKeysChanged) {
      this.opts.onBatchRowKeysChanged(effective);
    } else if (this.opts.onRowKeyChanged) {
      for (let i = 0; i < effective.length; i++) {
        const { prevKey, nextKey } = effective[i]!;
        this.opts.onRowKeyChanged(prevKey, nextKey);
        if (this.dataGeneration !== gen) return;
      }
    }
  }

  /**
   * 清空全部增删改脏追踪集合（用于 setData 全量重置数据源时）
   */
  clearTracking(): void {
    this.dataGeneration += 1;
    this.editSeq = 0;
    this.sourceTreeLocMap = null;
    this.lastTreeAllNodesRef = null;
    this.lastTreeAllNodesIndexMap = null;
    this.lastTreeAllNodesKeyMap = null;
    this.displayRowsRef = null;
    this.displayRowsIndexMap = null;
    this.displayRowsKeyMap = null;
    this.pendingTreeStructureDirty = false;
    this.ownedChildArrays = new WeakSet<Row[]>();
    this.ownedViewChildArrays = new WeakSet<Row[]>();
    this.viewChildrenIndexMaps = new WeakMap<Row[], Map<Row, number>>();
    this.replacedSubtreeNodes = new WeakSet<object>();
    this.insertedKeys.clear();
    this.updatedRowMap.clear();
    this.originalRowMap.clear();
    this.originalRowSeq.clear();
    this.originalFieldMap.clear();
    this.anchoredOriginalFields.clear();
    this.anchorChildToParents.clear();
    this.removedRows.length = 0;
    this.removedKeySet.clear();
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
   * 递归收集子节点数组下的全部后代主键与行对象映射；若子树内部存在重复主键则立即返回 false
   * @param children 子节点数组候选值
   * @param childrenField 子节点数组字段名
   * @param out 后代主键 -> 行对象映射表
   * @returns 子树内部无重复主键时返回 true
   */
  private collectSubtreeNodeMap(
    children: unknown,
    childrenField: string,
    out: Map<RowKey, Row>,
  ): boolean {
    if (!isArray(children) || children.length === 0) return true;
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as Row;
      const key = this.opts.getRowKey(child, i);
      if (out.has(key)) return false;
      out.set(key, child);
      const grandChildren = (child as Record<string, unknown>)[childrenField];
      if (!this.collectSubtreeNodeMap(grandChildren, childrenField, out)) {
        return false;
      }
    }
    return true;
  }

  /**
   * 递归遍历整棵树收集所有节点的主键与行对象映射；若整棵树存在重复主键则立即返回 false
   * @param nodes 当前层级树节点数组
   * @param childrenField 子节点数组字段名
   * @param out 主键 -> 行对象映射表
   * @returns 全树无重复主键时返回 true
   */
  private collectAllTreeNodes(
    nodes: Row[],
    childrenField: string,
    out: Map<RowKey, Row>,
  ): boolean {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const key = this.opts.getRowKey(node, i);
      if (out.has(key)) return false;
      out.set(key, node);
      const children = (node as Record<string, unknown>)[childrenField];
      if (isArray(children) && children.length > 0) {
        if (!this.collectAllTreeNodes(children as Row[], childrenField, out)) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * 判断候选行对象是否已完全恢复至首次编辑前的原始快照
   * @param rowKey 目标行主键
   * @param candidateRow 待比对的候选行对象
   * @returns 与原始快照所有自有字段一致时返回 true
   */
  private isRowRestoredToOriginal(rowKey: RowKey, candidateRow: Row): boolean {
    const origRow = this.originalRowMap.get(rowKey);
    if (origRow === undefined) return false;
    if (origRow === candidateRow) return true;
    const origRec = origRow as Record<string, unknown>;
    const candRec = candidateRow as Record<string, unknown>;
    const origKeys = Object.keys(origRec);
    const candKeys = Object.keys(candRec);
    if (origKeys.length !== candKeys.length) return false;
    for (let i = 0; i < origKeys.length; i++) {
      const k = origKeys[i]!;
      if (!Object.prototype.hasOwnProperty.call(candRec, k)) return false;
      if (!Object.is(origRec[k], candRec[k])) return false;
    }
    return true;
  }

  /**
   * 结构替换或回滚后同步仍保留在树中的已修改后代差量记录：
   * 若已恢复至原值则清除其差量追踪，否则更新为最新节点引用；绝不额外登记未修改节点
   * @param retainedNodeMap 新子树或最终树中的节点主键 -> 行对象映射
   * @param isRevert 是否处于回滚流程（为 true 时将已被父行快照覆盖的替换子树节点也视为已恢复）
   * @returns 本次被清理差量追踪的后代主键列表
   */
  private syncRetainedDescendants(
    retainedNodeMap: ReadonlyMap<RowKey, Row>,
    isRevert = false,
  ): RowKey[] {
    const clearedKeys: RowKey[] = [];
    for (const [descKey, newDescRow] of retainedNodeMap) {
      if (!this.updatedRowMap.has(descKey)) continue;
      const origRow = this.originalRowMap.get(descKey);
      const isReplacedNodeReverted =
        isRevert &&
        origRow !== undefined &&
        this.replacedSubtreeNodes.has(origRow as unknown as object) &&
        !this.replacedSubtreeNodes.has(newDescRow as unknown as object);
      if (isReplacedNodeReverted || this.isRowRestoredToOriginal(descKey, newDescRow)) {
        this.updatedRowMap.delete(descKey);
        this.originalFieldMap.delete(descKey);
        this.originalRowMap.delete(descKey);
        this.originalRowSeq.delete(descKey);
        this.removeAnchoredParent(descKey);
        clearedKeys.push(descKey);
      } else {
        this.updatedRowMap.set(descKey, newDescRow);
      }
    }
    return clearedKeys;
  }

  /**
   * 校验直接替换树节点 childrenField 后整棵树的主键唯一性，并计算被移除的旧后代主键列表与新后代映射
   * @param parentKey 替换前的父节点主键
   * @param nextParentKey 替换后的父节点主键
   * @param oldRow 替换前的父节点行对象
   * @param nextChildren 替换后的新 children 值
   * @param childrenField 子节点数组字段名
   * @param treeLocMap 当前源树主键位置映射
   * @param skipCrossBranchValidation 为 true 时跳过跨分支冲突拒绝（用于已通过整批校验的延迟改键批次）
   * @returns 校验通过时返回移除后代列表、新后代映射及是否存在跨分支暂态冲突，存在主键冲突时返回 null
   */
  private validateTreeChildrenReplacement(
    parentKey: RowKey,
    nextParentKey: RowKey,
    oldRow: Row,
    nextChildren: unknown,
    childrenField: string,
    treeLocMap: ReadonlyMap<RowKey, SourceTreeLoc<Row>>,
    skipCrossBranchValidation = false,
  ): {
    removedDescendantKeys: RowKey[];
    newDescendantMap: Map<RowKey, Row>;
    hasExternalCollision: boolean;
  } | null {
    const newDescendantMap = new Map<RowKey, Row>();
    if (!this.collectSubtreeNodeMap(nextChildren, childrenField, newDescendantMap)) {
      return null;
    }
    if (newDescendantMap.has(nextParentKey)) {
      return null;
    }
    const oldDescendantKeys: RowKey[] = [];
    this.collectDescendantKeys(oldRow, childrenField, oldDescendantKeys);
    const oldDescendantSet = new Set<RowKey>(oldDescendantKeys);

    let hasExternalCollision = false;
    if (
      nextParentKey !== parentKey &&
      treeLocMap.has(nextParentKey) &&
      !oldDescendantSet.has(nextParentKey)
    ) {
      if (!skipCrossBranchValidation) return null;
      hasExternalCollision = true;
    }
    for (const key of newDescendantMap.keys()) {
      if (treeLocMap.has(key) && !oldDescendantSet.has(key) && key !== parentKey) {
        if (!skipCrossBranchValidation) return null;
        hasExternalCollision = true;
      }
    }
    const removedDescendantKeys: RowKey[] = [];
    for (let i = 0; i < oldDescendantKeys.length; i++) {
      const oldKey = oldDescendantKeys[i]!;
      if (!newDescendantMap.has(oldKey)) {
        removedDescendantKeys.push(oldKey);
      }
    }
    return { removedDescendantKeys, newDescendantMap, hasExternalCollision };
  }

  /**
   * 查询指定行在完整筛选/展示列表中的下标（兼容分页导致当前页无 renderIdx 的场景）
   * @param rowKey 目标行主键
   * @param fallbackIdx 回退下标
   */
  private getRowDisplayIndex(rowKey: RowKey, fallbackIdx: number): number {
    const renderIdx = this.opts.getRenderIndex(rowKey);
    if (renderIdx !== undefined) {
      const renderItem = this.opts.getDataAtRenderIndex(renderIdx);
      if (renderItem) return renderItem.dataIndex;
    }
    if (this.opts.isTreeActive()) {
      const allNodes = this.opts.getLastTreeAllNodes();
      if (this.lastTreeAllNodesRef !== allNodes) {
        this.lastTreeAllNodesRef = allNodes;
        this.lastTreeAllNodesIndexMap = null;
        this.lastTreeAllNodesKeyMap = null;
      }
      if (allNodes.length > 0) {
        if (!this.lastTreeAllNodesKeyMap) {
          this.lastTreeAllNodesKeyMap = new Map<RowKey, number>();
          for (let i = 0; i < allNodes.length; i++) {
            this.lastTreeAllNodesKeyMap.set(this.opts.getRowKey(allNodes[i]!, i), i);
          }
        }
        const treeIdx = this.lastTreeAllNodesKeyMap.get(rowKey);
        if (treeIdx !== undefined) return treeIdx;
      }
      return fallbackIdx;
    }
    const displayRows = this.opts.getDisplayRows();
    if (this.displayRowsRef !== displayRows) {
      this.displayRowsRef = displayRows;
      this.displayRowsIndexMap = null;
      this.displayRowsKeyMap = null;
    }
    if (displayRows.length > 0) {
      if (!this.displayRowsKeyMap) {
        this.displayRowsKeyMap = new Map<RowKey, number>();
        for (let i = 0; i < displayRows.length; i++) {
          this.displayRowsKeyMap.set(this.opts.getRowKey(displayRows[i]!, i), i);
        }
      }
      const dispIdx = this.displayRowsKeyMap.get(rowKey);
      if (dispIdx !== undefined) return dispIdx;
    }
    return fallbackIdx;
  }

  /**
   * 复检子树替换中同键但对象引用已变更的保留后代节点，避免沿用已失效的校验错误
   * @param prevLocMap 替换前的源树位置索引
   * @param newDescendantMap 替换后的新后代主键 -> 行对象映射
   * @param skipKeys 已单独复检过的主键集合（可选）
   */
  private revalidateChangedDescendants(
    prevLocMap: ReadonlyMap<RowKey, SourceTreeLoc<Row>>,
    newDescendantMap: ReadonlyMap<RowKey, Row>,
    skipKeys?: ReadonlySet<RowKey>,
  ): void {
    if (this.opts.hasValidator && !this.opts.hasValidator()) return;
    const gen = this.dataGeneration;
    for (const [descKey, nextDesc] of newDescendantMap) {
      if (this.dataGeneration !== gen) return;
      if (skipKeys?.has(descKey)) continue;
      const prevLoc = prevLocMap.get(descKey);
      if (!prevLoc || prevLoc.box.arr[prevLoc.index] === nextDesc) continue;
      const dataIndex = this.getRowDisplayIndex(descKey, prevLoc.index);
      this.opts.revalidateRowIfNeeded(nextDesc, dataIndex, descKey);
    }
  }

  /**
   * 批量清理指定主键列表在脏追踪集合中的记录，并通过反向索引 O(受影响父行) 失效引用了已删子节点的嵌套原值
   * @param keys 待清理的行主键列表
   */
  private cleanTrackingForKeys(keys: readonly RowKey[]): void {
    if (keys.length === 0) return;
    const keySet = new Set<RowKey>(keys);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      this.insertedKeys.delete(key);
      this.updatedRowMap.delete(key);
      this.originalRowMap.delete(key);
      this.originalRowSeq.delete(key);
      this.originalFieldMap.delete(key);
      this.removeAnchoredParent(key);
    }
    if (this.anchorChildToParents.size === 0) return;
    const affectedParents = new Set<RowKey>();
    for (let i = 0; i < keys.length; i++) {
      const parents = this.anchorChildToParents.get(keys[i]!);
      if (parents) {
        for (const parentKey of parents) {
          affectedParents.add(parentKey);
        }
      }
    }
    for (const parentKey of affectedParents) {
      const anchoredMap = this.anchoredOriginalFields.get(parentKey);
      if (!anchoredMap) continue;
      const removedFields: string[] = [];
      const removedCanonKeys: string[] = [];
      for (const [canonKey, entry] of anchoredMap) {
        let hit = false;
        for (let j = 0; j < entry.anchors.length; j++) {
          if (keySet.has(entry.anchors[j]!.nodeKey)) {
            hit = true;
            break;
          }
        }
        if (hit) {
          removedCanonKeys.push(canonKey);
          removedFields.push(entry.field);
        }
      }
      if (removedCanonKeys.length > 0) {
        // 先完整解绑再删条目并仅重绑存活条目，防止多级锚点（如 [2, 21] 仅删 2）残留 21 -> parentKey
        this.unlinkParentAnchors(parentKey, anchoredMap);
        for (let j = 0; j < removedCanonKeys.length; j++) {
          anchoredMap.delete(removedCanonKeys[j]!);
        }
        for (const entry of anchoredMap.values()) {
          this.linkParentAnchors(parentKey, entry.anchors);
        }
        const origFields = this.originalFieldMap.get(parentKey);
        if (origFields) {
          for (let j = 0; j < removedFields.length; j++) {
            origFields.delete(removedFields[j]!);
          }
          if (origFields.size === 0) {
            this.originalFieldMap.delete(parentKey);
          }
        }
      }
      if (anchoredMap.size === 0) {
        this.anchoredOriginalFields.delete(parentKey);
      }
    }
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
    const isTree = this.opts.isTreeActive();
    const found = isTree ? this.getRowByKey(rowKey) : (item ?? this.getRowByKey(rowKey));
    if (!found) return;
    const currentRow = found.row;
    const dataIndex = found.dataIndex;

    const changes: FieldChange[] = [];
    const fieldUpdates: Array<[string, unknown]> = [];
    const entries = Object.entries(patch as Record<string, unknown>);
    for (let i = 0; i < entries.length; i++) {
      const [field, newValue] = entries[i]!;
      const oldValue = getValueByPath(currentRow, field);
      if (oldValue !== newValue) {
        fieldUpdates.push([field, newValue]);
        changes.push({ field, oldValue, newValue });
      }
    }
    if (changes.length === 0) return;

    const gen = this.dataGeneration;
    const patchResult = this.applyImmutableRowPatch(rowKey, currentRow, fieldUpdates);
    if (patchResult.rejected || patchResult.aborted || this.dataGeneration !== gen) return;
    const { row: nextRow, rowKey: nextKey, structureChanged } = patchResult;
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i]!;
      this.recordOriginalField(nextKey, change.field, change.oldValue, currentRow, nextRow);
    }
    const keyChanged = nextKey !== rowKey;
    this.markUpdated(nextKey, nextRow);
    if (!keyChanged && !structureChanged && renderIdx !== undefined) {
      this.opts.invalidateMeasuredRow(renderIdx, nextKey);
      this.opts.markRowDirty(nextKey);
    }
    this.opts.emitRowChange({ row: nextRow, rowKey: nextKey, rowIndex: dataIndex, changes, source });
    if (this.dataGeneration !== gen) return;
    this.opts.revalidateRowIfNeeded(nextRow, dataIndex, nextKey);
    if (structureChanged) {
      this.opts.refreshStatusBar();
    } else if (!keyChanged) {
      this.opts.scheduleRender();
      this.opts.refreshStatusBar();
    }
  }

  /**
   * 递归收集指定树节点下的全部后代主键（不含节点自身）
   * @param node 目标父节点
   * @param childrenField 子节点数组字段名
   * @param out 后代主键收集列表
   */
  private collectDescendantKeys(node: Row, childrenField: string, out: RowKey[]): void {
    const children = (node as Record<string, unknown>)[childrenField];
    if (!isArray(children) || children.length === 0) return;
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as Row;
      out.push(this.opts.getRowKey(child, i));
      this.collectDescendantKeys(child, childrenField, out);
    }
  }

  /**
   * 递归构建工作副本树的位置索引，可选优先保留未回滚节点（避免同批互换主键时覆盖未处理槽位）
   * @param nodes 当前层级节点数组
   * @param childrenField 子节点数组字段名
   * @param out 输出位置映射表
   * @param parentKey 当前层级父节点主键
   * @param preferUnprocessed 可选已处理节点集合，用于冲突时优先保留未处理节点
   */
  private buildWorkingTreeLocMap(
    nodes: Row[],
    childrenField: string,
    out: Map<RowKey, SourceTreeLoc<Row>>,
    parentKey?: RowKey,
    preferUnprocessed?: ReadonlySet<Row>,
  ): void {
    const box: TreeArrayBox<Row> = { arr: nodes };
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const key = this.opts.getRowKey(node, i);
      const existing = out.get(key);
      if (
        !existing ||
        !preferUnprocessed ||
        (preferUnprocessed.has(existing.box.arr[existing.index]!) && !preferUnprocessed.has(node))
      ) {
        out.set(key, { box, index: i, parentKey });
      }
      const children = (node as Record<string, unknown>)[childrenField];
      if (isArray(children) && children.length > 0) {
        this.buildWorkingTreeLocMap(children as Row[], childrenField, out, key, preferUnprocessed);
      }
    }
  }

  /**
   * 增量更新工作副本树位置索引中的单分支子树：仅移除旧子树下仍归属该分支的条目，再写入新子树条目，
   * 避免批量替换多个父行子数组时反复全树重建导致 O(N²) 退化
   * @param workingLocMap 工作副本位置索引
   * @param parentKey 当前替换子数组的父节点主键
   * @param oldChildren 替换前的旧 children 值
   * @param newChildren 替换后的新 children 值
   * @param childrenField 子节点数组字段名
   * @param preferUnprocessed 可选已处理节点集合（用于回滚互换主键时优先保留未处理节点）
   */
  private updateWorkingTreeLocMapSubtree(
    workingLocMap: Map<RowKey, SourceTreeLoc<Row>>,
    parentKey: RowKey,
    oldChildren: unknown,
    newChildren: unknown,
    childrenField: string,
    preferUnprocessed?: ReadonlySet<Row>,
    newParentKey: RowKey = parentKey,
  ): void {
    const removeSubtree = (nodes: unknown, curParentKey: RowKey): void => {
      if (!isArray(nodes) || nodes.length === 0) return;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i] as Row;
        const key = this.opts.getRowKey(node, i);
        const existing = workingLocMap.get(key);
        if (existing && existing.parentKey === curParentKey) {
          workingLocMap.delete(key);
          const sub = (node as Record<string, unknown>)[childrenField];
          if (isArray(sub) && sub.length > 0) {
            removeSubtree(sub, key);
          }
        }
      }
    };

    removeSubtree(oldChildren, parentKey);
    if (isArray(newChildren) && newChildren.length > 0) {
      this.buildWorkingTreeLocMap(
        newChildren as Row[],
        childrenField,
        workingLocMap,
        newParentKey,
        preferUnprocessed,
      );
    }
  }

  /**
   * 写时复制过滤子树中存在于排除集合的节点（用于父行结构回滚时保留其后的独立删除语义）
   * @param nodes 当前层级树节点数组
   * @param childrenField 子节点数组字段名
   * @param excludeKeys 需要排除的主键集合
   * @param workingOwnedArrays 本次试运行新克隆的自有子数组集合
   * @returns 过滤后的节点数组（无命中时原样返回）
   */
  private filterTreeNodesByKeySet(
    nodes: Row[],
    childrenField: string,
    excludeKeys: ReadonlySet<RowKey>,
    workingOwnedArrays: Set<Row[]>,
  ): Row[] {
    let mutated = false;
    const next: Row[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const key = this.opts.getRowKey(node, i);
      if (excludeKeys.has(key)) {
        mutated = true;
        continue;
      }
      const children = (node as Record<string, unknown>)[childrenField];
      if (isArray(children) && children.length > 0) {
        const nextChildren = this.filterTreeNodesByKeySet(
          children as Row[],
          childrenField,
          excludeKeys,
          workingOwnedArrays,
        );
        if (nextChildren !== children) {
          workingOwnedArrays.add(nextChildren);
          const cloned = {
            ...(node as Record<string, unknown>),
            [childrenField]: nextChildren,
          } as Row;
          inheritAutoRowKey(node, cloned);
          next.push(cloned);
          mutated = true;
          continue;
        }
      }
      next.push(node);
    }
    return mutated ? next : nodes;
  }

  /**
   * 在工作副本树上执行写时复制（CoW），确保目标节点所在容器数组仅属于本次试运行副本，不污染真实源树与外部数组
   * @param loc 目标节点在工作副本树中的位置信息
   * @param workingRoots 工作副本根节点数组
   * @param workingLocMap 工作副本位置索引
   * @param workingOwnedArrays 本次试运行新克隆的自有子数组集合
   * @param childrenField 子节点数组字段名
   */
  private ensureWorkingOwnedTreeArray(
    loc: SourceTreeLoc<Row>,
    workingRoots: Row[],
    workingLocMap: ReadonlyMap<RowKey, SourceTreeLoc<Row>>,
    workingOwnedArrays: Set<Row[]>,
    childrenField: string,
  ): void {
    if (loc.box.arr === workingRoots || workingOwnedArrays.has(loc.box.arr)) {
      return;
    }
    const cloned = loc.box.arr.slice();
    workingOwnedArrays.add(cloned);
    loc.box.arr = cloned;

    if (loc.parentKey === undefined) return;
    const parentLoc = workingLocMap.get(loc.parentKey);
    if (!parentLoc) return;
    this.ensureWorkingOwnedTreeArray(
      parentLoc,
      workingRoots,
      workingLocMap,
      workingOwnedArrays,
      childrenField,
    );
    const oldParent = parentLoc.box.arr[parentLoc.index]!;
    const newParent = {
      ...(oldParent as Record<string, unknown>),
      [childrenField]: cloned,
    } as Row;
    inheritAutoRowKey(oldParent, newParent);
    if (this.replacedSubtreeNodes.has(oldParent as unknown as object)) {
      this.replacedSubtreeNodes.add(newParent as unknown as object);
    }
    parentLoc.box.arr[parentLoc.index] = newParent;
  }

  /**
   * 试运行过滤树形待删除节点（纯 CoW 不修改真实源树与脏追踪集合）
   * @param nodes 当前层级节点数组
   * @param childrenField 子节点数组字段名
   * @param removeSet 待删除主键集合
   * @param workingOwnedArrays 本次试运行新克隆的自有子数组集合
   * @param explicitRemovedRows 显式命中的顶层被删节点列表
   * @returns 过滤后的节点数组
   */
  private dryRunFilterTreeRemoved(
    nodes: Row[],
    childrenField: string,
    removeSet: ReadonlySet<RowKey>,
    workingOwnedArrays: Set<Row[]>,
    explicitRemovedRows: Array<{ key: RowKey; row: Row }>,
  ): Row[] {
    let mutated = false;
    const next: Row[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const key = this.opts.getRowKey(node, i);
      if (removeSet.has(key)) {
        explicitRemovedRows.push({ key, row: node });
        mutated = true;
        continue;
      }
      const children = (node as Record<string, unknown>)[childrenField];
      if (isArray(children) && children.length > 0) {
        const nextChildren = this.dryRunFilterTreeRemoved(
          children as Row[],
          childrenField,
          removeSet,
          workingOwnedArrays,
          explicitRemovedRows,
        );
        if (nextChildren !== children) {
          workingOwnedArrays.add(nextChildren);
          const cloned = { ...(node as Record<string, unknown>), [childrenField]: nextChildren } as Row;
          inheritAutoRowKey(node, cloned);
          if (this.replacedSubtreeNodes.has(node as unknown as object)) {
            this.replacedSubtreeNodes.add(cloned as unknown as object);
          }
          next.push(cloned);
          mutated = true;
          continue;
        }
      }
      next.push(node);
    }
    return mutated ? next : nodes;
  }

  /**
   * 树形模式统一事务试运行与原子提交：按 remove -> update -> add 在工作副本树上逐步推演，
   * 对最终整棵树校验主键唯一性，通过后统一提交源树、计算实际消失键并同步保留后代差量
   * @param tx 事务载荷
   */
  private applyTreeTransaction(tx: GridDataTransaction<Row>): void {
    const childrenField = this.opts.getTreeChildrenField();
    const initialLocMap = this.ensureSourceTreeLocMap();
    const initialKeys = new Set<RowKey>(initialLocMap.keys());
    let workingRoots = this.opts.getSourceRows().slice();
    const workingOwnedArrays = new Set<Row[]>();

    const explicitRemovedRows: Array<{ key: RowKey; row: Row }> = [];
    if (tx.remove && tx.remove.length > 0) {
      const removeSet = new Set<RowKey>(tx.remove);
      workingRoots = this.dryRunFilterTreeRemoved(
        workingRoots,
        childrenField,
        removeSet,
        workingOwnedArrays,
        explicitRemovedRows,
      );
    }

    const appliedUpdates: Array<{
      key: RowKey;
      target: Row;
      nextRec: Record<string, unknown>;
    }> = [];
    if (tx.update && tx.update.length > 0) {
      let workingLocMap: Map<RowKey, SourceTreeLoc<Row>> | null = null;
      for (let i = 0; i < tx.update.length; i++) {
        const nextRow = tx.update[i]!;
        const key = this.opts.getRowKey(nextRow, i);
        if (!workingLocMap) {
          workingLocMap = new Map<RowKey, SourceTreeLoc<Row>>();
          this.buildWorkingTreeLocMap(workingRoots, childrenField, workingLocMap);
        }
        const treeLoc = workingLocMap.get(key);
        if (!treeLoc) continue;
        const target = treeLoc.box.arr[treeLoc.index]!;
        const nextRec = nextRow as Record<string, unknown>;
        const targetRec = target as Record<string, unknown>;
        const childrenReplaced =
          Object.prototype.hasOwnProperty.call(nextRec, childrenField) &&
          targetRec[childrenField] !== nextRec[childrenField];
        const mergedRow = {
          ...targetRec,
          ...nextRec,
        } as Row;
        inheritAutoRowKey(target, mergedRow);
        this.ensureWorkingOwnedTreeArray(
          treeLoc,
          workingRoots,
          workingLocMap,
          workingOwnedArrays,
          childrenField,
        );
        treeLoc.box.arr[treeLoc.index] = mergedRow;
        appliedUpdates.push({ key, target, nextRec });
        if (childrenReplaced) {
          this.updateWorkingTreeLocMapSubtree(
            workingLocMap,
            key,
            targetRec[childrenField],
            nextRec[childrenField],
            childrenField,
          );
        }
      }
    }

    const addedKeys: RowKey[] = [];
    if (tx.add && tx.add.length > 0) {
      for (let i = 0; i < tx.add.length; i++) {
        const row = tx.add[i]!;
        const key = this.opts.getRowKey(row, workingRoots.length);
        workingRoots.push(row);
        addedKeys.push(key);
      }
    }

    if (
      explicitRemovedRows.length === 0 &&
      appliedUpdates.length === 0 &&
      addedKeys.length === 0
    ) {
      return;
    }

    const finalNodeMap = new Map<RowKey, Row>();
    if (!this.collectAllTreeNodes(workingRoots, childrenField, finalNodeMap)) {
      return;
    }

    for (const arr of workingOwnedArrays) {
      this.ownedChildArrays.add(arr);
    }
    this.opts.setSourceRows(workingRoots);
    this.sourceTreeLocMap = null;

    const explicitRemovedSubtreeKeys: RowKey[] = [];
    const explicitRemovedKeySet = new Set<RowKey>();
    for (let i = 0; i < explicitRemovedRows.length; i++) {
      const { key, row } = explicitRemovedRows[i]!;
      const subtreeKeys: RowKey[] = [key];
      this.collectDescendantKeys(row, childrenField, subtreeKeys);
      if (!this.insertedKeys.has(key)) {
        this.removedRows.push(row);
        for (let j = 0; j < subtreeKeys.length; j++) {
          this.removedKeySet.add(subtreeKeys[j]!);
        }
      }
      for (let j = 0; j < subtreeKeys.length; j++) {
        const subKey = subtreeKeys[j]!;
        if (!explicitRemovedKeySet.has(subKey)) {
          explicitRemovedKeySet.add(subKey);
          explicitRemovedSubtreeKeys.push(subKey);
        }
      }
    }
    const gen = this.dataGeneration;
    if (explicitRemovedSubtreeKeys.length > 0) {
      this.cleanTrackingForKeys(explicitRemovedSubtreeKeys);
      this.opts.onRowsRemoved(explicitRemovedSubtreeKeys);
      if (this.dataGeneration !== gen) return;
    }

    const replacedDescendantMap = new Map<RowKey, Row>();
    for (let i = 0; i < appliedUpdates.length; i++) {
      const { key, target, nextRec } = appliedUpdates[i]!;
      const finalRow = finalNodeMap.get(key);
      if (!finalRow) continue;
      if (
        Object.prototype.hasOwnProperty.call(nextRec, childrenField) &&
        (target as Record<string, unknown>)[childrenField] !== nextRec[childrenField]
      ) {
        const nextChildren = nextRec[childrenField];
        if (isArray(nextChildren)) {
          const stack: Row[] = [...(nextChildren as Row[])];
          while (stack.length > 0) {
            const node = stack.pop()!;
            this.replacedSubtreeNodes.add(node as unknown as object);
            const nodeKey = this.opts.getRowKey(node, -1);
            const finalDesc = finalNodeMap.get(nodeKey);
            if (finalDesc !== undefined) {
              replacedDescendantMap.set(nodeKey, finalDesc);
            }
            const sub = (node as Record<string, unknown>)[childrenField];
            if (isArray(sub) && sub.length > 0) {
              for (let k = 0; k < sub.length; k++) {
                stack.push(sub[k] as Row);
              }
            }
          }
        }
      }
      if (!this.insertedKeys.has(key)) {
        if (!this.originalRowMap.has(key)) {
          this.originalRowMap.set(key, target);
          this.originalRowSeq.set(key, ++this.editSeq);
        }
        const targetRec = target as Record<string, unknown>;
        const nextEntries = Object.entries(nextRec);
        for (let j = 0; j < nextEntries.length; j++) {
          const [field, newValue] = nextEntries[j]!;
          const oldValue = targetRec[field];
          if (oldValue !== newValue) {
            this.recordOriginalField(key, field, oldValue);
          }
        }
        this.updatedRowMap.set(key, finalRow);
      }
      const displayIdx = this.opts.getRenderIndex(key);
      this.opts.invalidateMeasuredRow(displayIdx, key);
      this.opts.markRowDirty(key);
    }

    for (let i = 0; i < addedKeys.length; i++) {
      this.insertedKeys.add(addedKeys[i]!);
    }

    const actuallyRemovedKeys: RowKey[] = [];
    for (const key of initialKeys) {
      if (!finalNodeMap.has(key) && !explicitRemovedKeySet.has(key)) {
        actuallyRemovedKeys.push(key);
      }
    }
    if (actuallyRemovedKeys.length > 0) {
      this.cleanTrackingForKeys(actuallyRemovedKeys);
      this.opts.onRowsRemoved(actuallyRemovedKeys);
      if (this.dataGeneration !== gen) return;
    }

    if (replacedDescendantMap.size > 0) {
      const clearedDescendantKeys = this.syncRetainedDescendants(replacedDescendantMap);
      if (clearedDescendantKeys.length > 0) {
        this.opts.onRowsReverted?.(clearedDescendantKeys, []);
        if (this.dataGeneration !== gen) return;
      }
    }
    for (const [updatedKey, prevUpdatedRow] of this.updatedRowMap) {
      const latestRow = finalNodeMap.get(updatedKey);
      if (latestRow !== undefined && latestRow !== prevUpdatedRow) {
        this.updatedRowMap.set(updatedKey, latestRow);
      }
    }
    this.opts.onTransactionCommitted();
    if (this.dataGeneration !== gen) return;
    const revalidatedKeys = new Set<RowKey>();
    for (let i = 0; i < appliedUpdates.length; i++) {
      if (this.dataGeneration !== gen) return;
      const { key } = appliedUpdates[i]!;
      const finalRow = finalNodeMap.get(key);
      if (!finalRow) continue;
      revalidatedKeys.add(key);
      this.opts.revalidateRowIfNeeded(
        finalRow,
        this.getRowDisplayIndex(key, -1),
        key,
      );
    }
    if (replacedDescendantMap.size > 0 && this.dataGeneration === gen) {
      this.revalidateChangedDescendants(initialLocMap, replacedDescendantMap, revalidatedKeys);
    }
  }

  /**
   * 树形模式统一回滚：按深度自顶向下在工作副本树上合并祖先与后代的原始快照，
   * 消除传参顺序依赖与子行改键误报冲突，全树主键校验通过后原子提交
   * @param targets 去重后的待回滚目标主键列表
   * @param isFullRevert 是否为全量回滚
   */
  private revertTreeData(targets: readonly RowKey[], isFullRevert: boolean): void {
    const childrenField = this.opts.getTreeChildrenField();
    const initialLocMap = this.ensureSourceTreeLocMap();
    const initialKeys = new Set<RowKey>(initialLocMap.keys());

    const depthCache = new Map<RowKey, number>();
    const getDepth = (key: RowKey): number => {
      const cached = depthCache.get(key);
      if (cached !== undefined) return cached;
      const chain: RowKey[] = [];
      let curKey: RowKey | undefined = key;
      let depth = 0;
      while (curKey !== undefined) {
        const hit = depthCache.get(curKey);
        if (hit !== undefined) {
          depth = hit;
          break;
        }
        const loc = initialLocMap.get(curKey);
        if (!loc || loc.parentKey === undefined) {
          depthCache.set(curKey, 0);
          depth = 0;
          break;
        }
        chain.push(curKey);
        curKey = loc.parentKey;
      }
      for (let k = chain.length - 1; k >= 0; k--) {
        depth += 1;
        depthCache.set(chain[k]!, depth);
      }
      return depth;
    };

    interface TreeRevertPlan {
      rowKey: RowKey;
      origRow: Row | undefined;
      origSeq: number | undefined;
      currentRow: Row | undefined;
      renderIdx: number | undefined;
      item: GridDataRenderItem<Row> | null;
      revertedKey: RowKey;
      effectiveRevertedKey: RowKey;
      childrenDirectlyReplaced: boolean;
      nestedChildrenPaths: string[];
      depth: number;
    }

    const childrenPrefix = `${childrenField}.`;
    const plans: TreeRevertPlan[] = [];
    for (let i = 0; i < targets.length; i++) {
      const rowKey = targets[i]!;
      const origRow = this.originalRowMap.get(rowKey);
      const origSeq = this.originalRowSeq.get(rowKey);
      const loc = initialLocMap.get(rowKey);
      const currentRow = loc ? loc.box.arr[loc.index] : undefined;
      const renderIdx = this.opts.getRenderIndex(rowKey);
      const item = renderIdx !== undefined ? this.opts.getDataAtRenderIndex(renderIdx) : null;
      const origFields = this.originalFieldMap.get(rowKey);
      const childrenDirectlyReplaced = Boolean(origFields?.has(childrenField));
      const nestedChildrenPaths: string[] = [];
      if (!childrenDirectlyReplaced && origFields) {
        for (const field of origFields.keys()) {
          if (field.startsWith(childrenPrefix)) {
            nestedChildrenPaths.push(field);
          }
        }
      }
      const revertedKey =
        origRow && currentRow ? this.opts.getRowKey(origRow, loc!.index) : rowKey;
      plans.push({
        rowKey,
        origRow,
        origSeq,
        currentRow,
        renderIdx,
        item,
        revertedKey,
        effectiveRevertedKey: revertedKey,
        childrenDirectlyReplaced,
        nestedChildrenPaths,
        depth: loc ? getDepth(rowKey) : Number.MAX_SAFE_INTEGER,
      });
    }

    plans.sort((a, b) => a.depth - b.depth);

    const workingRoots = this.opts.getSourceRows().slice();
    const workingOwnedArrays = new Set<Row[]>();
    const alreadyRevertedNodes = new Set<Row>();
    const revertedReplacedAncestorKeys = new Set<RowKey>();
    const restoredAncestorFinalKeys: RowKey[] = [];
    const derivedChildRekeyMap = new Map<RowKey, RowKey>();
    const rawDerivedChildRekeys: GridRowRekeyEntry[] = [];
    const restoredDescendantBaselines = new Map<
      RowKey,
      Array<{ subPath: string; oldValue: unknown; seq: number }>
    >();
    let workingLocMap: Map<RowKey, SourceTreeLoc<Row>> | null = null;
    const appliedRekeySet = new Set<RowKey>();
    const appliedPlanKeys = new Set<RowKey>();
    const skippedByAncestorKeys = new Set<RowKey>();
    const deferredPlans: TreeRevertPlan[] = [];
    let hasEffectiveRevert = false;

    const replacedAncestorCache = new Map<RowKey, boolean>();
    const hasRevertedReplacedAncestor = (key: RowKey): boolean => {
      const cached = replacedAncestorCache.get(key);
      if (cached !== undefined) return cached;
      const chain: RowKey[] = [];
      let curKey: RowKey | undefined = initialLocMap.get(key)?.parentKey;
      let result = false;
      while (curKey !== undefined) {
        if (revertedReplacedAncestorKeys.has(curKey)) {
          result = true;
          break;
        }
        const hit = replacedAncestorCache.get(curKey);
        if (hit !== undefined) {
          result = hit;
          break;
        }
        chain.push(curKey);
        curKey = initialLocMap.get(curKey)?.parentKey;
      }
      for (let k = 0; k < chain.length; k++) {
        replacedAncestorCache.set(chain[k]!, result);
      }
      replacedAncestorCache.set(key, result);
      return result;
    };

    const revertPathCache: SourceArrayKeyIndexCache = new WeakMap();
    const revertedSubtreeRoots: RowKey[] = [];

    const applyNodeRevert = (
      locMap: ReadonlyMap<RowKey, SourceTreeLoc<Row>>,
      lookupKey: RowKey,
      trackingKey: RowKey,
      origRow: Row,
      origSeq: number | undefined,
      origFields: ReadonlyMap<string, unknown> | undefined,
      childrenDirectlyReplaced: boolean,
      nestedChildrenPaths: readonly string[],
    ): {
      applied: boolean;
      loc?: SourceTreeLoc<Row>;
      oldChildren: unknown;
      newChildren: unknown;
      touchedNested: boolean;
      revertedKey: RowKey;
    } => {
      const loc = locMap.get(lookupKey);
      if (!loc) {
        return {
          applied: false,
          oldChildren: undefined,
          newChildren: undefined,
          touchedNested: false,
          revertedKey: trackingKey,
        };
      }
      const curNode = loc.box.arr[loc.index]!;
      const oldChildren = (curNode as Record<string, unknown>)[childrenField];
      let revertedRow: Row = origRow;
      let touchedNested = childrenDirectlyReplaced;
      if (!childrenDirectlyReplaced) {
        const curRec = curNode as Record<string, unknown>;
        const origRec = origRow as Record<string, unknown>;
        if (
          Object.prototype.hasOwnProperty.call(curRec, childrenField) &&
          origRec[childrenField] !== curRec[childrenField]
        ) {
          revertedRow = { ...origRec, [childrenField]: curRec[childrenField] } as Row;
          inheritAutoRowKey(origRow, revertedRow);
        }
        const ancestorBaselines = restoredDescendantBaselines.get(trackingKey);
        if (ancestorBaselines && ancestorBaselines.length > 0 && origSeq !== undefined) {
          let appliedBaseline = false;
          for (let j = 0; j < ancestorBaselines.length; j++) {
            const baseline = ancestorBaselines[j]!;
            if (baseline.seq < origSeq) {
              revertedRow = setValueByPathImmutable(
                revertedRow,
                baseline.subPath,
                baseline.oldValue,
              );
              appliedBaseline = true;
            }
          }
          if (appliedBaseline) {
            inheritAutoRowKey(origRow, revertedRow);
          }
        }
        const anchoredMap = this.anchoredOriginalFields.get(trackingKey);
        if (anchoredMap && anchoredMap.size > 0) {
          // 两阶段定位：全部锚点必须基于未修改的 revertedRow 统一查找，防止先回滚子键导致后续字段或后代锚点失配
          const locatedUpdates: Array<{
            path: string;
            oldValue: unknown;
            anchors: ReadonlyArray<{ segmentIndex: number; nodeKey: RowKey }>;
            seq: number;
          }> = [];
          for (const entry of anchoredMap.values()) {
            const targetPath = locateAnchoredTreePath(
              revertedRow,
              entry.field,
              entry.anchors,
              this.opts.getRowKey,
              revertPathCache,
            );
            if (targetPath === null) continue;
            locatedUpdates.push({
              path: targetPath,
              oldValue: entry.oldValue,
              anchors: entry.anchors,
              seq: entry.seq,
            });
          }
          if (locatedUpdates.length > 0) {
            const preUpdateRow = revertedRow;
            for (let j = 0; j < locatedUpdates.length; j++) {
              const upd = locatedUpdates[j]!;
              revertedRow = setValueByPathImmutable(revertedRow, upd.path, upd.oldValue);
            }
            inheritAutoRowKey(origRow, revertedRow);
            touchedNested = true;
            for (let j = 0; j < locatedUpdates.length; j++) {
              const upd = locatedUpdates[j]!;
              const segs = upd.path.split(".");
              const postAnchors = extractTreePathAnchors(
                preUpdateRow,
                revertedRow,
                upd.path,
                childrenField,
                this.opts.getRowKey,
              );
              if (postAnchors) {
                for (let k = 0; k < postAnchors.length; k++) {
                  const a = postAnchors[k]!;
                  if (a.segmentIndex < segs.length - 1 && a.beforeKey !== a.afterKey) {
                    derivedChildRekeyMap.set(a.beforeKey, a.afterKey);
                    rawDerivedChildRekeys.push({ prevKey: a.beforeKey, nextKey: a.afterKey });
                  }
                }
              }
              if (upd.anchors.length > 0) {
                const lastAnchor = upd.anchors[upd.anchors.length - 1]!;
                if (lastAnchor.segmentIndex < segs.length - 1) {
                  const subPath = segs.slice(lastAnchor.segmentIndex + 1).join(".");
                  let list = restoredDescendantBaselines.get(lastAnchor.nodeKey);
                  if (!list) {
                    list = [];
                    restoredDescendantBaselines.set(lastAnchor.nodeKey, list);
                  }
                  list.push({ subPath, oldValue: upd.oldValue, seq: upd.seq });
                }
              }
            }
          }
        } else if (nestedChildrenPaths.length > 0 && origFields) {
          const preUpdateRow = revertedRow;
          for (let j = 0; j < nestedChildrenPaths.length; j++) {
            const nestedPath = nestedChildrenPaths[j]!;
            revertedRow = setValueByPathImmutable(
              revertedRow,
              nestedPath,
              origFields.get(nestedPath),
            );
          }
          inheritAutoRowKey(origRow, revertedRow);
          touchedNested = true;
          for (let j = 0; j < nestedChildrenPaths.length; j++) {
            const nestedPath = nestedChildrenPaths[j]!;
            const segCount = nestedPath.split(".").length;
            const postAnchors = extractTreePathAnchors(
              preUpdateRow,
              revertedRow,
              nestedPath,
              childrenField,
              this.opts.getRowKey,
            );
            if (postAnchors) {
              for (let k = 0; k < postAnchors.length; k++) {
                const a = postAnchors[k]!;
                if (a.segmentIndex < segCount - 1 && a.beforeKey !== a.afterKey) {
                  derivedChildRekeyMap.set(a.beforeKey, a.afterKey);
                  rawDerivedChildRekeys.push({ prevKey: a.beforeKey, nextKey: a.afterKey });
                }
              }
            }
          }
        }
      } else if (this.removedKeySet.size > 0) {
        const origChildren = (revertedRow as Record<string, unknown>)[childrenField];
        if (isArray(origChildren) && origChildren.length > 0) {
          const filteredChildren = this.filterTreeNodesByKeySet(
            origChildren as Row[],
            childrenField,
            this.removedKeySet,
            workingOwnedArrays,
          );
          if (filteredChildren !== origChildren) {
            workingOwnedArrays.add(filteredChildren);
            const cloned = {
              ...(revertedRow as Record<string, unknown>),
              [childrenField]: filteredChildren,
            } as Row;
            inheritAutoRowKey(revertedRow, cloned);
            revertedRow = cloned;
          }
        }
      }
      const actualRevertedKey = this.opts.getRowKey(revertedRow, loc.index);
      this.ensureWorkingOwnedTreeArray(
        loc,
        workingRoots,
        locMap,
        workingOwnedArrays,
        childrenField,
      );
      loc.box.arr[loc.index] = revertedRow;
      alreadyRevertedNodes.add(revertedRow);
      return {
        applied: true,
        loc,
        oldChildren,
        newChildren: (revertedRow as Record<string, unknown>)[childrenField],
        touchedNested,
        revertedKey: actualRevertedKey,
      };
    };

    const runRevertPlan = (
      plan: TreeRevertPlan,
      locMap: Map<RowKey, SourceTreeLoc<Row>>,
      deferIfMissing: boolean,
    ): void => {
      let lookupKey: RowKey | undefined;
      if (locMap.has(plan.rowKey)) {
        lookupKey = plan.rowKey;
      } else if (plan.revertedKey !== plan.rowKey && locMap.has(plan.revertedKey)) {
        lookupKey = plan.revertedKey;
      } else {
        let cur = derivedChildRekeyMap.get(plan.rowKey);
        const visited = new Set<RowKey>([plan.rowKey]);
        while (cur !== undefined && !visited.has(cur)) {
          if (locMap.has(cur)) {
            lookupKey = cur;
            break;
          }
          visited.add(cur);
          cur = derivedChildRekeyMap.get(cur);
        }
      }
      if (lookupKey === undefined) {
        if (deferIfMissing) deferredPlans.push(plan);
        return;
      }

      const revertRes = applyNodeRevert(
        locMap,
        lookupKey,
        plan.rowKey,
        plan.origRow!,
        plan.origSeq,
        this.originalFieldMap.get(plan.rowKey),
        plan.childrenDirectlyReplaced,
        plan.nestedChildrenPaths,
      );
      if (!revertRes.applied) return;
      hasEffectiveRevert = true;
      appliedPlanKeys.add(plan.rowKey);
      const effectiveRevertedKey = revertRes.revertedKey;
      plan.effectiveRevertedKey = effectiveRevertedKey;
      if (revertRes.touchedNested) {
        revertedSubtreeRoots.push(effectiveRevertedKey);
      }
      const rekeyedHere = effectiveRevertedKey !== lookupKey;
      if (effectiveRevertedKey !== plan.rowKey) {
        appliedRekeySet.add(plan.rowKey);
      }
      if (rekeyedHere && revertRes.loc) {
        if (locMap.get(lookupKey) === revertRes.loc) {
          locMap.delete(lookupKey);
        }
        const existingTarget = locMap.get(effectiveRevertedKey);
        if (
          !existingTarget ||
          alreadyRevertedNodes.has(existingTarget.box.arr[existingTarget.index]!)
        ) {
          locMap.set(effectiveRevertedKey, revertRes.loc);
        }
      }
      if (plan.childrenDirectlyReplaced) {
        revertedReplacedAncestorKeys.add(plan.rowKey);
        restoredAncestorFinalKeys.push(effectiveRevertedKey);
        this.updateWorkingTreeLocMapSubtree(
          locMap,
          lookupKey,
          revertRes.oldChildren,
          revertRes.newChildren,
          childrenField,
          alreadyRevertedNodes,
          effectiveRevertedKey,
        );
      } else if (revertRes.touchedNested) {
        this.updateWorkingTreeLocMapSubtree(
          locMap,
          lookupKey,
          revertRes.oldChildren,
          revertRes.newChildren,
          childrenField,
          alreadyRevertedNodes,
          effectiveRevertedKey,
        );
      } else if (rekeyedHere) {
        this.updateWorkingTreeLocMapSubtree(
          locMap,
          lookupKey,
          revertRes.oldChildren,
          revertRes.newChildren,
          childrenField,
          alreadyRevertedNodes,
          effectiveRevertedKey,
        );
      }
    };

    for (let i = 0; i < plans.length; i++) {
      const plan = plans[i]!;
      if (!plan.origRow || !plan.currentRow) continue;
      if (
        this.replacedSubtreeNodes.has(plan.origRow as unknown as object) &&
        hasRevertedReplacedAncestor(plan.rowKey)
      ) {
        skippedByAncestorKeys.add(plan.rowKey);
        continue;
      }
      if (!workingLocMap) {
        workingLocMap = new Map<RowKey, SourceTreeLoc<Row>>();
        this.buildWorkingTreeLocMap(
          workingRoots,
          childrenField,
          workingLocMap,
          undefined,
          alreadyRevertedNodes,
        );
      }
      runRevertPlan(plan, workingLocMap, true);
    }

    if (deferredPlans.length > 0) {
      replacedAncestorCache.clear();
      const relocateLocMap = new Map<RowKey, SourceTreeLoc<Row>>();
      this.buildWorkingTreeLocMap(
        workingRoots,
        childrenField,
        relocateLocMap,
        undefined,
        alreadyRevertedNodes,
      );
      for (let i = 0; i < deferredPlans.length; i++) {
        const plan = deferredPlans[i]!;
        if (appliedPlanKeys.has(plan.rowKey)) continue;
        if (
          this.replacedSubtreeNodes.has(plan.origRow as unknown as object) &&
          hasRevertedReplacedAncestor(plan.rowKey)
        ) {
          skippedByAncestorKeys.add(plan.rowKey);
          continue;
        }
        runRevertPlan(plan, relocateLocMap, false);
      }
    }

    const finalNodeMap = new Map<RowKey, Row>();
    if (!this.collectAllTreeNodes(workingRoots, childrenField, finalNodeMap)) {
      return;
    }

    if (hasEffectiveRevert) {
      for (const arr of workingOwnedArrays) {
        this.ownedChildArrays.add(arr);
      }
      this.opts.setSourceRows(workingRoots);
      this.sourceTreeLocMap = null;
    }

    const invalidatedKeys: RowKey[] = [];
    const revertedKeys: RowKey[] = [];
    const rawRekeyEntries: GridRowRekeyEntry[] = [];
    const pendingRevalidations: Array<{ key: RowKey; row: Row; fallbackIdx: number }> = [];

    for (let i = 0; i < plans.length; i++) {
      const {
        rowKey,
        origRow,
        currentRow,
        renderIdx,
        item,
        effectiveRevertedKey,
      } = plans[i]!;
      const wasApplied = appliedPlanKeys.has(rowKey);
      const wasSkippedByAncestor = skippedByAncestorKeys.has(rowKey);
      if (origRow && currentRow) {
        if (!wasApplied && !wasSkippedByAncestor) {
          continue;
        }
        if (
          effectiveRevertedKey !== rowKey &&
          appliedRekeySet.has(rowKey) &&
          finalNodeMap.has(effectiveRevertedKey)
        ) {
          rawRekeyEntries.push({ prevKey: rowKey, nextKey: effectiveRevertedKey });
        }
        if (this.opts.invalidateRevertedRowHeight(renderIdx, rowKey)) {
          invalidatedKeys.push(rowKey);
        }
        if (
          effectiveRevertedKey !== rowKey &&
          this.opts.invalidateRevertedRowHeight(renderIdx, effectiveRevertedKey)
        ) {
          invalidatedKeys.push(effectiveRevertedKey);
        }
        if (renderIdx !== undefined) {
          this.opts.markRowDirty(effectiveRevertedKey);
        }
        const finalRow = finalNodeMap.get(effectiveRevertedKey);
        if (finalRow) {
          pendingRevalidations.push({
            key: effectiveRevertedKey,
            row: finalRow,
            fallbackIdx: item ? item.dataIndex : -1,
          });
        }
        revertedKeys.push(rowKey);
      }
      this.originalRowMap.delete(rowKey);
      this.originalRowSeq.delete(rowKey);
      this.originalFieldMap.delete(rowKey);
      this.removeAnchoredParent(rowKey);
      this.updatedRowMap.delete(rowKey);
    }

    for (let i = 0; i < rawDerivedChildRekeys.length; i++) {
      rawRekeyEntries.push(rawDerivedChildRekeys[i]!);
    }
    const { rekeyedBatch, rekeyed, rekeyedPrevKeys } = composeRekeyEntries(
      rawRekeyEntries,
      finalNodeMap,
    );

    const gen = this.dataGeneration;
    const actuallyRemovedKeys: RowKey[] = [];
    for (const key of initialKeys) {
      if (!finalNodeMap.has(key) && !rekeyedPrevKeys.has(key)) {
        actuallyRemovedKeys.push(key);
      }
    }
    if (actuallyRemovedKeys.length > 0) {
      this.cleanTrackingForKeys(actuallyRemovedKeys);
      this.opts.onRowsRemoved(actuallyRemovedKeys);
      if (this.dataGeneration !== gen) return;
    }

    let clearedDescendantKeys: RowKey[] = [];
    if (hasEffectiveRevert && restoredAncestorFinalKeys.length > 0) {
      const restoredSubtreeNodeMap = new Map<RowKey, Row>();
      for (let i = 0; i < restoredAncestorFinalKeys.length; i++) {
        const ancestorRow = finalNodeMap.get(restoredAncestorFinalKeys[i]!);
        if (ancestorRow !== undefined) {
          this.collectSubtreeNodeMap(
            (ancestorRow as Record<string, unknown>)[childrenField],
            childrenField,
            restoredSubtreeNodeMap,
          );
        }
      }
      if (restoredSubtreeNodeMap.size > 0) {
        clearedDescendantKeys = this.syncRetainedDescendants(restoredSubtreeNodeMap, true);
      }
    }
    if (clearedDescendantKeys.length > 0) {
      const revertedKeySet = new Set<RowKey>(revertedKeys);
      for (let i = 0; i < clearedDescendantKeys.length; i++) {
        const key = clearedDescendantKeys[i]!;
        if (!revertedKeySet.has(key)) {
          revertedKeySet.add(key);
          revertedKeys.push(key);
        }
      }
    }
    if (rekeyedBatch.length > 0) {
      this.rekeyTrackingBatch(rekeyedBatch);
    }
    if (hasEffectiveRevert) {
      for (const [updatedKey, prevUpdatedRow] of this.updatedRowMap) {
        const latestRow = finalNodeMap.get(updatedKey);
        if (latestRow !== undefined && latestRow !== prevUpdatedRow) {
          this.updatedRowMap.set(updatedKey, latestRow);
        }
      }
    }
    if (rekeyed.length > 0) {
      this.rebuildSourceIndexMap();
    }
    if (invalidatedKeys.length > 0) {
      this.opts.clearMinHeights(invalidatedKeys);
    }
    if (isFullRevert) {
      this.updatedRowMap.clear();
      this.originalRowMap.clear();
      this.originalRowSeq.clear();
      this.originalFieldMap.clear();
      this.anchoredOriginalFields.clear();
      this.anchorChildToParents.clear();
    }
    if (hasEffectiveRevert && rekeyed.length === 0) {
      this.opts.onTransactionCommitted();
      if (this.dataGeneration !== gen) return;
      if (isFullRevert) {
        this.opts.onFullRevert([]);
      } else if (revertedKeys.length > 0) {
        this.opts.onRowsReverted?.(revertedKeys, []);
      }
      if (this.dataGeneration !== gen) return;
    } else {
      if (isFullRevert) {
        this.opts.onFullRevert(rekeyed);
      } else if (revertedKeys.length > 0) {
        this.opts.onRowsReverted?.(revertedKeys, rekeyed);
      }
      if (this.dataGeneration !== gen) return;
      if (hasEffectiveRevert) {
        this.opts.onTransactionCommitted();
      } else {
        this.opts.onDataMutated();
        this.opts.renderSync();
        this.opts.refreshStatusBar();
      }
      if (this.dataGeneration !== gen) return;
    }
    if (!this.opts.hasValidator || this.opts.hasValidator()) {
      const revalidatedKeys = new Set<RowKey>();
      for (let i = 0; i < pendingRevalidations.length; i++) {
        if (this.dataGeneration !== gen) return;
        const { key, row, fallbackIdx } = pendingRevalidations[i]!;
        revalidatedKeys.add(key);
        this.opts.revalidateRowIfNeeded(
          row,
          this.getRowDisplayIndex(key, fallbackIdx),
          key,
        );
      }
      if (hasEffectiveRevert && revertedSubtreeRoots.length > 0 && this.dataGeneration === gen) {
        const changedDescendantMap = new Map<RowKey, Row>();
        for (let i = 0; i < revertedSubtreeRoots.length; i++) {
          const ancestorRow = finalNodeMap.get(revertedSubtreeRoots[i]!);
          if (ancestorRow !== undefined) {
            this.collectSubtreeNodeMap(
              (ancestorRow as Record<string, unknown>)[childrenField],
              childrenField,
              changedDescendantMap,
            );
          }
        }
        if (changedDescendantMap.size > 0) {
          this.revalidateChangedDescendants(initialLocMap, changedDescendantMap, revalidatedKeys);
        }
      }
    }
  }

  /**
   * 当行主键原地变更（如草稿行回填真实 ID）时，迁移全套脏追踪集合避免产生孤儿记录
   * @param oldKey 变更前旧主键
   * @param newKey 变更后新主键
   * @param nextRow 最新行对象
   */
  private rekeyTracking(oldKey: RowKey, newKey: RowKey, nextRow: Row): void {
    if (this.insertedKeys.delete(oldKey)) {
      this.insertedKeys.add(newKey);
    }
    if (this.updatedRowMap.delete(oldKey)) {
      this.updatedRowMap.set(newKey, nextRow);
    }
    const origRow = this.originalRowMap.get(oldKey);
    if (origRow !== undefined) {
      this.originalRowMap.delete(oldKey);
      this.originalRowMap.set(newKey, origRow);
    }
    const origSeq = this.originalRowSeq.get(oldKey);
    if (origSeq !== undefined) {
      this.originalRowSeq.delete(oldKey);
      this.originalRowSeq.set(newKey, origSeq);
    }
    const origFields = this.originalFieldMap.get(oldKey);
    if (origFields !== undefined) {
      this.originalFieldMap.delete(oldKey);
      this.originalFieldMap.set(newKey, origFields);
    }
    const anchoredFields = this.anchoredOriginalFields.get(oldKey);
    if (anchoredFields !== undefined) {
      this.unlinkParentAnchors(oldKey, anchoredFields);
      this.anchoredOriginalFields.delete(oldKey);
      this.anchoredOriginalFields.set(newKey, anchoredFields);
      for (const entry of anchoredFields.values()) {
        this.linkParentAnchors(newKey, entry.anchors);
      }
    }
    if (this.anchorChildToParents.has(oldKey)) {
      this.migrateAnchoredEntriesByKeyMap(new Map([[oldKey, newKey]]));
    }
    const srcIdx = this.sourceIndexMap.get(oldKey);
    if (srcIdx !== undefined) {
      this.sourceIndexMap.delete(oldKey);
      this.sourceIndexMap.set(newKey, srcIdx);
    }
    if (this.sourceTreeLocMap) {
      const loc = this.sourceTreeLocMap.get(oldKey);
      if (loc !== undefined) {
        this.sourceTreeLocMap.delete(oldKey);
        this.sourceTreeLocMap.set(newKey, loc);
      }
      for (const entry of this.sourceTreeLocMap.values()) {
        if (entry.parentKey === oldKey) {
          entry.parentKey = newKey;
        }
      }
    }
  }

  /**
   * 批量执行行级增删改事务，同步脏追踪、校验、选择态清理与模型重建。
   * 注意：无 `rowKey`（隐式键）模式下，`update` 需传入原行对象引用；如需按主键传入局部字段补丁请使用 `updateRow(rowKey, patch)`。
   * @param tx 事务载荷（支持 remove / update / add 组合）
   */
  applyTransaction(tx: GridDataTransaction<Row>): void {
    if (this.opts.isTreeActive()) {
      this.applyTreeTransaction(tx);
      return;
    }
    let changed = false;

    if (tx.remove && tx.remove.length > 0) {
      const removeSet = new Set<RowKey>(tx.remove);
      const removedKeys: RowKey[] = [];
      const nextSourceRows = this.opts.getSourceRows().filter((row, idx) => {
        const key = this.opts.getRowKey(row, idx);
        if (removeSet.has(key)) {
          if (!this.insertedKeys.has(key)) {
            this.removedRows.push(row);
            this.removedKeySet.add(key);
          }
          this.insertedKeys.delete(key);
          this.updatedRowMap.delete(key);
          this.originalRowMap.delete(key);
          this.originalRowSeq.delete(key);
          this.originalFieldMap.delete(key);
          removedKeys.push(key);
          changed = true;
          return false;
        }
        return true;
      });
      this.opts.setSourceRows(nextSourceRows);
      if (removedKeys.length > 0) {
        const gen = this.dataGeneration;
        this.opts.onRowsRemoved(removedKeys);
        if (this.dataGeneration !== gen) return;
      }
    }

    const flatUpdated: Array<{ key: RowKey; row: Row; srcIdx: number }> = [];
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
          const nextRec = nextRow as Record<string, unknown>;
          const targetRec = target as Record<string, unknown>;
          const nextEntries = Object.entries(nextRec);
          if (!this.insertedKeys.has(key)) {
            if (!this.originalRowMap.has(key)) {
              this.originalRowMap.set(key, target);
              this.originalRowSeq.set(key, ++this.editSeq);
            }
            for (let j = 0; j < nextEntries.length; j++) {
              const [field, newValue] = nextEntries[j]!;
              const oldValue = targetRec[field];
              if (oldValue !== newValue) {
                this.recordOriginalField(key, field, oldValue);
              }
            }
          }
          const mergedRow = {
            ...targetRec,
            ...nextRec,
          } as Row;
          inheritAutoRowKey(target, mergedRow);
          sourceRows[srcIdx] = mergedRow;
          this.markUpdated(key, mergedRow);
          const displayIdx = this.opts.getRenderIndex(key);
          this.opts.invalidateMeasuredRow(displayIdx, key);
          this.opts.markRowDirty(key);
          flatUpdated.push({ key, row: mergedRow, srcIdx });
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
      const gen = this.dataGeneration;
      this.opts.onTransactionCommitted();
      if (this.dataGeneration !== gen) return;
      for (let i = 0; i < flatUpdated.length; i++) {
        if (this.dataGeneration !== gen) return;
        const { key, row, srcIdx } = flatUpdated[i]!;
        this.opts.revalidateRowIfNeeded(
          row,
          this.getRowDisplayIndex(key, srcIdx),
          key,
        );
      }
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
    const isFullRevert = !rowKeys || rowKeys.length === 0;
    const targets = isFullRevert
      ? [...new Set([...this.originalRowMap.keys(), ...this.originalFieldMap.keys()])]
      : [...new Set(rowKeys)];

    if (this.opts.isTreeActive()) {
      this.revertTreeData(targets, isFullRevert);
      return;
    }

    const planned: Array<{
      rowKey: RowKey;
      origRow: Row | undefined;
      currentRow: Row | undefined;
      renderIdx: number | undefined;
      item: GridDataRenderItem<Row> | null;
      revertedKey: RowKey;
    }> = [];
    const plannedRekeys: GridRowRekeyEntry[] = [];

    for (let i = 0; i < targets.length; i++) {
      const rowKey = targets[i]!;
      const origRow = this.originalRowMap.get(rowKey);
      const renderIdx = this.opts.getRenderIndex(rowKey);
      const item = renderIdx !== undefined ? this.opts.getDataAtRenderIndex(renderIdx) : null;
      const found = item ?? this.getRowByKey(rowKey);
      const currentRow = found?.row;
      let revertedKey = rowKey;
      if (origRow && currentRow) {
        const keyIndex = found ? found.dataIndex : -1;
        revertedKey = this.opts.getRowKey(origRow, keyIndex);
        if (revertedKey !== rowKey) {
          plannedRekeys.push({ prevKey: rowKey, nextKey: revertedKey });
        }
      }
      planned.push({
        rowKey,
        origRow,
        currentRow,
        renderIdx,
        item,
        revertedKey,
      });
    }

    if (plannedRekeys.length > 0 && this.hasKeyCollision(plannedRekeys)) {
      return;
    }

    const invalidatedKeys: RowKey[] = [];
    const revertedKeys: RowKey[] = [];
    const rekeyed: GridRowRekeyEntry[] = [];
    const pendingRevalidations: Array<{ key: RowKey; row: Row; fallbackIdx: number }> = [];

    for (let i = 0; i < planned.length; i++) {
      const { rowKey, origRow, currentRow, renderIdx, item, revertedKey } = planned[i]!;
      if (origRow && currentRow) {
        this.replaceRowRef(rowKey, currentRow, origRow);
        if (revertedKey !== rowKey) {
          rekeyed.push({ prevKey: rowKey, nextKey: revertedKey });
        }
        if (this.opts.invalidateRevertedRowHeight(renderIdx, rowKey)) {
          invalidatedKeys.push(rowKey);
        }
        if (
          revertedKey !== rowKey &&
          this.opts.invalidateRevertedRowHeight(renderIdx, revertedKey)
        ) {
          invalidatedKeys.push(revertedKey);
        }
        if (renderIdx !== undefined) {
          this.opts.markRowDirty(revertedKey);
        }
        pendingRevalidations.push({
          key: revertedKey,
          row: origRow,
          fallbackIdx: item ? item.dataIndex : -1,
        });
        revertedKeys.push(rowKey);
      }
      this.originalRowMap.delete(rowKey);
      this.originalRowSeq.delete(rowKey);
      this.originalFieldMap.delete(rowKey);
      this.removeAnchoredParent(rowKey);
      this.updatedRowMap.delete(rowKey);
    }

    if (rekeyed.length > 0) {
      this.rebuildSourceIndexMap();
    }
    if (invalidatedKeys.length > 0) {
      this.opts.clearMinHeights(invalidatedKeys);
    }
    const gen = this.dataGeneration;
    if (isFullRevert) {
      this.updatedRowMap.clear();
      this.originalRowMap.clear();
      this.originalRowSeq.clear();
      this.originalFieldMap.clear();
      this.anchoredOriginalFields.clear();
      this.anchorChildToParents.clear();
      this.opts.onFullRevert(rekeyed);
    } else if (revertedKeys.length > 0) {
      this.opts.onRowsReverted?.(revertedKeys, rekeyed);
    }
    if (this.dataGeneration !== gen) return;
    if (!this.opts.hasValidator || this.opts.hasValidator()) {
      for (let i = 0; i < pendingRevalidations.length; i++) {
        if (this.dataGeneration !== gen) return;
        const { key, row, fallbackIdx } = pendingRevalidations[i]!;
        this.opts.revalidateRowIfNeeded(
          row,
          this.getRowDisplayIndex(key, fallbackIdx),
          key,
        );
      }
    }
    this.opts.onDataMutated();
    this.opts.renderSync();
    this.opts.refreshStatusBar();
  }
}
