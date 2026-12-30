import {
  isBoolean,
  ValidationModel,
  type LayoutColumn,
  type RowKey,
  type RowValidator,
  type ValidationErrorLocation,
  type ValidationErrorMap,
} from "../core";
import type { ValidationRekeyResult } from "../core/ValidationModel";

/** 校验变更事件载荷 */
export interface ValidationChangePayload {
  errors: ValidationErrorMap;
  errorCount: number;
}

/** 校验定位与提示控制项 */
export interface GridValidateOptions {
  scrollToError?: boolean;
  showTooltip?: boolean;
}

/** 跳转错误定位控制项 */
export interface ScrollToErrorOptions {
  scroll?: boolean;
  showTooltip?: boolean;
}

/** GridValidationController 初始化参数 */
export interface GridValidationControllerOptions<Row> {
  rowSchema?: RowValidator<Row>;
  bodyEl: HTMLElement;
  isDestroyed: () => boolean;
  getDisplayRows: () => readonly Row[];
  getValidationRows?: () => readonly Row[];
  expandRowAncestors?: (rowKey: RowKey) => void;
  getRowKey: (row: Row, index: number) => RowKey;
  getColumns: () => readonly LayoutColumn<Row>[];
  getRowIndexMap: () => ReadonlyMap<RowKey, number>;
  getSpanCellElement: (renderIndex: number, colId: string) => HTMLElement | null;
  isClientPagination: () => boolean;
  jumpToClientRowIndex: (displayIndex: number) => void;
  scrollToCell: (rowKey: RowKey, colId?: string) => void;
  isShowErrorTooltipEnabled: () => boolean;
  showErrorTooltip: (targetEl: HTMLElement, message: string) => void;
  hideErrorTooltip: () => void;
  markRowDirty: (rowKey: RowKey) => void;
  markAllDirty: () => void;
  scheduleRender: () => void;
  renderSync: () => void;
  emitValidationChange: (payload: ValidationChangePayload) => void;
}

/**
 * 表格字段级校验协调器
 * 封装 ValidationModel、单元格错误节点定位、单行变更自动复检及前端分页下的首个错误定位跳转
 */
export class GridValidationController<Row> {
  private readonly model: ValidationModel<Row>;
  private readonly opts: GridValidationControllerOptions<Row>;
  /** 合并批量单行复检触发的 validation-change 快照通知 */
  private pendingValidationChangeEmit = false;

  /**
   * 创建校验控制器实例
   * @param opts 校验模型与渲染宿主回调集合
   */
  constructor(opts: GridValidationControllerOptions<Row>) {
    this.opts = opts;
    this.model = new ValidationModel<Row>(opts.rowSchema);
  }

  /**
   * 更新行校验规则
   * @param schema 新的校验器或 Schema 定义
   */
  setSchema(schema?: RowValidator<Row>): void {
    this.model.setValidator(schema);
  }

  /**
   * 判断当前是否已配置行校验规则
   * @returns 是否存在校验器
   */
  hasValidator(): boolean {
    return this.model.hasValidator();
  }

  /**
   * 判断全表当前是否存在任意校验错误
   * @returns 存在错误返回 true，否则返回 false
   */
  hasAnyErrors(): boolean {
    return this.model.getErrorCount() > 0;
  }

  /**
   * 获取当前存在校验错误的行数
   * @returns 失效行数量
   */
  getErrorCount(): number {
    return this.model.getErrorCount();
  }

  /**
   * 查询指定行是否存在校验错误
   * @param rowKey 行唯一主键
   * @returns 该行有错误返回 true，否则返回 false
   */
  hasRowError(rowKey: RowKey): boolean {
    return this.model.hasRowErrors(rowKey);
  }

  /**
   * 获取指定行的字段错误映射
   * @param rowKey 行唯一主键
   * @returns 字段名到错误文案的映射对象
   */
  getRowErrors(rowKey: RowKey): Record<string, string> {
    return this.model.getRowErrors(rowKey);
  }

  /**
   * 获取指定行与字段的错误文案
   * @param rowKey 行唯一主键
   * @param field 字段名
   * @returns 错误文案，无错误时返回 undefined
   */
  getCellError(rowKey: RowKey, field: string): string | undefined {
    return this.model.getRowErrors(rowKey)[field];
  }

  /**
   * 获取全表校验错误映射快照
   * @returns 行主键到字段错误映射的 Map 快照
   */
  getErrors(): ValidationErrorMap {
    return this.model.getErrorMap();
  }

  /**
   * 获取全表校验错误映射快照（兼容 GridInstance 接口命名）
   * @returns 行主键到字段错误映射的 Map 快照
   */
  getValidationErrors(): ValidationErrorMap {
    return this.model.getErrorMap();
  }

  /**
   * 批量原子迁移校验错误映射中的行主键，避免改键、交换、撤销/重做或回滚后校验错误错挂到旧键，
   * 并在存在实际错误迁移时默认派发 validation-change 事件。
   * @param pairs 主键变更映射列表
   * @param opts 可选控制项（emit 为 false 时由调用方在渲染同步后统一派发事件）
   * @returns 错误映射是否发生迁移以及改键前处于在途异步校验的新主键列表
   */
  rekeyBatch(
    pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>,
    opts?: { emit?: boolean },
  ): ValidationRekeyResult {
    const result = this.model.rekeyBatch(pairs);
    if (result.changed) {
      for (let i = 0; i < pairs.length; i++) {
        const { prevKey, nextKey } = pairs[i]!;
        if (prevKey !== nextKey) {
          this.opts.markRowDirty(prevKey);
          this.opts.markRowDirty(nextKey);
        }
      }
      if (opts?.emit !== false) {
        this.emitValidationChange();
      }
    }
    return result;
  }

  /**
   * 直接清理模型中的校验错误状态（不触发重绘与事件，供数据重置或销毁时使用）
   * @param rowKeys 指定清理的行主键列表，不传则清空全表
   * @returns 实际被清理的行主键列表
   */
  clear(rowKeys?: RowKey[]): RowKey[] {
    if (!rowKeys) {
      this.pendingValidationChangeEmit = false;
    }
    return this.model.clear(rowKeys);
  }

  /**
   * 查找指定行、列与字段对应的错误 DOM 节点（优先命中带 data-error-msg 的子字段节点）
   * @param rowKey 行唯一主键
   * @param colId 列 ID，可为 null
   * @param field 错误字段名
   * @returns 命中的 DOM 节点，未渲染或未找到时返回 null
   */
  findCellErrorElement(
    rowKey: RowKey,
    colId: string | null,
    field: string,
  ): HTMLElement | null {
    const renderIdx = this.opts.getRowIndexMap().get(rowKey);
    if (renderIdx === undefined) return null;
    let cellEl: HTMLElement | null = colId
      ? this.opts.getSpanCellElement(renderIdx, colId)
      : null;
    if (!cellEl) {
      const rowEl = this.opts.bodyEl.querySelector<HTMLElement>(
        `.ut-row[data-row-index="${renderIdx}"]`,
      );
      if (!rowEl) return null;
      const cells = rowEl.querySelectorAll<HTMLElement>(".ut-cell");
      for (let i = 0; i < cells.length; i++) {
        const candidate = cells[i]!;
        if (
          colId
            ? candidate.dataset.colId === colId
            : candidate.classList.contains("is-invalid")
        ) {
          cellEl = candidate;
          break;
        }
      }
    }
    if (!cellEl) return null;
    if (field) {
      const fieldEls = cellEl.querySelectorAll<HTMLElement>("[data-field]");
      for (let i = 0; i < fieldEls.length; i++) {
        const fe = fieldEls[i]!;
        if (fe.dataset.field === field && fe.dataset.errorMsg) return fe;
      }
    }
    return cellEl;
  }

  /**
   * 派发校验状态变更事件（同步触发并取消待执行的微任务合并通知）
   */
  emitValidationChange(): void {
    this.pendingValidationChangeEmit = false;
    this.opts.emitValidationChange({
      errors: this.model.getErrorMap(),
      errorCount: this.model.getErrorCount(),
    });
  }

  /** 将批量单行复检触发的校验快照拷贝与事件派发合并至当前微任务末尾 */
  private scheduleValidationChangeEmit(): void {
    if (this.pendingValidationChangeEmit) return;
    this.pendingValidationChangeEmit = true;
    queueMicrotask(() => {
      if (!this.pendingValidationChangeEmit) return;
      this.pendingValidationChangeEmit = false;
      if (this.opts.isDestroyed()) return;
      this.emitValidationChange();
    });
  }

  private applySingleRowRevalidationResult(rowKey: RowKey, changed: boolean): void {
    if (this.opts.isDestroyed()) {
      this.model.clear();
      return;
    }
    if (!changed) return;
    this.opts.markRowDirty(rowKey);
    this.opts.scheduleRender();
    this.scheduleValidationChangeEmit();
  }

  /**
   * 复检指定行（即使该行当前尚无已落盘错误，供改键前存在在途异步校验的场景按最新行数据重跑）
   * @param row 目标行数据
   * @param dataIndex 行在展示数据中的下标
   * @param rowKey 行唯一主键
   */
  revalidateRow(row: Row, dataIndex: number, rowKey: RowKey): void {
    if (!this.model.hasValidator()) return;
    const res = this.model.validateSingleRowFast(row, dataIndex, rowKey);
    if (isBoolean(res)) {
      this.applySingleRowRevalidationResult(rowKey, res);
      return;
    }
    res.then(
      (changed) => {
        this.applySingleRowRevalidationResult(rowKey, changed);
      },
      () => {
        // Rejection is already propagated to any active validate() session via trackedTask;
        // absorb here to prevent unhandled rejection from background auto-revalidation.
      },
    );
  }

  /**
   * 若指定行当前存在错误、在途异步校验或处于进行中校验会话范围且配置了校验器，则复检该行并在状态变化时局部刷新
   * @param row 目标行数据
   * @param dataIndex 行在展示数据中的下标
   * @param rowKey 行唯一主键
   */
  revalidateRowIfNeeded(row: Row, dataIndex: number, rowKey: RowKey): void {
    if (!this.model.hasValidator()) return;
    if (this.model.isPendingForRow(rowKey, row)) return;
    if (
      !this.model.hasRowErrors(rowKey) &&
      !this.model.hasPendingRow(rowKey) &&
      !this.model.isTrackedByActiveSession(rowKey)
    ) {
      return;
    }
    this.revalidateRow(row, dataIndex, rowKey);
  }

  /**
   * 滚动定位到指定错误位置（前端分页模式下自动翻页至目标行所在页），并按需弹出错误气泡
   * @param location 指定错误位置，不传时自动查找当前展示行中的首个错误
   * @param opts 滚动与气泡提示开关
   * @returns 实际定位到的错误位置，无错误时返回 null
   */
  scrollToError(
    location?: ValidationErrorLocation | null,
    opts?: ScrollToErrorOptions,
  ): ValidationErrorLocation | null {
    const validationRows = this.opts.getValidationRows
      ? this.opts.getValidationRows()
      : this.opts.getDisplayRows();
    const loc =
      location !== undefined
        ? location
        : this.model.findFirstError(
            validationRows,
            this.opts.getRowKey,
            this.opts.getColumns(),
          );
    if (!loc) return null;

    const shouldScroll = opts?.scroll ?? true;
    const shouldShowTooltip = opts?.showTooltip ?? this.opts.isShowErrorTooltipEnabled();

    if (shouldScroll && this.opts.getRowIndexMap().get(loc.rowKey) === undefined) {
      this.opts.expandRowAncestors?.(loc.rowKey);
    }
    if (
      this.opts.isClientPagination() &&
      this.opts.getRowIndexMap().get(loc.rowKey) === undefined
    ) {
      const displayRows = this.opts.getDisplayRows();
      const dispIdx = displayRows.findIndex(
        (r, i) => this.opts.getRowKey(r, i) === loc.rowKey,
      );
      if (dispIdx >= 0) {
        this.opts.jumpToClientRowIndex(dispIdx);
      }
    }
    if (this.opts.getRowIndexMap().get(loc.rowKey) === undefined) {
      return loc;
    }
    if (shouldScroll) {
      this.opts.scrollToCell(loc.rowKey, loc.colId ?? undefined);
    }
    if (shouldShowTooltip) {
      const targetEl = this.findCellErrorElement(loc.rowKey, loc.colId, loc.field);
      if (targetEl) {
        this.opts.showErrorTooltip(targetEl, loc.message);
      }
    }
    return loc;
  }

  /**
   * 对全表或指定行集合执行校验，同步刷新脏行并在有错时按配置滚动定位与弹出提示
   * @param rowKeys 可选目标行主键列表，不传则校验全部展示行
   * @param validateOpts 错误定位与提示配置
   * @returns 存在错误时返回错误映射快照，全部通过时返回 null
   */
  async validate(
    rowKeys?: RowKey[],
    validateOpts?: GridValidateOptions,
  ): Promise<ValidationErrorMap | null> {
    if (this.opts.isDestroyed()) return null;
    const validationRows = this.opts.getValidationRows
      ? this.opts.getValidationRows()
      : this.opts.getDisplayRows();
    const result = await this.model.validateRows(
      validationRows,
      this.opts.getRowKey,
      rowKeys,
    );
    if (this.opts.isDestroyed()) {
      this.model.clear();
      return null;
    }
    if (result.stale) {
      return null;
    }

    if (result.changedKeys.length > 0) {
      if (result.changedKeys.length > 64) {
        this.opts.markAllDirty();
      } else {
        for (let i = 0; i < result.changedKeys.length; i++) {
          this.opts.markRowDirty(result.changedKeys[i]!);
        }
      }
      this.opts.renderSync();
      this.emitValidationChange();
    }

    if (!result.errors) {
      this.opts.hideErrorTooltip();
      return null;
    }

    const shouldScroll = Boolean(validateOpts?.scrollToError);
    const shouldShowTooltip =
      validateOpts?.showTooltip ?? this.opts.isShowErrorTooltipEnabled();
    if (shouldScroll || shouldShowTooltip) {
      const latestRows = this.opts.getValidationRows
        ? this.opts.getValidationRows()
        : this.opts.getDisplayRows();
      const loc = this.model.findFirstError(
        latestRows,
        this.opts.getRowKey,
        this.opts.getColumns(),
        rowKeys,
      );
      if (loc) {
        this.scrollToError(loc, {
          scroll: shouldScroll,
          showTooltip: shouldShowTooltip,
        });
      }
    }

    return result.errors;
  }

  /**
   * 校验单行并返回该行的字段错误映射
   * @param rowKey 目标行唯一主键
   * @param validateOpts 错误定位与提示配置
   * @returns 该行存在错误时返回字段错误映射，通过时返回 null
   */
  async validateRow(
    rowKey: RowKey,
    validateOpts?: GridValidateOptions,
  ): Promise<Record<string, string> | null> {
    await this.validate([rowKey], validateOpts);
    return this.model.hasRowErrors(rowKey) ? this.model.getRowErrors(rowKey) : null;
  }

  /**
   * 校验指定行中的单个字段并返回其错误文案
   * @param rowKey 目标行唯一主键
   * @param field 目标字段名
   * @param validateOpts 错误定位与提示配置
   * @returns 该字段存在错误时返回错误文案，通过时返回 null
   */
  async validateCell(
    rowKey: RowKey,
    field: string,
    validateOpts?: GridValidateOptions,
  ): Promise<string | null> {
    await this.validate([rowKey], validateOpts);
    return this.model.getRowErrors(rowKey)[field] ?? null;
  }

  /**
   * 清除指定行或全表的校验错误状态，并同步重绘脏行与派发变更事件
   * @param rowKeys 可选目标行主键列表，不传则清空全表
   */
  clearValidation(rowKeys?: RowKey[]): void {
    const cleared = this.model.clear(rowKeys);
    if (cleared.length === 0) return;
    if (cleared.length > 64) {
      this.opts.markAllDirty();
    } else {
      for (let i = 0; i < cleared.length; i++) {
        this.opts.markRowDirty(cleared[i]!);
      }
    }
    this.opts.renderSync();
    this.emitValidationChange();
  }
}
