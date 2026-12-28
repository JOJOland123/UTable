import {
  isObject,
  type GridEventMap,
  type GridLocale,
  type PaginationConfig,
  type PaginationLayoutItem,
  type PaginationMode,
  type PaginationResetConfig,
  type PaginationState,
  type PaginationStickyConfig,
} from "../core";
import { PaginationBar } from "./PaginationBar";
import type { PopupLayerOptions } from "./popupLayer";

const DEFAULT_PAGE_SIZES = [10, 20, 50, 100];
const DEFAULT_PAGINATION_LAYOUT: PaginationLayoutItem[] = [
  "total",
  "sizes",
  "prev",
  "pager",
  "next",
  "jumper",
];

/** 分页配置变更后的影响标记 */
export interface PaginationPatchEffect {
  modeOrSliceChanged: boolean;
  seqChanged: boolean;
  shouldResetScrollTop: boolean;
  stickyChanged: boolean;
}

/** 分页变更事件载荷类型 */
export type PaginationChangePayload = Parameters<GridEventMap<unknown>["page-change"]>[0];

/** GridPaginationController 初始化参数 */
export interface GridPaginationControllerOptions {
  rootEl: HTMLDivElement;
  initialConfig: boolean | PaginationConfig | undefined;
  getLocale: () => GridLocale;
  getPopupLayerOptions: () => PopupLayerOptions;
  getDisplayRowCount: () => number;
  onResetScrollTop: () => void;
  onClientSliceChanged: () => void;
  onServerSeqChanged: () => void;
  onAfterPageMutation: () => void;
  onHeightChange: () => void;
  onEmitPageChange: (payload: PaginationChangePayload) => void;
}

/**
 * 表格分页状态机与分页条协调器
 * 封装全部分页状态字段、前端切片计算、页码重置策略与 PaginationBar 渲染桥接
 */
export class GridPaginationController<Row> {
  private readonly bar: PaginationBar;
  private readonly getDisplayRowCount: () => number;
  private readonly onResetScrollTop: () => void;
  private readonly onClientSliceChanged: () => void;
  private readonly onServerSeqChanged: () => void;
  private readonly onAfterPageMutation: () => void;
  private readonly onEmitPageChange: (payload: PaginationChangePayload) => void;

  private enabled: boolean;
  private mode: PaginationMode;
  private currentPage: number;
  private pageSize: number;
  private total: number;
  private pageSizes: number[];
  private layout: PaginationLayoutItem[];
  private align: "left" | "center" | "right";
  private hideOnSinglePage: boolean;
  private disabled: boolean;
  private sticky: boolean | PaginationStickyConfig | undefined;
  private autoScrollTop: boolean;
  private autoSeq: boolean;
  private resetPage: boolean | PaginationResetConfig | undefined;
  private hideBuiltin: boolean;

  constructor(options: GridPaginationControllerOptions) {
    this.getDisplayRowCount = options.getDisplayRowCount;
    this.onResetScrollTop = options.onResetScrollTop;
    this.onClientSliceChanged = options.onClientSliceChanged;
    this.onServerSeqChanged = options.onServerSeqChanged;
    this.onAfterPageMutation = options.onAfterPageMutation;
    this.onEmitPageChange = options.onEmitPageChange;

    const initObj = isObject(options.initialConfig) ? options.initialConfig : undefined;
    this.enabled = Boolean(options.initialConfig);
    this.mode = initObj?.mode ?? "server";
    this.currentPage = Math.max(1, Math.floor(initObj?.currentPage ?? 1));
    this.pageSize = Math.max(1, Math.floor(initObj?.pageSize ?? 20));
    this.total = Math.max(0, Math.floor(initObj?.total ?? 0));
    this.pageSizes =
      initObj?.pageSizes && initObj.pageSizes.length > 0
        ? initObj.pageSizes.slice()
        : DEFAULT_PAGE_SIZES.slice();
    this.layout =
      initObj?.layout && initObj.layout.length > 0
        ? initObj.layout.slice()
        : DEFAULT_PAGINATION_LAYOUT.slice();
    this.align = initObj?.align ?? "right";
    this.hideOnSinglePage = Boolean(initObj?.hideOnSinglePage);
    this.disabled = Boolean(initObj?.disabled);
    this.sticky = initObj?.sticky;
    this.autoScrollTop = initObj?.autoScrollTop !== false;
    this.autoSeq = initObj?.autoSeq !== false;
    this.resetPage = initObj?.resetPage;
    this.hideBuiltin = Boolean(initObj?.hideBuiltin);

    this.bar = new PaginationBar({
      rootEl: options.rootEl,
      getLocale: options.getLocale,
      getPopupLayerOptions: options.getPopupLayerOptions,
      onPageChange: (nextPage) => {
        if (!this.enabled) return;
        const snapBefore = this.getSnapshot();
        const clamped = Math.max(1, Math.min(snapBefore.pageCount, Math.floor(nextPage)));
        if (clamped === this.currentPage) return;
        this.currentPage = clamped;
        if (this.autoScrollTop) {
          this.onResetScrollTop();
        }
        if (this.mode === "client") {
          this.onClientSliceChanged();
        } else {
          this.renderBar();
          if (this.autoSeq) {
            this.onServerSeqChanged();
          }
        }
        this.onAfterPageMutation();
        this.emitPageChange("page");
      },
      onPageSizeChange: (nextSize) => {
        if (!this.enabled) return;
        const validSize = Math.max(1, Math.floor(nextSize));
        if (validSize === this.pageSize) return;
        this.pageSize = validSize;
        if (this.shouldResetOn("pageSize")) {
          this.currentPage = 1;
        } else {
          this.currentPage = this.getSnapshot().currentPage;
        }
        if (this.autoScrollTop) {
          this.onResetScrollTop();
        }
        if (this.mode === "client") {
          this.onClientSliceChanged();
        } else {
          this.renderBar();
          if (this.autoSeq) {
            this.onServerSeqChanged();
          }
        }
        this.onAfterPageMutation();
        this.emitPageChange("page-size");
      },
      onHeightChange: options.onHeightChange,
    });
  }

  /**
   * 判断指定操作是否触发重置回第 1 页
   * @param action 操作类型（search / filter / sort / pageSize / reload）
   * @returns 是否应重置页码
   */
  shouldResetOn(action: keyof PaginationResetConfig): boolean {
    if (!this.enabled || this.resetPage === false) return false;
    const defaults: Record<keyof PaginationResetConfig, boolean> = {
      search: true,
      filter: true,
      sort: false,
      pageSize: true,
      reload: false,
    };
    if (this.resetPage === true || this.resetPage === undefined) {
      return defaults[action];
    }
    return this.resetPage[action] ?? defaults[action];
  }

  /**
   * 按重置策略将页码重置为第 1 页
   * @param action 触发本次检查的操作类型
   * @returns 是否实际发生了页码重置
   */
  resetPageIfNeeded(action: keyof PaginationResetConfig): boolean {
    if (this.shouldResetOn(action) && this.currentPage !== 1) {
      this.currentPage = 1;
      return true;
    }
    return false;
  }

  /**
   * 获取当前分页状态只读快照
   * @returns 包含当前页、每页条数、总条数与总页数的快照对象
   */
  getSnapshot(): PaginationState {
    const effectiveTotal =
      this.enabled && this.mode === "client" ? this.getDisplayRowCount() : this.total;
    const pageCount = Math.max(1, Math.ceil(effectiveTotal / this.pageSize));
    const currentPage = this.enabled
      ? Math.max(1, Math.min(pageCount, this.currentPage))
      : 1;
    return {
      enabled: this.enabled,
      mode: this.mode,
      currentPage,
      pageSize: this.pageSize,
      total: effectiveTotal,
      pageCount,
    };
  }

  /**
   * 派发标准化的 page-change 事件
   * @param reason 触发分页变更的原因
   */
  emitPageChange(reason: "page" | "page-size" | "reset"): void {
    const snap = this.getSnapshot();
    this.onEmitPageChange({
      currentPage: snap.currentPage,
      pageSize: snap.pageSize,
      total: snap.total,
      pageCount: snap.pageCount,
      reason,
    });
  }

  /** 计算序号列的起始编号（跨页连续序号或从 1 开始） */
  getSeqStart(): number {
    return this.enabled && this.autoSeq ? (this.currentPage - 1) * this.pageSize + 1 : 1;
  }

  /** 获取当前生效的吸底置底分页配置 */
  getStickyConfig(): boolean | PaginationStickyConfig | undefined {
    return this.enabled ? this.sticky : undefined;
  }

  /** 当前是否开启翻页自动回顶 */
  isAutoScrollTopEnabled(): boolean {
    return this.autoScrollTop;
  }

  /** 当前是否处于前端切片分页模式 */
  isClientMode(): boolean {
    return this.enabled && this.mode === "client";
  }

  /** 重新渲染内置分页条 DOM */
  renderBar(): void {
    const snap = this.getSnapshot();
    this.bar.render({
      enabled: this.enabled,
      state: snap,
      pageSizes: this.pageSizes,
      layout: this.layout,
      align: this.align,
      hideOnSinglePage: this.hideOnSinglePage,
      disabled: this.disabled,
      hideBuiltin: this.hideBuiltin,
    });
  }

  /**
   * 根据当前分页模式对展示行列表执行切片并同步分页条视图
   * @param displayRows 排序与筛选后的全量展示行
   * @returns 当前页应渲染的行数组
   */
  sliceDisplayRows(displayRows: Row[]): Row[] {
    let nextRendered: Row[];
    if (this.enabled && this.mode === "client") {
      this.total = displayRows.length;
      const pageCount = Math.max(1, Math.ceil(this.total / this.pageSize));
      if (this.currentPage > pageCount) {
        this.currentPage = pageCount;
      } else if (this.currentPage < 1) {
        this.currentPage = 1;
      }
      const start = (this.currentPage - 1) * this.pageSize;
      nextRendered = displayRows.slice(start, start + this.pageSize);
    } else {
      nextRendered = displayRows;
    }
    this.renderBar();
    return nextRendered;
  }

  /**
   * 前端分页模式下根据目标行在 displayRows 中的下标自动翻到对应页
   * @param displayIndex 目标行在 displayRows 中的索引
   * @returns 是否发生了跨页跳转
   */
  jumpToClientRowIndex(displayIndex: number): boolean {
    if (!this.enabled || this.mode !== "client" || displayIndex < 0) return false;
    const targetPage = Math.floor(displayIndex / this.pageSize) + 1;
    if (targetPage === this.currentPage) return false;
    this.currentPage = targetPage;
    return true;
  }

  /**
   * 增量更新分页配置并返回各维度影响标记
   * @param patch 布尔开关或增量分页配置补丁
   * @returns 变更对切片、序号、滚动与吸底模式的影响标记
   */
  applyPatch(patch: boolean | Partial<PaginationConfig>): PaginationPatchEffect {
    const prevEnabled = this.enabled;
    const prevMode = this.mode;
    const prevPage = this.currentPage;
    const prevSize = this.pageSize;
    const prevSticky = this.sticky;

    if (patch === false) {
      this.enabled = false;
      this.sticky = undefined;
    } else if (patch === true) {
      this.enabled = true;
    } else {
      this.enabled = true;
      if (patch.mode !== undefined) this.mode = patch.mode;
      if (patch.currentPage !== undefined) {
        this.currentPage = Math.max(1, Math.floor(patch.currentPage));
      }
      if (patch.pageSize !== undefined) {
        this.pageSize = Math.max(1, Math.floor(patch.pageSize));
      }
      if (patch.total !== undefined) {
        this.total = Math.max(0, Math.floor(patch.total));
      }
      if (patch.pageSizes !== undefined && patch.pageSizes.length > 0) {
        this.pageSizes = patch.pageSizes.slice();
      }
      if (patch.layout !== undefined && patch.layout.length > 0) {
        this.layout = patch.layout.slice();
      }
      if (patch.align !== undefined) this.align = patch.align;
      if (patch.hideOnSinglePage !== undefined) {
        this.hideOnSinglePage = patch.hideOnSinglePage;
      }
      if (patch.disabled !== undefined) this.disabled = patch.disabled;
      if ("sticky" in patch) this.sticky = patch.sticky;
      if (patch.autoScrollTop !== undefined) this.autoScrollTop = patch.autoScrollTop;
      if (patch.autoSeq !== undefined) this.autoSeq = patch.autoSeq;
      if ("resetPage" in patch) this.resetPage = patch.resetPage;
      if (patch.hideBuiltin !== undefined) this.hideBuiltin = patch.hideBuiltin;
    }

    const pageOrSizeChanged = prevPage !== this.currentPage || prevSize !== this.pageSize;
    const modeOrSliceChanged =
      prevEnabled !== this.enabled ||
      prevMode !== this.mode ||
      (this.enabled && this.mode === "client" && pageOrSizeChanged);
    const seqChanged = this.enabled && this.autoSeq && pageOrSizeChanged;
    const shouldResetScrollTop = this.autoScrollTop && pageOrSizeChanged;
    const stickyChanged = prevSticky !== this.sticky || prevEnabled !== this.enabled;

    return {
      modeOrSliceChanged,
      seqChanged,
      shouldResetScrollTop,
      stickyChanged,
    };
  }

  /** 获取当前分页条高度（px） */
  getHeight(): number {
    return this.bar.getHeight();
  }

  /**
   * 设置分页条吸底偏移量
   * @param offset 距视口底部的偏移像素
   * @param nativeSticky 是否启用原生 CSS position: sticky 吸底
   * @param offsetBottom 原生吸底时距滚动容器底部的留白像素
   */
  setStickyOffset(offset: number, nativeSticky = false, offsetBottom = 0): void {
    this.bar.setStickyOffset(offset, nativeSticky, offsetBottom);
  }

  /** 获取自定义分页插槽挂载容器 */
  getCustomSlotHost(): HTMLDivElement | null {
    return this.bar.getCustomSlotHost();
  }

  /** 刷新分页条多语言文案 */
  applyLocale(): void {
    this.bar.applyLocale();
  }

  /** 销毁分页条 DOM 与监听 */
  destroy(): void {
    this.bar.destroy();
  }
}
