import type { ColumnDefaults, ColumnDef, ColumnFilterConfig, ColumnStateSnapshot } from "./types";
import { isBoolean, isNumber } from "./utils";

const DEFAULT_COLUMN_WIDTH = 120;
const DEFAULT_MIN_COLUMN_WIDTH = 50;
const MIN_CENTER_VIEWPORT_WIDTH = 80;

/** 叶子列的祖先分组表头节点信息 */
export interface HeaderAncestor<Row = Record<string, unknown>> {
  /** 分组列 ID */
  id: string;
  /** 分组表头标题 */
  title: string;
  /** 分组问号提示 */
  titleHelp?: string;
  /** 分组标题对齐方式 */
  align?: "left" | "center" | "right";
  /** 原始分组列定义 */
  def: ColumnDef<Row>;
}

/** 可视区间内合并后的多级表头分组单元格描述 */
export interface HeaderGroupCell<Row = Record<string, unknown>> {
  /** 分组列 ID */
  id: string;
  /** 分组表头标题 */
  title: string;
  /** 分组问号提示 */
  titleHelp?: string;
  /** 分组标题对齐方式 */
  align?: "left" | "center" | "right";
  /** 所属层级（0 为最顶层） */
  level: number;
  /** 在当前区域渲染列切片中的起始下标（0-based） */
  startIndex: number;
  /** 在当前区域渲染列切片中的结束下标（0-based） */
  endIndex: number;
  /** 横向跨越叶子列数 */
  colSpan: number;
  /** 当前可见范围内合计像素宽度 */
  width: number;
  /** 原始分组列定义 */
  def: ColumnDef<Row>;
}

/** 编译并完成布局计算的列元数据 */
export interface LayoutColumn<Row = Record<string, unknown>> {
  /** 列唯一 ID */
  colId: string;
  /** 原始列定义 */
  def: ColumnDef<Row>;
  /** 经过自动分配或拖拽后的实际渲染宽度 */
  width: number;
  /** 最小宽度限制 */
  minWidth: number;
  /** 解析后的水平对齐方式（内置功能列未显式配置时保持 undefined 以沿用各自默认居中规则） */
  align: "left" | "center" | "right" | undefined;
  /** 解析后的是否允许拖拽调宽 */
  resizable: boolean;
  /** 解析后的是否允许排序 */
  sortable: boolean;
  /** 解析后的列筛选配置 */
  filter: boolean | ColumnFilterConfig<Row>;
  /** 解析后的表头可编辑图标配置 */
  editIcon: boolean | string;
  /** 弹性分配权重 */
  flex: number;
  /** 是否显式固定列宽（或经用户拖拽调整） */
  hasExplicitWidth: boolean;
  /** 生效中的固定方向（窄屏自动降级后会变为 null） */
  fixed: "left" | "right" | null;
  /** 用户配置的原始固定方向 */
  configuredFixed: "left" | "right" | null;
  /** 粘性定位偏移量（left 或 right 像素值） */
  stickyOffset: number;
  /** 在中间非固定列数组中的下标，固定列为 -1 */
  centerIndex: number;
  /** 从顶层到直接父级的分组祖先链 */
  headerAncestors: readonly HeaderAncestor<Row>[];
}

/** X 轴可见列区间计算结果 */
export interface VisibleCenterRange {
  /** 中间列起始下标 */
  startIndex: number;
  /** 中间列结束下标（包含；无中间列时为 -1） */
  endIndex: number;
  /** 左侧未渲染中间列的空白占位宽度 */
  leftSpacerWidth: number;
  /** 右侧未渲染中间列的空白占位宽度 */
  rightSpacerWidth: number;
}

interface InternalLeaf<Row> {
  colId: string;
  def: ColumnDef<Row>;
  minWidth: number;
  flex: number;
  headerAncestors: readonly HeaderAncestor<Row>[];
  widthOverride?: number;
  visibleOverride?: boolean;
  fixedOverride?: "left" | "right" | null;
  sortOrder?: "asc" | "desc" | null;
}

/**
 * 统一列模型：负责叶子列提取、自动分配与窄屏保护、左右固定分组与 500 列横向二分虚拟化。
 */
export class ColumnModel<Row = Record<string, unknown>> {
  private sourceColumns: ColumnDef<Row>[] = [];
  private allLeaves: InternalLeaf<Row>[] = [];
  private leafMap = new Map<string, InternalLeaf<Row>>();
  private layoutColMap = new Map<string, LayoutColumn<Row>>();

  private leftCols: LayoutColumn<Row>[] = [];
  private centerCols: LayoutColumn<Row>[] = [];
  private rightCols: LayoutColumn<Row>[] = [];
  private visibleCols: LayoutColumn<Row>[] = [];
  private displayCols: LayoutColumn<Row>[] = [];

  private centerPrefixWidths = new Float64Array(1);
  private leftWidth = 0;
  private centerWidth = 0;
  private rightWidth = 0;
  private fullWidth = 0;
  private lastViewportWidth = 0;
  private headerDepth = 1;
  private fitColumns: boolean;
  private defaults: ColumnDefaults<Row>;
  private autoColSeq = 0;

  constructor(options?: { fit?: boolean; defaults?: ColumnDefaults<Row> }) {
    this.fitColumns = Boolean(options?.fit);
    this.defaults = { ...options?.defaults };
  }

  private computeLeafMinWidth(col: ColumnDef<Row>): number {
    if (isNumber(col.minWidth)) return col.minWidth;
    if (col.type && col.type !== "seq") return 48;
    if (col.type === "seq") return DEFAULT_MIN_COLUMN_WIDTH;
    return isNumber(this.defaults.minWidth) && this.defaults.minWidth > 0
      ? this.defaults.minWidth
      : DEFAULT_MIN_COLUMN_WIDTH;
  }

  /** 动态批量更新表格级全局列默认配置，返回是否有任意项发生变化 */
  setDefaults(patch: Partial<ColumnDefaults<Row>>): boolean {
    let changed = false;
    const keys: Array<keyof ColumnDefaults<Row>> = [
      "align",
      "resizable",
      "sortable",
      "minWidth",
      "filter",
      "editIcon",
    ];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      if (k in patch && !Object.is(this.defaults[k], patch[k])) {
        (this.defaults as Record<string, unknown>)[k] = patch[k];
        changed = true;
      }
    }
    if (!changed) return false;
    if ("minWidth" in patch) {
      for (let i = 0; i < this.allLeaves.length; i++) {
        const leaf = this.allLeaves[i]!;
        leaf.minWidth = this.computeLeafMinWidth(leaf.def);
        if (leaf.widthOverride !== undefined && leaf.widthOverride < leaf.minWidth) {
          leaf.widthOverride = leaf.minWidth;
        }
      }
    }
    this.layout(this.lastViewportWidth);
    return true;
  }

  /** 动态开关列自动撑满容器宽度 */
  setFit(fit: boolean): void {
    if (this.fitColumns !== fit) {
      this.fitColumns = fit;
      if (this.lastViewportWidth > 0) {
        this.layout(this.lastViewportWidth);
      }
    }
  }

  /** 为没有手写 id 的列按 field / type / title 自动推导唯一标识 */
  private buildUniqueColId(col: ColumnDef<Row>, usedIds: Set<string>): string {
    const rawBase =
      (col.field && col.field.trim()) ||
      col.type ||
      (col.title && col.title.trim()) ||
      `col_${this.autoColSeq++}`;
    let key = rawBase;
    let suffix = 2;
    while (usedIds.has(key)) {
      key = `${rawBase}_${suffix++}`;
    }
    usedIds.add(key);
    return key;
  }

  /**
   * 注入列定义并完成初次布局。
   * @param columns 树形或平铺列定义
   * @param viewportWidth 当前视口宽度
   */
  setColumns(columns: ColumnDef<Row>[], viewportWidth = this.lastViewportWidth): void {
    this.sourceColumns = [...columns];
    this.allLeaves = [];
    this.leafMap.clear();
    this.autoColSeq = 0;
    const usedIds = new Set<string>();
    this.collectLeaves(columns, undefined, [], usedIds);
    this.layout(viewportWidth);
  }

  private collectLeaves(
    columns: ColumnDef<Row>[],
    inheritedFixed: "left" | "right" | undefined,
    ancestors: readonly HeaderAncestor<Row>[],
    usedIds: Set<string>,
  ): void {
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i]!;
      const effectiveFixed = col.fixed ?? inheritedFixed;
      if (col.children && col.children.length > 0) {
        if (col.visible === false) continue;
        const groupId = this.buildUniqueColId(col, usedIds);
        const nextAncestors: HeaderAncestor<Row>[] = [
          ...ancestors,
          {
            id: groupId,
            title: col.title,
            titleHelp: col.titleHelp,
            align: col.align,
            def: col,
          },
        ];
        this.collectLeaves(col.children, effectiveFixed, nextAncestors, usedIds);
        continue;
      }

      const colId = this.buildUniqueColId(col, usedIds);
      const leaf: InternalLeaf<Row> = {
        colId,
        def: effectiveFixed && col.fixed !== effectiveFixed ? { ...col, fixed: effectiveFixed } : col,
        minWidth: this.computeLeafMinWidth(col),
        flex: col.flex ?? 1,
        headerAncestors: ancestors,
      };
      this.allLeaves.push(leaf);
      this.leafMap.set(leaf.colId, leaf);
    }
  }

  /**
   * 根据视口宽度执行列宽自动分配、窄屏固定列降级与坐标预计算。
   * @param viewportWidth 当前容器可视宽度
   */
  layout(viewportWidth: number): void {
    this.lastViewportWidth = Math.max(0, viewportWidth);
    this.layoutColMap.clear();
    this.leftCols = [];
    this.centerCols = [];
    this.rightCols = [];
    this.visibleCols = [];
    this.displayCols = [];

    const activeLeaves: InternalLeaf<Row>[] = [];
    for (let i = 0; i < this.allLeaves.length; i++) {
      const leaf = this.allLeaves[i]!;
      const visible = leaf.visibleOverride ?? leaf.def.visible ?? true;
      if (visible) activeLeaves.push(leaf);
    }

    const baseWidths = new Float64Array(activeLeaves.length);
    const flexibleIndices: number[] = [];
    let totalBaseWidth = 0;
    let totalFlex = 0;

    for (let i = 0; i < activeLeaves.length; i++) {
      const leaf = activeLeaves[i]!;
      const explicitWidth = leaf.widthOverride ?? leaf.def.width;
      const utilityDefaultWidth = leaf.def.type === "seq" ? 56 : 48;
      const base = isNumber(explicitWidth)
        ? Math.max(leaf.minWidth, explicitWidth)
        : leaf.def.type
          ? Math.max(leaf.minWidth, leaf.def.minWidth ?? utilityDefaultWidth)
          : Math.max(leaf.minWidth, leaf.def.minWidth ?? this.defaults.minWidth ?? DEFAULT_COLUMN_WIDTH);
      baseWidths[i] = base;
      totalBaseWidth += base;
      if (!isNumber(explicitWidth) && (!leaf.def.type || isNumber(leaf.def.flex))) {
        flexibleIndices.push(i);
        totalFlex += leaf.flex;
      }
    }

    let distributeIndices = flexibleIndices;
    let distributeFlex = totalFlex;

    if (
      this.lastViewportWidth > 0 &&
      totalBaseWidth < this.lastViewportWidth &&
      distributeIndices.length === 0 &&
      this.fitColumns
    ) {
      const collectFitCandidates = (allowFixed: boolean): { indices: number[]; flex: number } => {
        const indices: number[] = [];
        let flexSum = 0;
        for (let i = 0; i < activeLeaves.length; i++) {
          const leaf = activeLeaves[i]!;
          if (leaf.def.type || isNumber(leaf.widthOverride)) continue;
          const fixed =
            leaf.fixedOverride !== undefined ? leaf.fixedOverride : (leaf.def.fixed ?? null);
          if (!allowFixed && fixed !== null) continue;
          indices.push(i);
          flexSum += leaf.flex;
        }
        return { indices, flex: flexSum };
      };
      const primary = collectFitCandidates(false);
      const chosen = primary.indices.length > 0 ? primary : collectFitCandidates(true);
      distributeIndices = chosen.indices;
      distributeFlex = chosen.flex;
    }

    if (
      this.lastViewportWidth > 0 &&
      totalBaseWidth < this.lastViewportWidth &&
      distributeIndices.length > 0 &&
      distributeFlex > 0
    ) {
      const extraSpace = this.lastViewportWidth - totalBaseWidth;
      let distributed = 0;
      for (let i = 0; i < distributeIndices.length; i++) {
        const idx = distributeIndices[i]!;
        const leaf = activeLeaves[idx]!;
        const isLast = i === distributeIndices.length - 1;
        const share = isLast
          ? extraSpace - distributed
          : Math.floor((extraSpace * leaf.flex) / distributeFlex);
        distributed += share;
        baseWidths[idx] = (baseWidths[idx] ?? 0) + share;
      }
    }

    let rawLeftWidth = 0;
    let rawRightWidth = 0;
    const configuredFixedList: Array<"left" | "right" | null> = [];
    for (let i = 0; i < activeLeaves.length; i++) {
      const leaf = activeLeaves[i]!;
      const fixed =
        leaf.fixedOverride !== undefined ? leaf.fixedOverride : (leaf.def.fixed ?? null);
      configuredFixedList.push(fixed);
      const w = baseWidths[i] ?? DEFAULT_COLUMN_WIDTH;
      if (fixed === "left") rawLeftWidth += w;
      else if (fixed === "right") rawRightWidth += w;
    }

    const degradeFixed =
      this.lastViewportWidth > 0 &&
      rawLeftWidth + rawRightWidth >= this.lastViewportWidth - MIN_CENTER_VIEWPORT_WIDTH;

    let maxDepth = 1;
    for (let i = 0; i < activeLeaves.length; i++) {
      const leaf = activeLeaves[i]!;
      const depth = leaf.headerAncestors.length + 1;
      if (depth > maxDepth) maxDepth = depth;
      const configuredFixed = configuredFixedList[i] ?? null;
      const effectiveFixed = degradeFixed ? null : configuredFixed;
      const explicitWidth = leaf.widthOverride ?? leaf.def.width;
      const def = leaf.def;
      const hasDataField = Boolean(def.field || (def.fields && def.fields.length > 0));
      const isDataCol = !def.type && hasDataField;
      const resolvedAlign =
        def.align !== undefined ? def.align : def.type ? undefined : (this.defaults.align ?? "left");
      const resolvedResizable =
        def.resizable !== undefined ? def.resizable : this.defaults.resizable !== false;
      const resolvedSortable =
        def.sortable !== undefined ? def.sortable : isDataCol ? Boolean(this.defaults.sortable) : false;
      const resolvedFilter =
        def.filter !== undefined ? def.filter : isDataCol ? (this.defaults.filter ?? false) : false;
      const resolvedEditIcon =
        this.defaults.editIcon === false
          ? false
          : def.editIcon !== undefined
            ? def.editIcon
            : isDataCol
              ? (this.defaults.editIcon ?? false)
              : false;
      const layoutCol: LayoutColumn<Row> = {
        colId: leaf.colId,
        def,
        width: baseWidths[i] ?? DEFAULT_COLUMN_WIDTH,
        minWidth: leaf.minWidth,
        align: resolvedAlign,
        resizable: resolvedResizable,
        sortable: resolvedSortable,
        filter: resolvedFilter,
        editIcon: resolvedEditIcon,
        flex: leaf.flex,
        hasExplicitWidth: isNumber(explicitWidth),
        fixed: effectiveFixed,
        configuredFixed,
        stickyOffset: 0,
        centerIndex: -1,
        headerAncestors: leaf.headerAncestors,
      };
      this.layoutColMap.set(layoutCol.colId, layoutCol);
      this.visibleCols.push(layoutCol);
      if (effectiveFixed === "left") {
        this.leftCols.push(layoutCol);
      } else if (effectiveFixed === "right") {
        this.rightCols.push(layoutCol);
      } else {
        layoutCol.centerIndex = this.centerCols.length;
        this.centerCols.push(layoutCol);
      }
    }

    let leftAcc = 0;
    for (let i = 0; i < this.leftCols.length; i++) {
      const col = this.leftCols[i]!;
      col.stickyOffset = leftAcc;
      leftAcc += col.width;
    }
    this.leftWidth = leftAcc;

    let rightAcc = 0;
    for (let i = this.rightCols.length - 1; i >= 0; i--) {
      const col = this.rightCols[i]!;
      col.stickyOffset = rightAcc;
      rightAcc += col.width;
    }
    this.rightWidth = rightAcc;

    this.centerPrefixWidths = new Float64Array(this.centerCols.length + 1);
    let centerAcc = 0;
    this.centerPrefixWidths[0] = 0;
    for (let i = 0; i < this.centerCols.length; i++) {
      centerAcc += this.centerCols[i]!.width;
      this.centerPrefixWidths[i + 1] = centerAcc;
    }
    this.centerWidth = centerAcc;
    this.fullWidth = this.leftWidth + this.centerWidth + this.rightWidth;
    this.displayCols = [...this.leftCols, ...this.centerCols, ...this.rightCols];
    this.headerDepth = maxDepth;
  }

  /** 获取当前可见列构成的最大表头层级深度（平铺单层表头为 1） */
  get maxHeaderDepth(): number {
    return this.headerDepth;
  }

  /**
   * 按分区计算可见叶子列切片上方的多级表头合并分组描述。
   * @param zone 所属区（左固定 / 中间滚动区 / 右固定）
   * @param startCol 中间区起始下标（仅 center 有效）
   * @param endCol 中间区结束下标（仅 center 有效）
   */
  getHeaderGroups(
    zone: "left" | "center" | "right",
    startCol = 0,
    endCol?: number,
  ): HeaderGroupCell<Row>[] {
    if (this.headerDepth <= 1) return [];
    const zoneCols =
      zone === "left" ? this.leftCols : zone === "right" ? this.rightCols : this.centerCols;
    if (zoneCols.length === 0) return [];

    const sliceStart = zone === "center" ? Math.max(0, startCol) : 0;
    const sliceEnd =
      zone === "center"
        ? Math.min(zoneCols.length - 1, endCol ?? zoneCols.length - 1)
        : zoneCols.length - 1;
    if (sliceEnd < sliceStart) return [];

    const slice = zoneCols.slice(sliceStart, sliceEnd + 1);
    const groups: HeaderGroupCell<Row>[] = [];
    const groupLevelCount = this.headerDepth - 1;

    for (let level = 0; level < groupLevelCount; level++) {
      let open: HeaderGroupCell<Row> | null = null;
      for (let i = 0; i < slice.length; i++) {
        const col = slice[i]!;
        const anc = col.headerAncestors[level];
        if (!anc) {
          open = null;
          continue;
        }
        if (open && open.id === anc.id && open.endIndex === i - 1) {
          open.endIndex = i;
          open.colSpan += 1;
          open.width += col.width;
        } else {
          open = {
            id: anc.id,
            title: anc.title,
            titleHelp: anc.titleHelp,
            align: anc.align,
            level,
            startIndex: i,
            endIndex: i,
            colSpan: 1,
            width: col.width,
            def: anc.def,
          };
          groups.push(open);
        }
      }
    }

    return groups;
  }

  /**
   * O(log C) 二分查找横向可视区内的中间非固定列区间及左右空白占位宽度。
   * @param scrollLeft 当前横向滚动偏移量
   * @param viewportWidth 当前视口宽度
   * @param overscan 前后缓冲列数（默认 2）
   */
  getVisibleCenterRange(
    scrollLeft: number,
    viewportWidth: number,
    overscan = 2,
  ): VisibleCenterRange {
    const count = this.centerCols.length;
    if (count === 0) {
      return {
        startIndex: 0,
        endIndex: -1,
        leftSpacerWidth: 0,
        rightSpacerWidth: 0,
      };
    }

    const centerViewportWidth = Math.max(1, viewportWidth - this.leftWidth - this.rightWidth);
    const startOffset = Math.max(0, scrollLeft);
    const endOffset = startOffset + centerViewportWidth;

    const rawStart = this.lowerBoundStart(startOffset);
    const rawEnd = this.upperBoundEnd(endOffset);

    const startIndex = Math.max(0, rawStart - overscan);
    const endIndex = Math.min(count - 1, rawEnd + overscan);

    const leftSpacerWidth = this.centerPrefixWidths[startIndex] ?? 0;
    const endPrefix = this.centerPrefixWidths[endIndex + 1] ?? this.centerWidth;
    const rightSpacerWidth = Math.max(0, this.centerWidth - endPrefix);

    return {
      startIndex,
      endIndex,
      leftSpacerWidth,
      rightSpacerWidth,
    };
  }

  private lowerBoundStart(target: number): number {
    let low = 0;
    let high = this.centerCols.length - 1;
    let ans = high;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const rightEdge = this.centerPrefixWidths[mid + 1] ?? 0;
      if (rightEdge > target) {
        ans = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    return ans;
  }

  private upperBoundEnd(target: number): number {
    let low = 0;
    let high = this.centerCols.length - 1;
    let ans = 0;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const leftEdge = this.centerPrefixWidths[mid] ?? 0;
      if (leftEdge < target) {
        ans = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return ans;
  }

  /**
   * 同固定分区内拖拽重排列顺序并触发重新布局（禁止跨左固定/中间/右固定区或移动功能控制列）。
   * @param sourceColId 被移动列 ID
   * @param targetColId 目标参照列 ID
   * @param position 放置在目标列之前或之后
   */
  reorderColumn(sourceColId: string, targetColId: string, position: "before" | "after"): boolean {
    if (sourceColId === targetColId) return false;
    const srcIdx = this.allLeaves.findIndex((l) => l.colId === sourceColId);
    const tgtIdx = this.allLeaves.findIndex((l) => l.colId === targetColId);
    if (srcIdx < 0 || tgtIdx < 0) return false;

    const srcLeaf = this.allLeaves[srcIdx]!;
    const tgtLeaf = this.allLeaves[tgtIdx]!;
    if (srcLeaf.def.type || tgtLeaf.def.type) return false;
    if (srcLeaf.def.draggable === false) return false;

    const srcFixed = srcLeaf.fixedOverride !== undefined ? srcLeaf.fixedOverride : (srcLeaf.def.fixed ?? null);
    const tgtFixed = tgtLeaf.fixedOverride !== undefined ? tgtLeaf.fixedOverride : (tgtLeaf.def.fixed ?? null);
    if (srcFixed !== tgtFixed) return false;

    this.allLeaves.splice(srcIdx, 1);
    const adjustedTargetIdx = this.allLeaves.findIndex((l) => l.colId === targetColId);
    if (adjustedTargetIdx < 0) return false;
    const insertIdx = position === "before" ? adjustedTargetIdx : adjustedTargetIdx + 1;
    this.allLeaves.splice(insertIdx, 0, srcLeaf);
    this.layout(this.lastViewportWidth);
    return true;
  }

  /** 获取当前全部叶子列 ID 排列顺序 */
  getColumnOrder(): string[] {
    return this.allLeaves.map((l) => l.colId);
  }

  /**
   * 拖拽或命令式修改单列宽度并重算布局。
   * @param colId 目标列 ID
   * @param width 新宽度（自动应用 minWidth 下限）
   */
  resizeColumn(colId: string, width: number): number {
    const leaf = this.leafMap.get(colId);
    if (!leaf) return 0;
    const nextWidth = Math.max(leaf.minWidth, Math.round(width));
    leaf.widthOverride = nextWidth;
    this.layout(this.lastViewportWidth);
    return this.layoutColMap.get(colId)?.width ?? nextWidth;
  }

  /**
   * 获取指定列在整行画布中的起始 X 坐标（用于横向滚动定位）。
   * @param colId 目标列 ID
   */
  getColumnOffset(colId: string): number | null {
    const col = this.layoutColMap.get(colId);
    if (!col) return null;
    if (col.fixed === "left") return col.stickyOffset;
    if (col.fixed === "right") {
      return this.fullWidth - col.stickyOffset - col.width;
    }
    return this.leftWidth + (this.centerPrefixWidths[col.centerIndex] ?? 0);
  }

  /** 获取当前左固定列列表 */
  getLeftColumns(): readonly LayoutColumn<Row>[] {
    return this.leftCols;
  }

  /** 获取当前中间非固定列列表 */
  getCenterColumns(): readonly LayoutColumn<Row>[] {
    return this.centerCols;
  }

  /** 获取当前右固定列列表 */
  getRightColumns(): readonly LayoutColumn<Row>[] {
    return this.rightCols;
  }

  /** 获取全部可见叶子列列表 */
  getVisibleColumns(): readonly LayoutColumn<Row>[] {
    return this.visibleCols;
  }

  /** 获取按实际视觉顺序排列的可见列列表（左固定 -> 中间 -> 右固定） */
  getDisplayColumns(): readonly LayoutColumn<Row>[] {
    return this.displayCols;
  }

  /**
   * O(log C) 根据视口本地 X 坐标定位对应的视觉展示列下标（左固定 -> 中间 -> 右固定）。
   * @param localX 相对于表格视口左边缘的 X 像素
   * @param scrollLeft 当前横向滚动偏移量
   * @param viewportWidth 当前视口宽度
   */
  getDisplayColumnIndexAtViewportX(
    localX: number,
    scrollLeft: number,
    viewportWidth: number,
  ): number {
    const totalCols = this.displayCols.length;
    if (totalCols === 0) return -1;

    if (this.leftCols.length > 0 && localX < this.leftWidth) {
      let acc = 0;
      for (let i = 0; i < this.leftCols.length; i++) {
        acc += this.leftCols[i]!.width;
        if (localX < acc) return i;
      }
      return this.leftCols.length - 1;
    }

    if (this.rightCols.length > 0 && viewportWidth > 0 && localX >= viewportWidth - this.rightWidth) {
      const rightStartX = viewportWidth - this.rightWidth;
      const offsetInRight = localX - rightStartX;
      let acc = 0;
      const baseIdx = this.leftCols.length + this.centerCols.length;
      for (let i = 0; i < this.rightCols.length; i++) {
        acc += this.rightCols[i]!.width;
        if (offsetInRight < acc) return baseIdx + i;
      }
      return totalCols - 1;
    }

    if (this.centerCols.length === 0) {
      return this.leftCols.length > 0 ? this.leftCols.length - 1 : 0;
    }

    const maxCenterX = Math.max(0, this.centerWidth - 0.001);
    const centerTargetX = Math.max(0, Math.min(maxCenterX, localX - this.leftWidth + scrollLeft));
    return this.leftCols.length + this.lowerBoundStart(centerTargetX);
  }

  /** 按 ID 查询已解析列信息 */
  getColumn(colId: string): LayoutColumn<Row> | undefined {
    return this.layoutColMap.get(colId);
  }

  /** 获取原始列定义 */
  getSourceColumns(): readonly ColumnDef<Row>[] {
    return this.sourceColumns;
  }

  /** 获取列总宽 */
  get totalWidth(): number {
    return this.fullWidth;
  }

  /** 获取左固定区总宽 */
  get leftTotalWidth(): number {
    return this.leftWidth;
  }

  /** 获取中间区总宽 */
  get centerTotalWidth(): number {
    return this.centerWidth;
  }

  /** 获取右固定区总宽 */
  get rightTotalWidth(): number {
    return this.rightWidth;
  }

  /** 导出当前列状态快照 */
  getColumnState(): ColumnStateSnapshot[] {
    return this.allLeaves.map((leaf, order) => {
      const layoutCol = this.layoutColMap.get(leaf.colId);
      const visible = leaf.visibleOverride ?? leaf.def.visible ?? true;
      const fixed =
        leaf.fixedOverride !== undefined ? leaf.fixedOverride : (leaf.def.fixed ?? null);
      return {
        id: leaf.colId,
        width: layoutCol?.width ?? leaf.widthOverride ?? leaf.def.width,
        visible,
        fixed,
        order,
        sortOrder: leaf.sortOrder ?? null,
      };
    });
  }

  /**
   * 应用列状态快照（恢复顺序、列宽、显隐与固定方向）。
   * @param state 列状态快照数组
   */
  applyColumnState(state: ColumnStateSnapshot[]): void {
    const stateMap = new Map<string, ColumnStateSnapshot>();
    for (let i = 0; i < state.length; i++) {
      const item = state[i]!;
      stateMap.set(item.id, item);
    }

    this.allLeaves.sort((a, b) => {
      const orderA = stateMap.get(a.colId)?.order ?? Number.MAX_SAFE_INTEGER;
      const orderB = stateMap.get(b.colId)?.order ?? Number.MAX_SAFE_INTEGER;
      return orderA - orderB;
    });

    for (let i = 0; i < this.allLeaves.length; i++) {
      const leaf = this.allLeaves[i]!;
      const snap = stateMap.get(leaf.colId);
      if (!snap) continue;
      if (isNumber(snap.width)) {
        leaf.widthOverride = snap.width;
      }
      if (isBoolean(snap.visible)) {
        leaf.visibleOverride = snap.visible;
      }
      if (snap.fixed !== undefined) {
        leaf.fixedOverride = snap.fixed;
      }
      if (snap.sortOrder !== undefined) {
        leaf.sortOrder = snap.sortOrder;
      }
    }

    this.layout(this.lastViewportWidth);
  }
}
