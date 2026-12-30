import type { RowKey, TreeConfig, TreeRowMeta } from "./types";
import { isArray } from "./utils";

/** 树形展平结果 */
export interface TreeRebuildResult<Row> {
  /** 当前可见（祖先全展开）的行列表 */
  displayRows: Row[];
  /** 全量展平后的所有节点（含折叠子节点，用于 O(1) 选择统计与父子级联） */
  allNodes: Row[];
}

/**
 * 树形数据展平与折叠引擎（纯内存，零 DOM 依赖）：
 * 支持任意深度层级、同级排序、全部展开/收起及子孙主键索引（供级联勾选使用）。
 */
export class TreeModel<Row = Record<string, unknown>> {
  private active = false;
  private childrenField = "children";
  private customHasChildren?: (row: Row) => boolean;
  private defaultExpandAll = false;
  private defaultExpandedKeys?: readonly RowKey[];
  /** 是否已对首批非空树数据应用过默认展开配置（兼容异步 api 首屏加载） */
  private hasAppliedDefaults = false;
  private readonly expandedKeys = new Set<RowKey>();
  private readonly metaMap = new Map<RowKey, TreeRowMeta>();
  private readonly descendantKeysMap = new Map<RowKey, RowKey[]>();
  private allParentKeys: RowKey[] = [];

  /** 当前是否启用了树形模式 */
  isActive(): boolean {
    return this.active;
  }

  /**
   * 初始化树配置与默认展开状态。
   * @param roots 根节点列表
   * @param getRowKey 主键提取函数
   * @param config 树形配置
   */
  init(
    roots: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
    config?: TreeConfig<Row>,
  ): void {
    this.active = Boolean(config);
    this.childrenField = config?.childrenField ?? "children";
    this.customHasChildren = config?.hasChildren;
    this.defaultExpandAll = Boolean(config?.defaultExpandAll);
    this.defaultExpandedKeys = config?.defaultExpandedKeys;
    this.hasAppliedDefaults = false;
    this.expandedKeys.clear();
    this.metaMap.clear();
    this.descendantKeysMap.clear();
    this.allParentKeys = [];

    if (!this.active) return;

    if (roots.length > 0) {
      this.applyDefaults(roots, getRowKey);
    }
  }

  private applyDefaults(
    roots: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
  ): void {
    this.hasAppliedDefaults = true;
    this.collectParents(roots, getRowKey);
    if (this.defaultExpandAll) {
      for (let i = 0; i < this.allParentKeys.length; i++) {
        this.expandedKeys.add(this.allParentKeys[i]!);
      }
    } else if (this.defaultExpandedKeys) {
      for (let i = 0; i < this.defaultExpandedKeys.length; i++) {
        this.expandedKeys.add(this.defaultExpandedKeys[i]!);
      }
    }
  }

  private collectParents(
    nodes: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
  ): void {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const children = this.getChildren(node);
      const hasChildren =
        children.length > 0 || Boolean(this.customHasChildren?.(node));
      if (hasChildren) {
        this.allParentKeys.push(getRowKey(node, i));
        if (children.length > 0) {
          this.collectParents(children, getRowKey);
        }
      }
    }
  }

  private getChildren(node: Row): readonly Row[] {
    const raw = (node as Record<string, unknown>)[this.childrenField];
    return isArray(raw) ? (raw as Row[]) : [];
  }

  /**
   * 重建展平可见行、树形元数据与子孙索引。
   * @param roots 根节点列表
   * @param getRowKey 主键提取函数
   * @param sortComparator 可选同级比较器（排序仅对同级节点重排，不破坏父子关系）
   */
  rebuild(
    roots: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
    sortComparator?: (a: Row, b: Row) => number,
  ): TreeRebuildResult<Row> {
    this.metaMap.clear();
    this.descendantKeysMap.clear();
    this.allParentKeys = [];

    if (!this.active) {
      const list = sortComparator ? [...roots].sort(sortComparator) : [...roots];
      return { displayRows: list, allNodes: list };
    }

    if (!this.hasAppliedDefaults && roots.length > 0) {
      this.applyDefaults(roots, getRowKey);
      this.allParentKeys = [];
    }

    const displayRows: Row[] = [];
    const allNodes: Row[] = [];

    const walk = (
      nodes: readonly Row[],
      level: number,
      parentKey: RowKey | null,
      ancestorExpanded: boolean,
    ): RowKey[] => {
      const ordered = sortComparator && nodes.length > 1 ? [...nodes].sort(sortComparator) : nodes;
      const subtreeKeys: RowKey[] = [];

      for (let i = 0; i < ordered.length; i++) {
        const node = ordered[i]!;
        const key = getRowKey(node, allNodes.length);
        allNodes.push(node);
        subtreeKeys.push(key);

        const children = this.getChildren(node);
        const hasChildren =
          children.length > 0 || Boolean(this.customHasChildren?.(node));
        if (hasChildren) {
          this.allParentKeys.push(key);
        }
        const isExpanded = hasChildren && this.expandedKeys.has(key);

        this.metaMap.set(key, {
          level,
          parentKey,
          hasChildren,
          isExpanded,
          childCount: children.length,
        });

        if (ancestorExpanded) {
          displayRows.push(node);
        }

        if (children.length > 0) {
          const desc = walk(children, level + 1, key, ancestorExpanded && isExpanded);
          this.descendantKeysMap.set(key, desc);
          for (let j = 0; j < desc.length; j++) {
            subtreeKeys.push(desc[j]!);
          }
        }
      }

      return subtreeKeys;
    };

    walk(roots, 0, null, true);
    return { displayRows, allNodes };
  }

  /**
   * 切换或显式设置某节点的展开状态。
   * @param rowKey 目标节点主键
   * @param expanded 可选目标状态，不传则自动取反
   */
  toggle(rowKey: RowKey, expanded?: boolean): boolean {
    const meta = this.metaMap.get(rowKey);
    if (!meta || !meta.hasChildren) return false;
    const current = this.expandedKeys.has(rowKey);
    const next = expanded ?? !current;
    if (next === current) return false;
    if (next) {
      this.expandedKeys.add(rowKey);
    } else {
      this.expandedKeys.delete(rowKey);
    }
    return true;
  }

  /** 展开全部父节点，返回状态是否变化 */
  expandAll(): boolean {
    if (!this.active || this.allParentKeys.length === 0) return false;
    const prevSize = this.expandedKeys.size;
    for (let i = 0; i < this.allParentKeys.length; i++) {
      this.expandedKeys.add(this.allParentKeys[i]!);
    }
    return this.expandedKeys.size !== prevSize;
  }

  /** 收起全部父节点，返回状态是否变化 */
  collapseAll(): boolean {
    if (!this.active || this.expandedKeys.size === 0) return false;
    this.expandedKeys.clear();
    return true;
  }

  /** 获取节点树形元数据 */
  getMeta(rowKey: RowKey): TreeRowMeta | null {
    return this.metaMap.get(rowKey) ?? null;
  }

  /** 获取某节点的所有子孙节点主键 */
  getDescendantKeys(rowKey: RowKey): readonly RowKey[] {
    return this.descendantKeysMap.get(rowKey) ?? [];
  }

  /** 获取当前全部已展开节点主键 */
  getExpandedKeys(): RowKey[] {
    return [...this.expandedKeys];
  }

  /** 两阶段原子迁移已展开父节点主键（防止树父节点修改主键或互换主键后意外折叠） */
  rekeyBatch(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): void {
    if (!this.active || this.expandedKeys.size === 0 || pairs.length === 0) return;
    const toAdd: RowKey[] = [];
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey && this.expandedKeys.has(prevKey)) {
        toAdd.push(nextKey);
      }
    }
    if (toAdd.length === 0) return;
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey) {
        this.expandedKeys.delete(prevKey);
      }
    }
    for (let i = 0; i < toAdd.length; i++) {
      this.expandedKeys.add(toAdd[i]!);
    }
  }
}
