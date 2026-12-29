import { ref, shallowRef, toValue, type Ref, type ShallowRef } from "vue";
import type {
  ColumnDefaults,
  ColumnFilterMap,
  ColumnFilterValue,
  ColumnStateSnapshot,
  ExportMatrix,
  GridBorderMode,
  GridDensity,
  GridInstance,
  GridLocale,
  GridTheme,
  GridThemeTokens,
  GroupConfig,
  OverflowMode,
  PaginationConfig,
  PaginationResetConfig,
  PaginationState,
  RowChangeSource,
  RowKey,
  SelectionState,
  SortItem,
  StickyHeaderConfig,
  ValidationErrorMap,
} from "../core";
import {
  getOrCreateAutoRowKey,
  getValueByPath,
  isArray,
  isFunction,
  isObject,
  isRowKey,
} from "../core/utils";
import type {
  UTableApiCallbacks,
  UTableFetchParams,
  UTableProps,
  VueColumnDef,
} from "./types";

/**
 * 从接口原始响应中提取行数组（支持直接数组、自定义 fetchField 路径及常见嵌套字段）
 * @param res 接口原始返回值
 * @param fetchField 可选行数组字段路径（如 'data.records'）
 * @returns 提取出的行数组
 */
export function extractFetchedRows<Row = Record<string, unknown>>(
  res: unknown,
  fetchField?: string,
): Row[] {
  if (isArray(res)) return res as Row[];
  if (!isObject(res)) return [];
  if (fetchField) {
    const custom = getValueByPath(res, fetchField);
    if (isArray(custom)) return custom as Row[];
  }
  const obj = res as Record<string, unknown>;
  const candidates = [obj.records, obj.list, obj.rows, obj.items, obj.data];
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    if (isArray(item)) return item as Row[];
    if (isObject(item)) {
      const nested = item as Record<string, unknown>;
      if (isArray(nested.records)) return nested.records as Row[];
      if (isArray(nested.list)) return nested.list as Row[];
      if (isArray(nested.rows)) return nested.rows as Row[];
      if (isArray(nested.items)) return nested.items as Row[];
    }
  }
  return [];
}

function isValidTotal(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val >= 0;
}

/**
 * 从接口原始响应中提取总条数（支持自定义 totalField 路径及 total / totalCount / count 等常见字段）
 * @param res 接口原始返回值
 * @param totalField 可选总条数字段路径（如 'data.total'）
 * @returns 非负整数总条数，未找到时返回 null
 */
export function extractFetchedTotal(res: unknown, totalField?: string): number | null {
  if (!isObject(res)) return null;
  if (totalField) {
    const custom = getValueByPath(res, totalField);
    if (isValidTotal(custom)) return Math.floor(custom);
  }
  const obj = res as Record<string, unknown>;
  const directKeys = ["total", "totalCount", "count"];
  for (let i = 0; i < directKeys.length; i++) {
    const v = obj[directKeys[i]!];
    if (isValidTotal(v)) return Math.floor(v);
  }
  if (isObject(obj.data)) {
    const nested = obj.data as Record<string, unknown>;
    for (let i = 0; i < directKeys.length; i++) {
      const v = nested[directKeys[i]!];
      if (isValidTotal(v)) return Math.floor(v);
    }
  }
  return null;
}

function shouldResetPagination(
  pagination: boolean | PaginationConfig | undefined,
  action: keyof PaginationResetConfig,
): boolean {
  if (!pagination) return false;
  const defaults: Record<keyof PaginationResetConfig, boolean> = {
    search: true,
    filter: true,
    sort: false,
    pageSize: true,
    reload: false,
  };
  if (pagination === true) return defaults[action];
  const cfg = pagination.resetPage;
  if (cfg === false) return false;
  if (cfg === true || cfg === undefined) return defaults[action];
  return cfg[action] ?? defaults[action];
}

function buildInitialPaginationState(
  pagination: boolean | PaginationConfig | undefined,
): PaginationState {
  if (!pagination) {
    return {
      enabled: false,
      mode: "server",
      currentPage: 1,
      pageSize: 20,
      total: 0,
      pageCount: 1,
    };
  }
  const cfg = isObject(pagination) ? pagination : {};
  const pageSize = Math.max(1, Math.floor(cfg.pageSize ?? 20));
  const total = Math.max(0, Math.floor(cfg.total ?? 0));
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.max(1, Math.min(pageCount, Math.floor(cfg.currentPage ?? 1)));
  return {
    enabled: true,
    mode: cfg.mode ?? "server",
    currentPage,
    pageSize,
    total,
    pageCount,
  };
}

/**
 * UTable Vue 控制器实例（TableApi 别名同步导出）。
 * 由 `useTable(options)` / `UseTable(options)` 返回，可在挂载前或组件任意生命周期中调用。
 */
export class UTableApi<Row = Record<string, unknown>> {
  /** 表格配置响应式状态源 */
  public readonly state: ShallowRef<UTableProps<Row>>;
  /** 当前是否处于加载中 */
  public readonly loading = ref(false);
  /** 是否已完成过至少一次成功的远程请求 */
  public readonly loaded: Ref<boolean> = ref(false);
  /** 当前已勾选行主键镜像 */
  public readonly selectedKeys = shallowRef<RowKey[]>([]);
  /** 当前已勾选行数据镜像 */
  public readonly selectedRows = shallowRef<Row[]>([]);
  /** 当前单选选中行主键镜像 */
  public readonly radioRowKey: Ref<RowKey | null> = ref<RowKey | null>(null);
  /** 当前单选选中行数据镜像 */
  public readonly radioRow: ShallowRef<Row | null> = shallowRef<Row | null>(null);
  /** 当前分页状态响应式镜像 */
  public readonly pagination: ShallowRef<PaginationState>;

  private grid: GridInstance<Row> | null = null;
  private callbacks: UTableApiCallbacks<Row> | null = null;
  private requestSeq = 0;
  private pendingSyncedDataRef: Row[] | null = null;

  /** 消费并清空 reload() 刚刚同步下发给 grid 的数据数组引用，防止 watch 重复调用 setData */
  consumeSyncedDataRef(): Row[] | null {
    const refVal = this.pendingSyncedDataRef;
    this.pendingSyncedDataRef = null;
    return refVal;
  }

  constructor(options: UTableProps<Row> = {}) {
    this.state = shallowRef<UTableProps<Row>>({ ...options });
    this.loading.value = Boolean(options.loading);
    this.pagination = shallowRef<PaginationState>(buildInitialPaginationState(options.pagination));
  }

  /** 组件挂载时注入底层 GridInstance 与桥接回调 */
  mount(grid: GridInstance<Row>, callbacks?: UTableApiCallbacks<Row>): void {
    this.grid = grid;
    this.callbacks = callbacks ?? null;
    this.syncSelectionFromGrid();
    this.syncPaginationFromGrid();
  }

  /** 组件卸载时释放底层引用 */
  unmount(): void {
    this.grid = null;
    this.callbacks = null;
  }

  /** 获取底层原生 GridInstance */
  getGrid(): GridInstance<Row> | null {
    return this.grid;
  }

  /** 获取底层表格实例（兼容 TableApi.getTableInstance 命名） */
  getTableInstance(): GridInstance<Row> | null {
    return this.grid;
  }

  /** 更新内部配置状态 */
  setState(
    stateOrFn:
      | Partial<UTableProps<Row>>
      | ((prev: UTableProps<Row>) => Partial<UTableProps<Row>>),
  ): void {
    const prev = this.state.value;
    const patch = isFunction(stateOrFn) ? stateOrFn(prev) : stateOrFn;
    this.state.value = { ...prev, ...patch };
  }

  /** 更新表格 props 并同步已挂载实例 */
  setProps(props: Partial<UTableProps<Row>>): void {
    this.setState(props);
    if (props.loading !== undefined) {
      this.loading.value = props.loading;
    }
    this.callbacks?.applyProps(props);
  }

  /** 显式同步加载态到底层表格实例（优先尊重外部 loading prop） */
  private syncLoadingToGrid(next: boolean): void {
    if (this.callbacks?.syncLoading) {
      this.callbacks.syncLoading(next);
    } else if (this.grid && isFunction(this.grid.setLoading)) {
      this.grid.setLoading(next);
    }
  }

  /** 设置加载状态 */
  setLoading(loading: boolean): void {
    this.loading.value = loading;
    this.setState({ loading });
    this.grid?.setLoading(loading);
  }

  /** 重新请求数据或刷新当前行视图 */
  async reload(
    params?: UTableFetchParams,
    options?: { resetPage?: boolean },
  ): Promise<Row[]> {
    const fetchCfg = this.callbacks?.getFetchOptions?.() ?? this.state.value;
    if (!fetchCfg.api) {
      this.refreshRows();
      return this.getData();
    }

    const shouldReset =
      options?.resetPage ?? shouldResetPagination(this.state.value.pagination, "reload");
    const curPg = this.getPagination();
    if (curPg.enabled && shouldReset && curPg.currentPage !== 1) {
      this.grid?.setPagination({ currentPage: 1 });
      this.syncPaginationFromGrid();
    }

    const activePg = this.getPagination();
    const seq = ++this.requestSeq;
    this.loading.value = true;
    this.syncLoadingToGrid(true);
    let requestParams: UTableFetchParams = {};
    let fetchSucceeded = false;
    let fetchedRows: Row[] | undefined;
    let fetchedRawRes: unknown;
    let fetchError: unknown;
    let stale = false;
    try {
      const pageParams: Partial<UTableFetchParams> =
        activePg.enabled && activePg.mode !== "client"
          ? { currentPage: activePg.currentPage, pageSize: activePg.pageSize }
          : {};
      const remoteParams: Partial<UTableFetchParams> = {};
      if (fetchCfg.remoteSort) {
        const activeSorts = this.grid?.getSorts();
        if (activeSorts && activeSorts.length > 0) {
          remoteParams.sorts = activeSorts;
        }
      }
      if (fetchCfg.remoteFilter) {
        const activeFilters = this.grid?.getFilters();
        if (activeFilters && Object.keys(activeFilters).length > 0) {
          remoteParams.filters = activeFilters;
        }
      }
      requestParams = {
        ...pageParams,
        ...remoteParams,
        ...fetchCfg.searchInfo,
        ...params,
      };
      if (fetchCfg.beforeFetch) {
        requestParams = await fetchCfg.beforeFetch(requestParams);
      }
      const rawRes = await fetchCfg.api(requestParams);
      if (seq !== this.requestSeq) {
        stale = true;
        return this.getData();
      }
      const extracted = extractFetchedRows<Row>(rawRes, fetchCfg.fetchField);
      const transformed = fetchCfg.afterFetch
        ? await fetchCfg.afterFetch(rawRes, extracted)
        : undefined;
      if (seq !== this.requestSeq) {
        stale = true;
        return this.getData();
      }
      const rows = isArray(transformed) ? transformed : extracted;
      const latestPg = this.getPagination();
      if (latestPg.enabled && latestPg.mode !== "client") {
        const extractedTotal = extractFetchedTotal(rawRes, fetchCfg.totalField);
        if (extractedTotal !== null) {
          this.grid?.setPagination({ total: extractedTotal });
        }
      }
      this.pendingSyncedDataRef = rows;
      this.setState({ data: rows });
      // 在 setData 前清空选中，确保无论新数据是否包含旧主键都一致派发清空事件，且让 setData 内交集协调 O(1) 短路
      if (!fetchCfg.selection?.reserveSelection) {
        this.grid?.clearSelection?.();
        this.grid?.clearRadio?.();
      }
      this.grid?.setData(rows);
      this.syncSelectionFromGrid();
      this.syncPaginationFromGrid();
      this.loaded.value = true;
      fetchSucceeded = true;
      fetchedRows = rows;
      fetchedRawRes = rawRes;
    } catch (error) {
      fetchError = error;
      if (seq !== this.requestSeq) {
        stale = true;
        throw error;
      }
    } finally {
      if (seq === this.requestSeq) {
        this.loading.value = false;
        this.syncLoadingToGrid(false);
      }
    }

    // 在 loading 复位且脱离 try/catch 后派发 fetch-end，防止监听器抛错触发二次派发或污染请求结果
    if (!stale && seq === this.requestSeq) {
      if (fetchSucceeded) {
        this.callbacks?.onFetchEnd?.({
          ok: true,
          params: requestParams,
          rows: fetchedRows!,
          data: fetchedRawRes,
        });
        return fetchedRows!;
      }
      this.callbacks?.onFetchEnd?.({ ok: false, params: requestParams, error: fetchError });
      throw fetchError;
    }
    return this.getData();
  }

  /** 同步分页状态镜像 */
  syncPaginationFromGrid(): void {
    if (!this.grid || !isFunction(this.grid.getPagination)) return;
    const next = this.grid.getPagination();
    const prev = this.pagination.value;
    if (
      prev.enabled !== next.enabled ||
      prev.mode !== next.mode ||
      prev.currentPage !== next.currentPage ||
      prev.pageSize !== next.pageSize ||
      prev.total !== next.total ||
      prev.pageCount !== next.pageCount
    ) {
      this.pagination.value = next;
    }
  }

  /** 获取当前分页状态快照 */
  getPagination(): PaginationState {
    if (this.grid && isFunction(this.grid.getPagination)) {
      return this.grid.getPagination();
    }
    return { ...this.pagination.value };
  }

  /** 动态更新分页配置或页码/条数/总数 */
  setPagination(patch: boolean | Partial<PaginationConfig>): void {
    if (patch === false || patch === true) {
      this.setState({ pagination: patch });
    } else {
      const prevPg = this.state.value.pagination;
      const mergedPg: PaginationConfig = {
        ...(isObject(prevPg) ? prevPg : {}),
        ...patch,
      };
      this.setState({ pagination: mergedPg });
    }
    if (this.grid && isFunction(this.grid.setPagination)) {
      this.grid.setPagination(patch);
      this.syncPaginationFromGrid();
    } else {
      this.pagination.value = buildInitialPaginationState(this.state.value.pagination);
    }
  }

  /** 同步选中态镜像（由 UTable 在 checkbox-change / radio-change 时触发） */
  syncSelectionFromGrid(): void {
    if (!this.grid) return;
    this.radioRowKey.value = this.grid.getRadioRowKey();
    this.radioRow.value = this.grid.getRadioRow();
    const state = this.grid.getSelectionState();
    if (state.selectAllMode) {
      const rows = this.grid.getSelectedRows();
      this.selectedRows.value = rows;
      this.selectedKeys.value = rows.map((row, idx) => this.grid!.getRowKey(row, idx));
      return;
    }
    this.selectedKeys.value = state.selectedKeys.slice();
    this.selectedRows.value = this.grid.getSelectedRows();
  }

  /**
   * 获取指定行对象当前生效的唯一主键（优先 getRowKey / rowKey，缺省时返回内置 WeakMap 稳定键）。
   * @param row 目标行数据对象
   * @param index 可选行下标（默认 -1）
   * @returns 行唯一主键
   */
  getRowKey(row: Row, index = -1): RowKey {
    if (this.grid) return this.grid.getRowKey(row, index);
    const stateVal = this.state.value;
    if (stateVal.getRowKey) return stateVal.getRowKey(row, index);
    if (stateVal.rowKey) {
      const val = getValueByPath(row, stateVal.rowKey);
      if (isRowKey(val)) return val;
    }
    return getOrCreateAutoRowKey(row, index);
  }

  /** 获取当前全量行数据（含未保存编辑与被筛选隐藏的行） */
  getData(): Row[] {
    if (this.grid) return this.grid.getData();
    const raw = this.state.value.data ? toValue(this.state.value.data) : undefined;
    return raw ? raw.slice() : [];
  }

  /** 获取当前筛选与排序后的视图行数据 */
  getDisplayData(): Row[] {
    if (this.grid) return this.grid.getDisplayData();
    const raw = this.state.value.data ? toValue(this.state.value.data) : undefined;
    return raw ? raw.slice() : [];
  }

  /** 整体替换表格数据 */
  setData(rows: Row[]): void {
    this.setState({ data: rows });
    this.grid?.setData(rows);
    this.syncSelectionFromGrid();
  }

  /** 增量新增行 */
  insert(records: Row | Row[]): void {
    const list = isArray(records) ? records : [records];
    this.grid?.applyTransaction({ add: list });
  }

  /** 删除指定行（按当前行主键） */
  remove(rowKeys: RowKey | RowKey[]): void {
    const keys = isArray(rowKeys) ? rowKeys : [rowKeys];
    this.grid?.applyTransaction({ remove: keys });
  }

  /** 按行主键增量更新字段 */
  updateRow(rowKey: RowKey, patch: Partial<Row>, source?: RowChangeSource): void {
    this.grid?.updateRow(rowKey, patch, source);
  }

  /** 应用增量事务变更 */
  applyTransaction(tx: { add?: Row[]; update?: Row[]; remove?: RowKey[] }): void {
    this.grid?.applyTransaction(tx);
  }

  /** 获取 CRUD 差量记录集 */
  getRecordset(): { insertRecords: Row[]; updateRecords: Row[]; removeRecords: Row[] } {
    return (
      this.grid?.getRecordset() ?? {
        insertRecords: [],
        updateRecords: [],
        removeRecords: [],
      }
    );
  }

  /** 回滚指定行或整表未保存修改 */
  revertData(rowKeys?: RowKey[]): void {
    this.grid?.revertData(rowKeys);
  }

  /** 主动刷新可见行视图 */
  refreshRows(rowKeys?: RowKey[]): void {
    this.grid?.refreshRows(rowKeys);
  }

  /** 设置表格列定义（支持 Vue 列插槽配置） */
  setTableColumns(columns: VueColumnDef<Row>[]): void {
    this.setState({ columns });
    this.callbacks?.setColumns(columns);
  }

  /** 获取当前列状态快照 */
  getColumnState(): ColumnStateSnapshot[] {
    return this.grid?.getColumnState() ?? [];
  }

  /** 恢复列状态快照 */
  applyColumnState(state: ColumnStateSnapshot[]): void {
    this.grid?.applyColumnState(state);
  }

  /** 获取已勾选行主键列表 */
  getSelectedRowKeys(): RowKey[] {
    return this.selectedKeys.value;
  }

  /** 获取已勾选行数据列表 */
  getSelectedRows(): Row[] {
    return this.grid?.getSelectedRows() ?? [];
  }

  /** 获取多选状态快照 */
  getSelectionState(): SelectionState | null {
    return this.grid?.getSelectionState() ?? null;
  }

  /** 设置指定行勾选状态 */
  setSelectedRowKeys(keys: RowKey[], checked = true): void {
    if (!this.grid) return;
    for (let i = 0; i < keys.length; i++) {
      this.grid.toggleRowSelection(keys[i]!, checked);
    }
    this.syncSelectionFromGrid();
  }

  /** 清空全部勾选状态 */
  clearSelectedRowKeys(): void {
    this.grid?.clearSelection();
    this.syncSelectionFromGrid();
  }

  /** 全选 / 取消全选 */
  toggleAllSelection(checked?: boolean): void {
    this.grid?.toggleAllSelection(checked);
    this.syncSelectionFromGrid();
  }

  /** 获取单选选中行主键 */
  getRadioRowKey(): RowKey | null {
    return this.grid?.getRadioRowKey() ?? null;
  }

  /** 获取单选选中行数据 */
  getRadioRow(): Row | null {
    return this.grid?.getRadioRow() ?? null;
  }

  /** 设置单选选中行 */
  setRadioRowKey(rowKey: RowKey | null): void {
    this.grid?.setRadioRowKey(rowKey);
    this.syncSelectionFromGrid();
  }

  /** 清空单选选中状态 */
  clearRadio(): void {
    this.setRadioRowKey(null);
  }

  /** 设置指定列筛选条件 */
  setFilter(colId: string, value: ColumnFilterValue | null): void {
    this.grid?.setFilter(colId, value);
  }

  /** 整体替换全部列筛选条件 */
  setFilters(filters: ColumnFilterMap): void {
    this.grid?.setFilters(filters);
  }

  /** 清除列筛选条件 */
  clearFilters(colId?: string): void {
    this.grid?.clearFilters(colId);
  }

  /** 读取当前激活筛选条件快照 */
  getFilters(): ColumnFilterMap {
    return this.grid?.getFilters() ?? {};
  }

  /** 触发全表或指定行字段校验 */
  async validate(
    rowKeys?: RowKey[],
    options?: { scrollToError?: boolean; showTooltip?: boolean },
  ): Promise<ValidationErrorMap | null> {
    if (!this.grid) return null;
    return this.grid.validate(rowKeys, options);
  }

  /** 清除校验错误 */
  clearValidation(rowKeys?: RowKey[]): void {
    this.grid?.clearValidation(rowKeys);
  }

  /** 动态开关校验失败后自动弹出首个错误提示气泡 */
  setShowErrorTooltip(show: boolean): void {
    this.setState({ showErrorTooltip: show });
    this.grid?.setShowErrorTooltip(show);
  }

  /** 读取当前校验错误映射 */
  getValidationErrors(): ValidationErrorMap {
    return this.grid?.getValidationErrors() ?? new Map<RowKey, Record<string, string>>();
  }

  /** 切换浅色 / 暗黑主题 */
  setTheme(theme: GridTheme): void {
    this.setState({ theme });
    this.grid?.setTheme(theme);
  }

  /** 获取当前主题 */
  getTheme(): GridTheme {
    const stateTheme = this.state.value.theme;
    return this.grid?.getTheme() ?? stateTheme ?? "light";
  }

  /** 撤销最近修改 */
  undo(): boolean {
    return this.grid?.undo() ?? false;
  }

  /** 重做最近被撤销修改 */
  redo(): boolean {
    return this.grid?.redo() ?? false;
  }

  /** 打开查找面板 */
  openSearch(initialQuery?: string): void {
    this.grid?.openSearch(initialQuery);
  }

  /** 关闭查找面板 */
  closeSearch(): void {
    this.grid?.closeSearch();
  }

  /** 滚动定位至目标单元格 */
  scrollToCell(rowKey?: RowKey | null, colId?: string): void {
    this.grid?.scrollToCell(rowKey, colId);
  }

  /** 切换全屏模式 */
  toggleMaximize(force?: boolean): void {
    this.grid?.toggleMaximize(force);
  }

  /** 获取导出数据矩阵 */
  getExportData(): ExportMatrix | null {
    return this.grid?.getExportData() ?? null;
  }

  /** 切换行展开 */
  toggleRowExpand(rowKey: RowKey, expanded?: boolean): void {
    this.grid?.toggleRowExpand(rowKey, expanded);
  }

  /** 展开全部可展开行 */
  expandAllRows(): void {
    this.grid?.expandAllRows();
  }

  /** 收起全部展开行 */
  collapseAllRows(): void {
    this.grid?.collapseAllRows();
  }

  /** 切换树节点展开状态 */
  toggleTreeNode(rowKey: RowKey, expanded?: boolean): void {
    this.grid?.toggleTreeNode(rowKey, expanded);
  }

  /** 展开全部树节点 */
  expandAllTreeNodes(): void {
    this.grid?.expandAllTreeNodes();
  }

  /** 收起全部树节点 */
  collapseAllTreeNodes(): void {
    this.grid?.collapseAllTreeNodes();
  }

  /** 获取当前生效的排序条件 */
  getSorts(): SortItem[] {
    return this.grid?.getSorts() ?? [];
  }

  /** 动态更新容器高度模式 */
  setHeight(height: number | "auto" | undefined): void {
    if (this.callbacks) {
      this.setProps({ height });
      return;
    }
    this.setState({ height });
    this.grid?.setHeight(height);
  }

  /** 动态更新整页粘性表头配置 */
  setStickyHeader(stickyHeader?: boolean | StickyHeaderConfig): void {
    if (this.callbacks) {
      this.setProps({ stickyHeader });
      return;
    }
    this.setState({ stickyHeader });
    this.grid?.setStickyHeader(stickyHeader);
  }

  /** 动态显示或隐藏表头 */
  setShowHeader(show: boolean): void {
    this.setState({ showHeader: show });
    this.grid?.setShowHeader(show);
  }

  /** 动态更新表格级表头可编辑图标开关（true/"文案"/false/undefined） */
  setEditIcon(editIcon: boolean | string | undefined): void {
    this.setState({ editIcon });
    this.grid?.setEditIcon(editIcon);
  }

  /** 动态批量更新表格级全局列默认配置（align / resizable / sortable / minWidth / filter / editIcon） */
  setColumnDefaults(defaults: Partial<ColumnDefaults<Row>>): void {
    this.setState(defaults as Partial<UTableProps<Row>>);
    this.grid?.setColumnDefaults(defaults);
  }

  /** 动态切换数据单元格溢出与多行省略模式 */
  setShowOverflow(mode: OverflowMode | undefined): void {
    this.setState({ showOverflow: mode });
    this.grid?.setShowOverflow(mode);
  }

  /** 动态切换表头溢出与多行省略模式 */
  setShowHeaderOverflow(mode: OverflowMode | undefined): void {
    this.setState({ showHeaderOverflow: mode });
    this.grid?.setShowHeaderOverflow(mode);
  }

  /** 动态开关斑马纹 */
  setStripe(enabled: boolean): void {
    this.setState({ stripe: enabled });
    this.grid?.setStripe(enabled);
  }

  /** 动态切换边框展示模式 */
  setBorder(border: GridBorderMode): void {
    this.setState({ border });
    this.grid?.setBorder(border);
  }

  /** 动态更新国际化文案 */
  setLocale(locale: Partial<GridLocale>): void {
    this.setState((prev) => ({ locale: { ...prev.locale, ...locale } }));
    this.grid?.setLocale(locale);
  }

  /** 动态开关十字交叉高亮 */
  setHighlightCrosshair(enabled: boolean): void {
    this.setState({ highlightCrosshair: enabled });
    this.grid?.setHighlightCrosshair(enabled);
  }

  /** 动态切换横向滚动条位置 */
  setScrollbarXPosition(pos: "bottom" | "top"): void {
    this.setState({ scrollbarXPosition: pos });
    this.grid?.setScrollbarXPosition(pos);
  }

  /** 动态切换是否默认常驻显示滚动条 */
  setAlwaysShowScrollbar(always: boolean): void {
    this.setState({ alwaysShowScrollbar: always });
    this.grid?.setAlwaysShowScrollbar(always);
  }

  /** 动态设置多级分组聚合配置 */
  setGrouping(config: GroupConfig<Row> | null): void {
    this.setState({ grouping: config ?? undefined });
    this.grid?.setGrouping(config);
  }

  /** 动态更新置顶行 */
  setPinnedTopRows(rows: Row[]): void {
    this.setState({ pinnedTopRows: rows });
    this.grid?.setPinnedTopRows(rows);
  }

  /** 动态更新置底行 */
  setPinnedBottomRows(rows: Row[]): void {
    this.setState({ pinnedBottomRows: rows });
    this.grid?.setPinnedBottomRows(rows);
  }

  /** 动态切换布局密度预设 */
  setDensity(density: GridDensity): void {
    this.setState({ density });
    this.grid?.setDensity(density);
  }

  /** 动态更新可配置化 CSS 变量 Token */
  setThemeTokens(tokens: GridThemeTokens | null): void {
    this.setState({ themeTokens: tokens ?? undefined });
    this.grid?.setThemeTokens(tokens);
  }
}

export { UTableApi as TableApi };
