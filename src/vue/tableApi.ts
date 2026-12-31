import { computed, ref, shallowRef, toValue, type ComputedRef, type Ref, type ShallowRef } from "vue";
import type {
  ColumnDefaults,
  ColumnFilterMap,
  ColumnFilterValue,
  ColumnStateSnapshot,
  ExportMatrix,
  GridInstance,
  GridTheme,
  PaginationConfig,
  PaginationResetConfig,
  PaginationState,
  RowChangeSource,
  RowKey,
  SelectionState,
  SortItem,
  ValidationErrorMap,
} from "../core";
import {
  getOrCreateAutoRowKey,
  getValueByPath,
  isArray,
  isBoolean,
  isFiniteNumber,
  isFunction,
  isNil,
  isObject,
  isRowKey,
} from "../core/utils";
import { COLUMN_DEFAULT_KEYS } from "./helpers";
import type {
  UTableApiCallbacks,
  UTableColumnsInput,
  UTableDataInput,
  UTableFetchParams,
  UTableProps,
  UTablePropsPatch,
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
  return isFiniteNumber(val) && val >= 0;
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
  if (cfg === true || isNil(cfg)) return defaults[action];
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
  const rawPageSize = isFiniteNumber(cfg.pageSize) ? cfg.pageSize : 20;
  const rawTotal = isFiniteNumber(cfg.total) ? cfg.total : 0;
  const rawCurrentPage = isFiniteNumber(cfg.currentPage) ? cfg.currentPage : 1;
  const pageSize = Math.max(1, Math.floor(rawPageSize));
  const total = Math.max(0, Math.floor(rawTotal));
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.max(1, Math.min(pageCount, Math.floor(rawCurrentPage)));
  return {
    enabled: true,
    mode: cfg.mode ?? "server",
    currentPage,
    pageSize,
    total,
    pageCount,
  };
}

/** UTable 内部与 UTableApi 协作的私有桥接协议（不从包入口对外暴露） */
export interface UTableApiInternalBridge<Row> {
  readonly state: ShallowRef<UTableProps<Row>>;
  mount(grid: GridInstance<Row>, callbacks?: UTableApiCallbacks<Row>): void;
  unmount(expectedGrid?: GridInstance<Row>): void;
  patchState(patch: Partial<UTableProps<Row>>): void;
  refreshPagination(): void;
  invalidateSelection(change?: { keys?: boolean; rows?: boolean }): void;
}

const internalBridgeMap = new WeakMap<UTableApi<never>, UTableApiInternalBridge<never>>();

/** 获取 UTableApi 对应的内部桥接通道（仅限 UTable 组件与单测内部使用） */
export function getTableApiInternal<Row>(api: UTableApi<Row>): UTableApiInternalBridge<Row> {
  return internalBridgeMap.get(api as unknown as UTableApi<never>) as unknown as UTableApiInternalBridge<Row>;
}

/** 脱离 UTable 宿主直接挂载 GridInstance 时，将 setProps 补丁透传到底层表格实例 */
function updateGridProps<Row>(
  grid: GridInstance<Row>,
  patch: UTablePropsPatch<Row>,
): void {
  if (!isNil(patch.theme)) grid.setTheme?.(patch.theme);
  if (!isNil(patch.density)) grid.setDensity?.(patch.density);
  if ("themeTokens" in patch) grid.setThemeTokens?.(patch.themeTokens ?? null);
  if (!isNil(patch.loading)) grid.setLoading?.(patch.loading);
  if ("height" in patch) grid.setHeight?.(patch.height);
  if ("stickyHeader" in patch) grid.setStickyHeader?.(patch.stickyHeader);
  if ("showOverflow" in patch) grid.setShowOverflow?.(patch.showOverflow);
  if ("showHeaderOverflow" in patch) grid.setShowHeaderOverflow?.(patch.showHeaderOverflow);
  if (!isNil(patch.showHeader)) grid.setShowHeader?.(patch.showHeader);
  if (!isNil(patch.showErrorTooltip)) grid.setShowErrorTooltip?.(patch.showErrorTooltip);
  const colDefaultsPatch: Partial<ColumnDefaults<Row>> = {};
  let hasColDefaults = false;
  for (let i = 0; i < COLUMN_DEFAULT_KEYS.length; i++) {
    const key = COLUMN_DEFAULT_KEYS[i]!;
    if (key in patch) {
      (colDefaultsPatch as Record<string, unknown>)[key] = (patch as Record<string, unknown>)[key];
      hasColDefaults = true;
    }
  }
  if (hasColDefaults) grid.setColumnDefaults?.(colDefaultsPatch);
  if (!isNil(patch.fit)) grid.setFit?.(patch.fit);
  if (!isNil(patch.stripe)) grid.setStripe?.(patch.stripe);
  if (!isNil(patch.border)) grid.setBorder?.(patch.border);
  if (!isNil(patch.highlightCrosshair)) grid.setHighlightCrosshair?.(patch.highlightCrosshair);
  if (!isNil(patch.scrollbarXPosition)) grid.setScrollbarXPosition?.(patch.scrollbarXPosition);
  if (!isNil(patch.alwaysShowScrollbar)) grid.setAlwaysShowScrollbar?.(patch.alwaysShowScrollbar);
  if ("grouping" in patch) grid.setGrouping?.(patch.grouping ?? null);
  if (!isNil(patch.locale)) grid.setLocale?.(patch.locale);
  if (!isNil(patch.pinnedTopRows)) grid.setPinnedTopRows?.(patch.pinnedTopRows);
  if (!isNil(patch.pinnedBottomRows)) grid.setPinnedBottomRows?.(patch.pinnedBottomRows);
  if (!isNil(patch.pagination)) grid.setPagination?.(patch.pagination);
  if ("remoteFilter" in patch || "remoteSort" in patch) {
    const remotePatch: { remoteFilter?: boolean; remoteSort?: boolean } = {};
    if ("remoteFilter" in patch) remotePatch.remoteFilter = Boolean(patch.remoteFilter);
    if ("remoteSort" in patch) remotePatch.remoteSort = Boolean(patch.remoteSort);
    (
      grid as GridInstance<Row> & {
        setRemoteMode?: (remote: { remoteFilter?: boolean; remoteSort?: boolean }) => void;
      }
    ).setRemoteMode?.(remotePatch);
  }
}

/**
 * UTable Vue 控制器实例（TableApi 别名同步导出）。
 * 由 `useTable(options)` / `UseTable(options)` 返回，可在挂载前或组件任意生命周期中调用。
 */
export class UTableApi<Row = Record<string, unknown>> {
  /** 内部表格配置响应式状态源（仅供 UTable 宿主通过内部桥接读取） */
  private readonly state: ShallowRef<UTableProps<Row>>;
  /** 当前是否处于加载中 */
  public readonly loading = ref(false);
  /** 是否已完成过至少一次成功的远程请求 */
  public readonly loaded: Ref<boolean> = ref(false);
  /** 当前分页状态响应式镜像 */
  public readonly pagination: ShallowRef<PaginationState>;

  private readonly selectionKeyVersion = ref(0);
  private readonly selectionRowVersion = ref(0);
  private grid: GridInstance<Row> | null = null;
  private callbacks: UTableApiCallbacks<Row> | null = null;
  private requestSeq = 0;

  /** 当前已勾选行数量镜像 */
  public readonly selectedCount: ComputedRef<number> = computed(() => {
    if (this.selectionKeyVersion.value < 0) return 0;
    return this.grid?.getSelectedCount() ?? 0;
  });

  /** 当前已勾选行主键镜像（只读，运行期冻结防原地修改） */
  public readonly selectedKeys: ComputedRef<readonly RowKey[]> = computed(() => {
    if (this.selectionKeyVersion.value < 0) return Object.freeze([]);
    return Object.freeze(this.grid ? this.grid.getSelectedRowKeys() : []);
  });

  /** 当前已勾选行数据镜像（只读，运行期冻结防原地修改） */
  public readonly selectedRows: ComputedRef<readonly Row[]> = computed(() => {
    if (this.selectionKeyVersion.value + this.selectionRowVersion.value < 0) {
      return Object.freeze([]);
    }
    return Object.freeze(this.grid?.getSelectedRows() ?? []);
  });

  /** 当前单选选中行主键镜像 */
  public readonly radioRowKey: ComputedRef<RowKey | null> = computed(() => {
    if (this.selectionKeyVersion.value < 0) return null;
    return this.grid?.getRadioRowKey() ?? null;
  });

  /** 当前单选选中行数据镜像 */
  public readonly radioRow: ComputedRef<Row | null> = computed(() => {
    if (this.selectionKeyVersion.value + this.selectionRowVersion.value < 0) return null;
    return this.grid?.getRadioRow() ?? null;
  });

  constructor(options: UTableProps<Row> = {}) {
    this.state = shallowRef<UTableProps<Row>>({ ...options });
    this.loading.value = Boolean(options.loading);
    this.pagination = shallowRef<PaginationState>(buildInitialPaginationState(options.pagination));
    const bridge: UTableApiInternalBridge<Row> = {
      state: this.state,
      mount: (grid, callbacks) => this.attachHost(grid, callbacks),
      unmount: (expectedGrid) => this.detachHost(expectedGrid),
      patchState: (patch) => this.patchState(patch),
      refreshPagination: () => this.refreshPaginationSnapshot(),
      invalidateSelection: (change) => this.notifySelectionChanged(change),
    };
    internalBridgeMap.set(
      this as unknown as UTableApi<never>,
      bridge as unknown as UTableApiInternalBridge<never>,
    );
  }

  private attachHost(grid: GridInstance<Row>, callbacks?: UTableApiCallbacks<Row>): void {
    this.grid = grid;
    this.callbacks = callbacks ?? null;
    this.notifySelectionChanged();
    this.refreshPaginationSnapshot();
  }

  private detachHost(expectedGrid?: GridInstance<Row>): void {
    if (expectedGrid && this.grid !== expectedGrid) return;
    this.requestSeq += 1;
    this.loading.value = false;
    this.grid = null;
    this.callbacks = null;
    this.notifySelectionChanged();
  }

  /** 获取底层原生 GridInstance */
  getGrid(): GridInstance<Row> | null {
    return this.grid;
  }

  /** 内部静默更新配置快照（不触发外部同步回调） */
  private patchState(patch: Partial<UTableProps<Row>>): void {
    this.state.value = { ...this.state.value, ...patch };
  }

  /** 获取当前生效配置的只读浅拷贝快照（运行期冻结，防止原地篡改内部状态） */
  getProps(): Readonly<UTableProps<Row>> {
    return Object.freeze({ ...this.state.value });
  }

  /** 更新表格配置并同步已挂载实例（支持局部对象补丁或函数式更新 `(prev) => patch`） */
  setProps(
    propsOrFn: UTablePropsPatch<Row> | ((prev: Readonly<UTableProps<Row>>) => UTablePropsPatch<Row>),
  ): void {
    const patch = isFunction(propsOrFn) ? propsOrFn(this.getProps()) : propsOrFn;
    let statePatch: Partial<UTableProps<Row>> = patch;
    if ("pagination" in patch && isObject(patch.pagination)) {
      const prevPg = this.state.value.pagination;
      statePatch = {
        ...patch,
        pagination: {
          ...(isObject(prevPg) ? prevPg : {}),
          ...patch.pagination,
        },
      };
    }
    this.patchState(statePatch);
    if (!isNil(patch.loading)) {
      this.loading.value = patch.loading;
    }
    if (this.callbacks) {
      this.callbacks.updateProps(patch);
    } else if (this.grid) {
      updateGridProps(this.grid, patch);
      if (!isNil(patch.pagination)) {
        this.refreshPaginationSnapshot();
      }
    } else if (!isNil(patch.pagination)) {
      this.pagination.value = buildInitialPaginationState(this.state.value.pagination);
    }
  }

  /** 显式更新底层表格加载态 */
  private updateGridLoading(next: boolean): void {
    if (this.callbacks?.setLoading) {
      this.callbacks.setLoading(next);
    } else if (this.grid && isFunction(this.grid.setLoading)) {
      this.grid.setLoading(next);
    }
  }

  /** 设置加载状态 */
  setLoading(loading: boolean): void {
    this.loading.value = loading;
    this.patchState({ loading });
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
    const prevPage = curPg.currentPage;
    let didResetPage = false;
    if (curPg.enabled && shouldReset && curPg.currentPage !== 1) {
      if (this.grid) {
        this.grid.setPagination({ currentPage: 1 });
        this.refreshPaginationSnapshot();
      } else {
        this.setPagination({ currentPage: 1 });
      }
      didResetPage = true;
    }

    const activePg = this.getPagination();
    const seq = ++this.requestSeq;
    this.loading.value = true;
    this.updateGridLoading(true);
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
        if (!isNil(extractedTotal)) {
          if (this.grid) {
            this.grid.setPagination({ total: extractedTotal });
          } else {
            this.setPagination({ total: extractedTotal });
          }
        }
      }
      this.patchState({ data: rows });
      // 在 setData 前清空选中，确保无论新数据是否包含旧主键都一致派发清空事件，且让 setData 内交集协调 O(1) 短路
      if (!fetchCfg.selection?.reserveSelection) {
        this.grid?.clearSelection?.();
        this.grid?.clearRadio?.();
      }
      if (this.callbacks?.setData) {
        this.callbacks.setData(rows);
      } else {
        this.grid?.setData(rows);
      }
      this.notifySelectionChangedIfStandalone();
      this.refreshPaginationSnapshot();
      this.loaded.value = true;
      fetchSucceeded = true;
      fetchedRows = rows;
      fetchedRawRes = rawRes;
    } catch (error) {
      fetchError = error;
      if (seq === this.requestSeq && didResetPage) {
        if (this.grid) {
          this.grid.setPagination({ currentPage: prevPage });
          this.refreshPaginationSnapshot();
        } else {
          this.setPagination({ currentPage: prevPage });
        }
      }
      if (seq !== this.requestSeq) {
        stale = true;
        throw error;
      }
    } finally {
      if (seq === this.requestSeq) {
        this.loading.value = false;
        this.updateGridLoading(false);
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
  private refreshPaginationSnapshot(): void {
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
      this.patchState({ pagination: patch });
    } else {
      const prevPg = this.state.value.pagination;
      const mergedPg: PaginationConfig = {
        ...(isObject(prevPg) ? prevPg : {}),
        ...patch,
      };
      this.patchState({ pagination: mergedPg });
    }
    if (this.callbacks?.setPagination) {
      this.callbacks.setPagination(patch);
    } else if (this.grid && isFunction(this.grid.setPagination)) {
      this.grid.setPagination(patch);
      this.refreshPaginationSnapshot();
    } else {
      this.pagination.value = buildInitialPaginationState(this.state.value.pagination);
    }
  }

  /** O(1) 按维度递增选区版本号，驱动惰性 computed 选区镜像按需重算 */
  private notifySelectionChanged(change?: { keys?: boolean; rows?: boolean }): void {
    const keys = change?.keys ?? true;
    const rows = change?.rows ?? true;
    if (keys) {
      this.selectionKeyVersion.value += 1;
    } else if (rows) {
      this.selectionRowVersion.value += 1;
    }
  }

  /** 仅在脱离 UTable 宿主直接挂载 GridInstance 时兜底递增选区版本号；宿主模式下由 GridRenderer 去重通道统一驱动 */
  private notifySelectionChangedIfStandalone(): void {
    if (!this.callbacks) {
      this.notifySelectionChanged();
    }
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

  private getCurrentColumns(): VueColumnDef<Row>[] {
    const fromHost = this.callbacks?.getColumns?.();
    if (fromHost) return fromHost.slice();
    const raw = this.state.value.columns;
    return raw ? toValue(raw).slice() : [];
  }

  /**
   * 整体替换或绑定表格数据源（支持数组、Ref、无参响应式 getter、函数式更新 `(prev) => next` 或传 `undefined` 解绑）。
   * - 函数式更新须声明必填形参（勿用默认参数 `(prev = []) => ...` 或剩余参数，否则 `fn.length === 0` 会按无参响应式 getter 处理）。
   * - 传 `undefined` 解绑时，若外部 `:data` prop 有值则回退至 prop，否则停止监听并保持当前视图。
   * - 替换数据时作废在途 reload 请求并复位加载态。
   */
  setData(data: UTableDataInput<Row> | undefined): void {
    if (isNil(data)) {
      this.patchState({ data: undefined });
      this.callbacks?.setData?.(undefined);
      return;
    }
    const nextData: NonNullable<UTableProps<Row>["data"]> =
      isFunction(data) && data.length > 0
        ? data(this.getData())
        : (data as NonNullable<UTableProps<Row>["data"]>);
    this.requestSeq += 1;
    if (this.loading.value) {
      this.loading.value = false;
      this.updateGridLoading(false);
    }
    this.patchState({ data: nextData });
    if (this.callbacks?.setData) {
      this.callbacks.setData(nextData);
    } else if (this.grid) {
      this.grid.setData(toValue(nextData));
    }
    this.notifySelectionChangedIfStandalone();
  }

  /** 增量新增行 */
  insert(records: Row | Row[]): void {
    const list = isArray(records) ? records : [records];
    this.grid?.applyTransaction({ add: list });
    this.notifySelectionChangedIfStandalone();
  }

  /** 删除指定行（按当前行主键） */
  remove(rowKeys: RowKey | RowKey[]): void {
    const keys = isArray(rowKeys) ? rowKeys : [rowKeys];
    this.grid?.applyTransaction({ remove: keys });
    this.notifySelectionChangedIfStandalone();
  }

  /** 按行主键增量更新字段 */
  updateRow(rowKey: RowKey, patch: Partial<Row>, source?: RowChangeSource): void {
    this.grid?.updateRow(rowKey, patch, source);
    this.notifySelectionChangedIfStandalone();
  }

  /** 应用增量事务变更 */
  applyTransaction(tx: { add?: Row[]; update?: Row[]; remove?: RowKey[] }): void {
    this.grid?.applyTransaction(tx);
    this.notifySelectionChangedIfStandalone();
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
    this.notifySelectionChangedIfStandalone();
  }

  /** 主动刷新可见行视图 */
  refreshRows(rowKeys?: RowKey[]): void {
    this.grid?.refreshRows(rowKeys);
  }

  /**
   * 设置或绑定表格列定义（支持数组、Ref、无参响应式 getter、函数式更新 `(prev) => next` 或传 `undefined` 解绑）。
   * - 函数式更新须声明必填形参（勿用默认参数 `(prev = []) => ...` 或剩余参数，否则 `fn.length === 0` 会按无参响应式 getter 处理）。
   * - 传 `undefined` 解绑时，若外部 `:columns` prop 有值则回退至 prop，否则停止监听并保持当前视图。
   */
  setColumns(columns: UTableColumnsInput<Row> | undefined): void {
    if (isNil(columns)) {
      this.patchState({ columns: undefined });
      this.callbacks?.setColumns(undefined);
      return;
    }
    const nextColumns: NonNullable<UTableProps<Row>["columns"]> =
      isFunction(columns) && columns.length > 0
        ? columns(this.getCurrentColumns())
        : (columns as NonNullable<UTableProps<Row>["columns"]>);
    this.patchState({ columns: nextColumns });
    this.callbacks?.setColumns(nextColumns);
  }

  /** 获取当前列状态快照 */
  getColumnState(): ColumnStateSnapshot[] {
    return this.grid?.getColumnState() ?? [];
  }

  /** 恢复列状态快照 */
  applyColumnState(state: ColumnStateSnapshot[]): void {
    this.grid?.applyColumnState(state);
  }

  /** 获取已勾选行主键列表快照 */
  getSelectedRowKeys(): RowKey[] {
    return this.selectedKeys.value.slice();
  }

  /** 获取已勾选行数据列表快照 */
  getSelectedRows(): Row[] {
    return this.selectedRows.value.slice();
  }

  /** 获取多选状态快照 */
  getSelectionState(): SelectionState | null {
    return this.grid?.getSelectionState() ?? null;
  }

  /** 设置已勾选行主键集合（默认全量覆盖，传 `{ clearSelection: false }` 时保留已有选中并增量追加） */
  setSelectedRowKeys(keys: readonly RowKey[], options?: { clearSelection?: boolean }): void {
    // 兼容旧版 JS 调用 setSelectedRowKeys(keys, boolean)，防止静默覆盖导致选中相反的行
    if (isBoolean(options)) {
      console.warn(
        "[UTable] setSelectedRowKeys(keys, boolean) 已废弃并已自动转发至 toggleRowsSelection(keys, checked)。" +
          "请迁移为 toggleRowsSelection(keys, checked) 或 setSelectedRowKeys(keys, { clearSelection: false })。",
      );
      this.toggleRowsSelection(keys, options);
      return;
    }
    this.grid?.setSelectedRowKeys(keys, options);
    this.notifySelectionChangedIfStandalone();
  }

  /** 批量增量勾选、取消或取反指定行 */
  toggleRowsSelection(keys: readonly RowKey[], checked?: boolean): void {
    this.grid?.toggleRowsSelection(keys, checked);
    this.notifySelectionChangedIfStandalone();
  }

  /** 清空全部勾选状态 */
  clearSelection(): void {
    this.grid?.clearSelection();
    this.notifySelectionChangedIfStandalone();
  }

  /** 全选 / 取消全选 */
  toggleAllSelection(checked?: boolean): void {
    this.grid?.toggleAllSelection(checked);
    this.notifySelectionChangedIfStandalone();
  }

  /** 获取单选选中行主键 */
  getRadioRowKey(): RowKey | null {
    return this.radioRowKey.value;
  }

  /** 获取单选选中行数据 */
  getRadioRow(): Row | null {
    return this.radioRow.value;
  }

  /** 设置单选选中行 */
  setRadioRowKey(rowKey: RowKey | null): void {
    this.grid?.setRadioRowKey(rowKey);
    this.notifySelectionChangedIfStandalone();
  }

  /** 清空单选选中状态 */
  clearRadio(): void {
    this.setRadioRowKey(null);
  }

  /** 设置指定列筛选条件（传 `{ silent: true }` 时不派发 filter-change 且不重置页码） */
  setFilter(
    colId: string,
    value: ColumnFilterValue | null,
    options?: { silent?: boolean },
  ): void {
    this.grid?.setFilter(colId, value, options);
    this.notifySelectionChangedIfStandalone();
  }

  /** 整体替换全部列筛选条件（传 `{ silent: true }` 时不派发 filter-change 且不重置页码） */
  setFilters(filters: ColumnFilterMap, options?: { silent?: boolean }): void {
    this.grid?.setFilters(filters, options);
    this.notifySelectionChangedIfStandalone();
  }

  /** 清除列筛选条件（传 `{ silent: true }` 时不派发 filter-change 且不重置页码） */
  clearFilters(colId?: string, options?: { silent?: boolean }): void {
    this.grid?.clearFilters(colId, options);
    this.notifySelectionChangedIfStandalone();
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

  /** 读取当前校验错误映射 */
  getValidationErrors(): ValidationErrorMap {
    return this.grid?.getValidationErrors() ?? new Map<RowKey, Record<string, string>>();
  }

  /** 获取当前主题 */
  getTheme(): GridTheme {
    const stateTheme = this.state.value.theme;
    return this.grid?.getTheme() ?? stateTheme ?? "light";
  }

  /** 撤销最近修改 */
  undo(): boolean {
    const ok = this.grid?.undo() ?? false;
    if (ok) this.notifySelectionChangedIfStandalone();
    return ok;
  }

  /** 重做最近被撤销修改 */
  redo(): boolean {
    const ok = this.grid?.redo() ?? false;
    if (ok) this.notifySelectionChangedIfStandalone();
    return ok;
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
}

export { UTableApi as TableApi };
