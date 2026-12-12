/**
 * 基于 requestAnimationFrame 的读写分离帧调度器。
 * 保证同一帧内先批量执行全部几何读取（Measure），再批量执行全部 DOM 写入（Mutate），避免强制同步回流。
 */
export class FrameScheduler {
  private rafId: number | null = null;
  private measureQueue: Array<() => void> = [];
  private mutateQueue: Array<() => void> = [];
  private destroyed = false;

  /**
   * 登记本帧测量阶段任务（只读几何属性）。
   * @param task 测量回调
   */
  scheduleMeasure(task: () => void): void {
    if (this.destroyed) return;
    this.measureQueue.push(task);
    this.ensureScheduled();
  }

  /**
   * 登记本帧变更阶段任务（只写 DOM 样式与文本）。
   * @param task 写入回调
   */
  scheduleMutate(task: () => void): void {
    if (this.destroyed) return;
    this.mutateQueue.push(task);
    this.ensureScheduled();
  }

  /**
   * 立即同步刷新队列中的所有待执行任务。
   */
  flush(): void {
    if (this.destroyed) return;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    const measures = this.measureQueue;
    const mutates = this.mutateQueue;
    this.measureQueue = [];
    this.mutateQueue = [];

    for (let i = 0; i < measures.length; i++) {
      measures[i]!();
    }
    for (let i = 0; i < mutates.length; i++) {
      mutates[i]!();
    }
  }

  private ensureScheduled(): void {
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.flush();
    });
  }

  /** 销毁调度器并取消未执行的帧回调 */
  destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.measureQueue = [];
    this.mutateQueue = [];
  }
}
