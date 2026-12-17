import type { GridLocale } from "./types";

/** 简体中文默认文案表 */
export const ZH_CN_LOCALE: GridLocale = {
  emptyText: "暂无数据",
  emptyFilteredText: "未找到匹配筛选条件的数据",
  loadingText: "加载中...",
  sortAsc: "点击升序",
  sortDesc: "点击降序",
  clearSort: "取消排序",
  exitFullscreen: "退出全屏 (ESC)",
  editableTitle: "可编辑",
  filterTitle: "筛选",
  filterSearchPlaceholder: "过滤候选项...",
  filterTextPlaceholder: "输入关键词筛选...",
  filterMinPlaceholder: "最小值",
  filterMaxPlaceholder: "最大值",
  filterSelectAll: "全选可见",
  filterClearSelection: "清空勾选",
  filterEmptyOptions: "暂无可筛选枚举项",
  filterReset: "重置",
  filterApply: "确定",
  filterContains: "包含 (contains)",
  filterEquals: "精确等于 (equals)",
  filterStartsWith: "前缀匹配 (startsWith)",
  searchPlaceholder: "查找表格内容...",
  replacePlaceholder: "替换为...",
  replace: "替换",
  replaceAll: "全替换",
  statusTotal: "总行",
  statusSelected: "已选",
  statusRange: "选区",
  statusCount: "计数",
  statusSum: "求和",
  statusAvg: "均值",
  statusMin: "最小",
  statusMax: "最大",
  statusHint: "拖拽框选可实时聚合",
};

/** 英文文案表 */
export const EN_US_LOCALE: GridLocale = {
  emptyText: "No data",
  emptyFilteredText: "No matching records",
  loadingText: "Loading...",
  sortAsc: "Sort ascending",
  sortDesc: "Sort descending",
  clearSort: "Clear sort",
  exitFullscreen: "Exit Fullscreen (ESC)",
  editableTitle: "Editable",
  filterTitle: "Filter",
  filterSearchPlaceholder: "Search options...",
  filterTextPlaceholder: "Filter keyword...",
  filterMinPlaceholder: "Min",
  filterMaxPlaceholder: "Max",
  filterSelectAll: "Select visible",
  filterClearSelection: "Clear",
  filterEmptyOptions: "No options available",
  filterReset: "Reset",
  filterApply: "Apply",
  filterContains: "Contains",
  filterEquals: "Equals",
  filterStartsWith: "Starts with",
  searchPlaceholder: "Find in table...",
  replacePlaceholder: "Replace with...",
  replace: "Replace",
  replaceAll: "Replace All",
  statusTotal: "Total",
  statusSelected: "Selected",
  statusRange: "Range",
  statusCount: "Count",
  statusSum: "Sum",
  statusAvg: "Avg",
  statusMin: "Min",
  statusMax: "Max",
  statusHint: "Drag cells to aggregate",
};

/** 默认内置语言包 */
export const DEFAULT_LOCALE: GridLocale = ZH_CN_LOCALE;

/** 合并部分国际化覆盖配置，返回完整可用的 GridLocale */
export function mergeLocale(partial?: Partial<GridLocale>): GridLocale {
  if (!partial) return { ...DEFAULT_LOCALE };
  return { ...DEFAULT_LOCALE, ...partial };
}
