import { clamp } from "../core";
import { canDescendantScrollY } from "./gridHelpers";

export interface GridScrollInteractionOptions {
  viewportEl: HTMLElement;
  bodyEl: HTMLElement;
  getViewportWidth: () => number;
  getTotalWidth: () => number;
  getBodyViewportHeight: () => number;
  getMaxScrollTop: () => number;
  getVirtualScrollTop: () => number;
  getCurrentScrollLeft: () => number;
  getLastRenderedScrollLeft: () => number;
  setHorizontalOffset: (nextLeft: number) => void;
  applyVerticalScroll: (nextTop: number, fromDrag: boolean, immediate?: boolean) => void;
  renderSync: () => void;
  scheduleRender: () => void;
  showScrollbarXActivity: () => void;
  emitScroll: (scrollTop: number, scrollLeft: number) => void;
}

/**
 * 视口滚轮、横向原生滚动同步与触摸惯性滚动控制器：
 * - 统一处理 Shift+滚轮横移、单元格内部嵌套滚动穿透，以及移动端纵向触摸惯性动画；
 * - 组件销毁时统一移除全部监听器并终止惯性动画。
 */
export class GridScrollInteraction {
  private readonly opts: GridScrollInteractionOptions;
  private touchStartY = 0;
  private touchLastY = 0;
  private touchLastTime = 0;
  private touchVelocityY = 0;
  private touchActive = false;
  private touchInertiaRaf: number | null = null;
  private destroyed = false;

  constructor(options: GridScrollInteractionOptions) {
    this.opts = options;
    const { viewportEl, bodyEl } = this.opts;
    viewportEl.addEventListener("scroll", this.handleHorizontalScroll, { passive: true });
    viewportEl.addEventListener("wheel", this.handleViewportWheel, { passive: false });
    bodyEl.addEventListener("touchstart", this.handleBodyTouchStart, { passive: true });
    bodyEl.addEventListener("touchmove", this.handleBodyTouchMove, { passive: false });
    bodyEl.addEventListener("touchend", this.handleBodyTouchEnd);
    bodyEl.addEventListener("touchcancel", this.handleBodyTouchEnd);
  }

  /** 立即停止触摸惯性滚动动画 */
  stopInertia(): void {
    if (this.touchInertiaRaf !== null) {
      cancelAnimationFrame(this.touchInertiaRaf);
      this.touchInertiaRaf = null;
    }
  }

  private readonly handleHorizontalScroll = (): void => {
    const nextLeft = this.opts.viewportEl.scrollLeft;
    if (nextLeft === this.opts.getLastRenderedScrollLeft()) return;
    this.opts.setHorizontalOffset(nextLeft);
    this.opts.showScrollbarXActivity();
    this.opts.renderSync();
    this.opts.emitScroll(this.opts.getVirtualScrollTop(), this.opts.getCurrentScrollLeft());
  };

  private readonly handleViewportWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) return;
    const currentBodyHeight = this.opts.getBodyViewportHeight();
    const viewportWidth = this.opts.getViewportWidth();
    let deltaY = event.deltaY;
    let deltaX = event.deltaX;
    if (event.deltaMode === 1) {
      deltaY *= 36;
      deltaX *= 36;
    } else if (event.deltaMode === 2) {
      deltaY *= currentBodyHeight;
      deltaX *= viewportWidth || 800;
    }

    // Shift + 滚轮：转发为横向滚动，满足宽表横移习惯
    if (event.shiftKey && deltaX === 0 && deltaY !== 0) {
      const maxLeft = Math.max(0, this.opts.getTotalWidth() - viewportWidth);
      if (maxLeft > 0) {
        const prevLeft = this.opts.getCurrentScrollLeft();
        const nextLeft = clamp(prevLeft + deltaY, 0, maxLeft);
        if (nextLeft !== prevLeft) {
          event.preventDefault();
          this.opts.setHorizontalOffset(nextLeft);
          this.opts.viewportEl.scrollLeft = nextLeft;
          this.opts.showScrollbarXActivity();
          this.opts.scheduleRender();
          this.opts.emitScroll(this.opts.getVirtualScrollTop(), this.opts.getCurrentScrollLeft());
        }
      }
      return;
    }

    // 若事件源自单元格内嵌套的可纵向滚动控件，优先放行给内部消费
    if (canDescendantScrollY(event.target, this.opts.viewportEl, deltaY)) {
      return;
    }

    const maxTop = this.opts.getMaxScrollTop();
    const curTop = this.opts.getVirtualScrollTop();
    if (deltaY !== 0 && maxTop > 0) {
      const nextTop = clamp(curTop + deltaY, 0, maxTop);
      if (nextTop !== curTop) {
        event.preventDefault();
        this.stopInertia();
        if (deltaX !== 0) {
          const maxLeft = Math.max(0, this.opts.getTotalWidth() - viewportWidth);
          const nextLeft = clamp(this.opts.getCurrentScrollLeft() + deltaX, 0, maxLeft);
          this.opts.setHorizontalOffset(nextLeft);
          this.opts.viewportEl.scrollLeft = nextLeft;
        }
        this.opts.applyVerticalScroll(nextTop, false, false);
      }
    }
  };

  private readonly handleBodyTouchStart = (event: TouchEvent): void => {
    if (event.touches.length !== 1) return;
    this.stopInertia();
    const touch = event.touches[0]!;
    this.touchStartY = touch.clientY;
    this.touchLastY = touch.clientY;
    this.touchLastTime = performance.now();
    this.touchVelocityY = 0;
    this.touchActive = true;
  };

  private readonly handleBodyTouchMove = (event: TouchEvent): void => {
    if (!this.touchActive || event.touches.length !== 1) return;
    const touch = event.touches[0]!;
    const curY = touch.clientY;
    const dy = this.touchLastY - curY;
    const now = performance.now();
    const dt = Math.max(8, now - this.touchLastTime);
    this.touchLastY = curY;
    this.touchLastTime = now;
    if (Math.abs(dy) > 0.5) {
      this.touchVelocityY = dy / dt;
    }

    const maxTop = this.opts.getMaxScrollTop();
    const curTop = this.opts.getVirtualScrollTop();
    if (Math.abs(curY - this.touchStartY) > 4 && maxTop > 0) {
      const nextTop = clamp(curTop + dy, 0, maxTop);
      if (nextTop !== curTop) {
        event.preventDefault();
        this.opts.applyVerticalScroll(nextTop, true);
      }
    }
  };

  private readonly handleBodyTouchEnd = (): void => {
    if (!this.touchActive) return;
    this.touchActive = false;
    let velocity = this.touchVelocityY;
    const maxTop = this.opts.getMaxScrollTop();
    if (Math.abs(velocity) <= 0.15 || maxTop <= 0) {
      return;
    }
    let lastFrameTime = performance.now();
    const tickInertia = (now: number): void => {
      if (this.destroyed || this.touchActive) {
        this.touchInertiaRaf = null;
        return;
      }
      const dt = Math.min(32, Math.max(4, now - lastFrameTime));
      lastFrameTime = now;
      const stepDelta = velocity * dt;
      const curTop = this.opts.getVirtualScrollTop();
      const curMax = this.opts.getMaxScrollTop();
      const nextTop = clamp(curTop + stepDelta, 0, curMax);
      const hitBoundary = nextTop === curTop;
      if (!hitBoundary) {
        this.opts.applyVerticalScroll(nextTop, true);
      }
      velocity *= Math.pow(0.94, dt / 16);
      if (hitBoundary || Math.abs(velocity) < 0.08) {
        this.touchInertiaRaf = null;
        return;
      }
      this.touchInertiaRaf = requestAnimationFrame(tickInertia);
    };
    this.touchInertiaRaf = requestAnimationFrame(tickInertia);
  };

  /** 解绑滚动与触摸事件监听 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopInertia();
    const { viewportEl, bodyEl } = this.opts;
    viewportEl.removeEventListener("scroll", this.handleHorizontalScroll);
    viewportEl.removeEventListener("wheel", this.handleViewportWheel);
    bodyEl.removeEventListener("touchstart", this.handleBodyTouchStart);
    bodyEl.removeEventListener("touchmove", this.handleBodyTouchMove);
    bodyEl.removeEventListener("touchend", this.handleBodyTouchEnd);
    bodyEl.removeEventListener("touchcancel", this.handleBodyTouchEnd);
  }
}
