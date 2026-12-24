import { clamp } from "../core/utils";

/** 自绘悬浮滚动条初始化配置 */
export interface OverlayScrollbarOptions {
  /** 滚动轴方向 */
  axis: "x" | "y";
  /** 挂载宿主容器（通常为 .ut-root，确保相对整表稳定定位） */
  container: HTMLElement;
  /** 滑块最小像素尺寸，防止海量数据下缩成一条线点不中（默认 32） */
  minThumbSize?: number;
  /** 无交互后的淡出隐藏延迟毫秒数（默认 900） */
  fadeDelayMs?: number;
  /** 拖拽或点击轨道引发的滚动回调（nextOffset 为逻辑目标偏移，fromDrag 标识是否处于滑块拖拽中） */
  onScroll: (nextOffset: number, fromDrag: boolean) => void;
  /** 拖拽状态切换回调（开始/结束拖拽时通知外层锁定高度测量与收尾刷新） */
  onDragStateChange?: (dragging: boolean) => void;
}

/** 滚动条零回流计算指标 */
export interface ScrollbarMetrics {
  /** 当前逻辑滚动偏移 */
  scrollOffset: number;
  /** 内容总尺寸（虚拟总高或总列宽） */
  contentSize: number;
  /** 可滚动视口尺寸（用于计算 maxScroll 与滑块比例） */
  viewportSize: number;
  /** 轨道起点距宿主边界的偏移（Y 轴通常为 headerHeight + 3） */
  insetStart: number;
  /** 轨道终点距宿主另一侧边界的偏移 */
  insetEnd: number;
  /** 轨道所依附宿主维度的总像素尺寸（缺省时取 viewportSize） */
  trackSize?: number;
  /** 横向滚动条挂载位置（默认 bottom，支持切至 top 紧贴表头） */
  position?: "bottom" | "top";
  /** 横向滚动条 top 模式下的 Y 偏移（bottom 模式下为底部额外偏移，默认 0） */
  crossAxisOffset?: number;
  /** 是否处于外层滚动容器底部吸底停靠态 */
  sticky?: boolean;
}

/**
 * 纯原生自绘悬浮滚动条控制器：
 * 彻底零布局占位、全平台样式统一、支持 Pointer Capture 防脱手及海量数据最小滑块保护。
 */
export class OverlayScrollbar {
  private readonly axis: "x" | "y";
  private readonly container: HTMLElement;
  private readonly minThumbSize: number;
  private readonly fadeDelayMs: number;
  private readonly onScroll: (nextOffset: number, fromDrag: boolean) => void;
  private readonly onDragStateChange?: (dragging: boolean) => void;

  private readonly trackEl: HTMLDivElement;
  private readonly thumbEl: HTMLDivElement;

  private destroyed = false;
  private visible = false;
  private active = false;
  private hovering = false;
  private dragging = false;
  private activePointerId: number | null = null;
  private fadeTimer: number | null = null;

  private currentThumbPos = 0;
  private lastMaxScroll = 0;
  private lastThumbSize = 32;
  private lastMaxThumbTravel = 0;

  private dragStartClientPos = 0;
  private dragStartThumbPos = 0;
  private dragMaxScroll = 0;
  private dragMaxThumbTravel = 0;

  // 样式脏检查缓存，避免无变化的 style 写入
  private lastInsetStart = "";
  private lastInsetEnd = "";
  private lastThumbSizePx = "";
  private lastThumbTransform = "";
  private lastXPosMode: "bottom" | "top" = "bottom";
  private lastXCrossOffset = "";
  private lastSticky = false;

  constructor(options: OverlayScrollbarOptions) {
    this.axis = options.axis;
    this.container = options.container;
    this.minThumbSize = options.minThumbSize ?? 32;
    this.fadeDelayMs = options.fadeDelayMs ?? 900;
    this.onScroll = options.onScroll;
    this.onDragStateChange = options.onDragStateChange;

    this.trackEl = document.createElement("div");
    this.trackEl.className = `ut-scrollbar ut-scrollbar--${this.axis} is-hidden`;
    this.trackEl.setAttribute("aria-hidden", "true");

    this.thumbEl = document.createElement("div");
    this.thumbEl.className = "ut-scrollbar-thumb";
    this.trackEl.appendChild(this.thumbEl);
    options.container.appendChild(this.trackEl);

    this.thumbEl.addEventListener("pointerdown", this.handleThumbPointerDown);
    this.thumbEl.addEventListener("pointermove", this.handleThumbPointerMove);
    this.thumbEl.addEventListener("pointerup", this.handleThumbPointerUp);
    this.thumbEl.addEventListener("pointercancel", this.handleThumbPointerUp);
    this.thumbEl.addEventListener("lostpointercapture", this.handleThumbPointerUp);

    this.trackEl.addEventListener("pointerdown", this.handleTrackPointerDown);
    this.trackEl.addEventListener("pointerenter", this.handleTrackPointerEnter);
    this.trackEl.addEventListener("pointerleave", this.handleTrackPointerLeave);
  }

  /** 根据最新几何指标更新轨道位置、滑块大小与位置（全程纯数学计算，零 DOM 回流） */
  update(metrics: ScrollbarMetrics): void {
    if (this.destroyed || this.dragging) return;

    const hostSize = metrics.trackSize ?? metrics.viewportSize;
    const availableTrack = hostSize - metrics.insetStart - metrics.insetEnd;
    const maxScroll = Math.max(0, metrics.contentSize - metrics.viewportSize);
    const shouldShow =
      maxScroll > 1 && metrics.viewportSize > 0 && availableTrack >= this.minThumbSize;
    if (!shouldShow) {
      this.lastMaxScroll = 0;
      if (this.visible) {
        this.visible = false;
        this.active = false;
        this.trackEl.classList.add("is-hidden");
        this.trackEl.classList.remove("is-active");
      }
      return;
    }

    if (!this.visible) {
      this.visible = true;
      this.trackEl.classList.remove("is-hidden");
    }

    const trackLength = availableTrack;
    const thumbSize = Math.min(
      trackLength,
      Math.max(
        this.minThumbSize,
        Math.round((metrics.viewportSize / metrics.contentSize) * trackLength),
      ),
    );
    const maxThumbTravel = Math.max(0, trackLength - thumbSize);
    const ratio = clamp(metrics.scrollOffset / maxScroll, 0, 1);
    const thumbPos = ratio * maxThumbTravel;

    this.lastMaxScroll = maxScroll;
    this.lastThumbSize = thumbSize;
    this.lastMaxThumbTravel = maxThumbTravel;
    this.currentThumbPos = thumbPos;

    const startPx = `${Math.round(metrics.insetStart)}px`;
    const endPx = `${Math.round(metrics.insetEnd)}px`;
    const thumbSizePx = `${thumbSize}px`;

    if (this.axis === "y") {
      if (this.lastInsetStart !== startPx) {
        this.trackEl.style.top = startPx;
        this.lastInsetStart = startPx;
      }
      if (this.lastInsetEnd !== endPx) {
        this.trackEl.style.bottom = endPx;
        this.lastInsetEnd = endPx;
      }
      if (this.lastThumbSizePx !== thumbSizePx) {
        this.thumbEl.style.height = thumbSizePx;
        this.lastThumbSizePx = thumbSizePx;
      }
    } else {
      if (this.lastInsetStart !== startPx) {
        this.trackEl.style.left = startPx;
        this.lastInsetStart = startPx;
      }
      if (this.lastInsetEnd !== endPx) {
        this.trackEl.style.right = endPx;
        this.lastInsetEnd = endPx;
      }
      if (this.lastThumbSizePx !== thumbSizePx) {
        this.thumbEl.style.width = thumbSizePx;
        this.lastThumbSizePx = thumbSizePx;
      }
      const nextPos = metrics.position ?? "bottom";
      const nextSticky = nextPos === "bottom" && Boolean(metrics.sticky);
      const nextCross = `${Math.round(metrics.crossAxisOffset ?? 0)}px`;
      if (this.lastSticky !== nextSticky) {
        this.lastSticky = nextSticky;
        this.trackEl.classList.toggle("is-sticky", nextSticky);
      }
      if (
        this.lastXPosMode !== nextPos ||
        this.lastXCrossOffset !== nextCross ||
        nextPos === "bottom"
      ) {
        this.lastXPosMode = nextPos;
        this.lastXCrossOffset = nextCross;
        this.trackEl.classList.toggle("is-top", nextPos === "top");
        if (nextPos === "top") {
          this.trackEl.style.top = nextCross;
          this.trackEl.style.bottom = "";
        } else {
          this.trackEl.style.top = "";
          const nextBottom = `${(nextSticky ? 0 : 1) + Math.round(metrics.crossAxisOffset ?? 0)}px`;
          if (this.trackEl.style.bottom !== nextBottom) {
            this.trackEl.style.bottom = nextBottom;
          }
        }
      }
    }

    this.applyThumbTransform(thumbPos);
  }

  /** 激活悬浮显示并在空闲后自动淡出 */
  showActivity(): void {
    if (this.destroyed || !this.visible) return;
    if (!this.active) {
      this.active = true;
      this.trackEl.classList.add("is-active");
    }
    this.scheduleFadeOut();
  }

  /** 当前是否处于滑块拖拽态 */
  isDragging(): boolean {
    return this.dragging;
  }

  /** 当前滚动条是否需要显示 */
  isVisible(): boolean {
    return this.visible;
  }

  /** 销毁实例并清理 DOM 与定时器 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearFadeTimer();
    if (this.dragging) {
      this.dragging = false;
      this.activePointerId = null;
      this.container.classList.remove("ut-dragging-scrollbar");
    }

    this.thumbEl.removeEventListener("pointerdown", this.handleThumbPointerDown);
    this.thumbEl.removeEventListener("pointermove", this.handleThumbPointerMove);
    this.thumbEl.removeEventListener("pointerup", this.handleThumbPointerUp);
    this.thumbEl.removeEventListener("pointercancel", this.handleThumbPointerUp);
    this.thumbEl.removeEventListener("lostpointercapture", this.handleThumbPointerUp);

    this.trackEl.removeEventListener("pointerdown", this.handleTrackPointerDown);
    this.trackEl.removeEventListener("pointerenter", this.handleTrackPointerEnter);
    this.trackEl.removeEventListener("pointerleave", this.handleTrackPointerLeave);

    this.trackEl.remove();
  }

  private applyThumbTransform(thumbPos: number): void {
    const rounded = Math.round(thumbPos * 10) / 10;
    const transform =
      this.axis === "y" ? `translate3d(0, ${rounded}px, 0)` : `translate3d(${rounded}px, 0, 0)`;
    if (this.lastThumbTransform !== transform) {
      this.thumbEl.style.transform = transform;
      this.lastThumbTransform = transform;
    }
  }

  private scheduleFadeOut(): void {
    this.clearFadeTimer();
    if (this.dragging || this.hovering) return;
    this.fadeTimer = window.setTimeout(() => {
      this.fadeTimer = null;
      if (this.destroyed || this.dragging || this.hovering) return;
      this.active = false;
      this.trackEl.classList.remove("is-active");
    }, this.fadeDelayMs);
  }

  private clearFadeTimer(): void {
    if (this.fadeTimer !== null) {
      window.clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private readonly handleThumbPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || event.button !== 0 || this.lastMaxScroll <= 0) return;
    event.preventDefault();
    event.stopPropagation();

    this.dragging = true;
    this.activePointerId = event.pointerId;
    this.dragStartClientPos = this.axis === "y" ? event.clientY : event.clientX;
    this.dragStartThumbPos = this.currentThumbPos;
    this.dragMaxScroll = this.lastMaxScroll;
    this.dragMaxThumbTravel = this.lastMaxThumbTravel;

    this.clearFadeTimer();
    this.active = true;
    this.trackEl.classList.add("is-dragging", "is-active");
    this.container.classList.add("ut-dragging-scrollbar");

    try {
      this.thumbEl.setPointerCapture(event.pointerId);
    } catch {
      // 忽略模拟指针事件或已卸载节点的捕获异常
    }

    this.onDragStateChange?.(true);
  };

  private readonly handleThumbPointerMove = (event: PointerEvent): void => {
    if (!this.dragging || event.pointerId !== this.activePointerId) return;
    const clientPos = this.axis === "y" ? event.clientY : event.clientX;
    const delta = clientPos - this.dragStartClientPos;
    const nextThumbPos = clamp(this.dragStartThumbPos + delta, 0, this.dragMaxThumbTravel);
    this.currentThumbPos = nextThumbPos;
    this.applyThumbTransform(nextThumbPos);

    const nextOffset =
      this.dragMaxThumbTravel > 0
        ? (nextThumbPos / this.dragMaxThumbTravel) * this.dragMaxScroll
        : 0;
    this.onScroll(nextOffset, true);
  };

  private readonly handleThumbPointerUp = (event: PointerEvent): void => {
    if (!this.dragging || (this.activePointerId !== null && event.pointerId !== this.activePointerId)) {
      return;
    }
    const pointerId = this.activePointerId;
    this.dragging = false;
    this.activePointerId = null;

    this.trackEl.classList.remove("is-dragging");
    this.container.classList.remove("ut-dragging-scrollbar");

    if (pointerId !== null) {
      try {
        if (this.thumbEl.hasPointerCapture(pointerId)) {
          this.thumbEl.releasePointerCapture(pointerId);
        }
      } catch {
        // 忽略已释放的指针捕获状态
      }
    }

    this.onDragStateChange?.(false);
    this.scheduleFadeOut();
  };

  private readonly handleTrackPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || event.button !== 0 || event.target !== this.trackEl || this.lastMaxScroll <= 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const rect = this.trackEl.getBoundingClientRect();
    const clickPos = this.axis === "y" ? event.clientY - rect.top : event.clientX - rect.left;
    const targetThumbPos = clamp(
      clickPos - this.lastThumbSize / 2,
      0,
      this.lastMaxThumbTravel,
    );
    const nextOffset =
      this.lastMaxThumbTravel > 0
        ? (targetThumbPos / this.lastMaxThumbTravel) * this.lastMaxScroll
        : 0;
    this.showActivity();
    this.onScroll(nextOffset, false);
  };

  private readonly handleTrackPointerEnter = (): void => {
    this.hovering = true;
    this.clearFadeTimer();
    if (this.visible && !this.active) {
      this.active = true;
      this.trackEl.classList.add("is-active");
    }
  };

  private readonly handleTrackPointerLeave = (): void => {
    this.hovering = false;
    this.scheduleFadeOut();
  };
}
