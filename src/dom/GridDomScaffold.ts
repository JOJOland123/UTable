import type { GridDensity, GridLocale, GridOptions, GridTheme } from "../core";
import { applyContainerSize, applyThemeTokens, buildRootClassName, getEffectiveHeight } from "./gridHelpers";

/** 表格基础 DOM 骨架节点集合 */
export interface GridDomScaffold {
  rootEl: HTMLDivElement;
  exitMaxBtn: HTMLButtonElement;
  loadingOverlayEl: HTMLDivElement;
  loadingTextEl: HTMLSpanElement;
  viewportEl: HTMLDivElement;
  canvasEl: HTMLDivElement;
  headerEl: HTMLDivElement;
  pinnedTopEl: HTMLDivElement;
  stickyGroupEl: HTMLDivElement;
  stickyGroupBarInner: HTMLDivElement;
  stickyGroupTitleNode: Text;
  stickyGroupAggEl: HTMLDivElement;
  bodyEl: HTMLDivElement;
  emptyEl: HTMLDivElement;
  pinnedBottomEl: HTMLDivElement;
}

/** 创建表格 DOM 骨架的初始化参数 */
export interface GridDomScaffoldOptions<Row> {
  options: GridOptions<Row>;
  gridId: string;
  density: GridDensity;
  theme: GridTheme;
  locale: GridLocale;
  loadingEnabled: boolean;
  showHeaderEnabled: boolean;
  appliedThemeTokenKeys: Set<string>;
  onExitMaximize: () => void;
  onStickyGroupClick: () => void;
}

/**
 * 搭建表格单视口 DOM 骨架（rootEl / viewport / canvas / header / pinned / stickyGroup / body / empty）
 * @param params 骨架初始化配置与交互回调
 * @returns 构建完成的全部核心 DOM 节点引用
 */
export function createGridDomScaffold<Row>(
  params: GridDomScaffoldOptions<Row>,
): GridDomScaffold {
  const {
    options,
    gridId,
    density,
    theme,
    locale,
    loadingEnabled,
    showHeaderEnabled,
    appliedThemeTokenKeys,
    onExitMaximize,
    onStickyGroupClick,
  } = params;

  const rootEl = document.createElement("div");
  rootEl.className = buildRootClassName(options, false, density);
  rootEl.dataset.utGridId = gridId;
  rootEl.dataset.theme = theme;
  if (options.theme !== undefined) {
    rootEl.dataset.themeLocked = "1";
  }
  rootEl.setAttribute("role", "grid");
  rootEl.tabIndex = -1;
  applyContainerSize(rootEl, getEffectiveHeight(options.height, options.stickyHeader));
  applyThemeTokens(rootEl, options.themeTokens, appliedThemeTokenKeys);

  const exitMaxBtn = document.createElement("button");
  exitMaxBtn.type = "button";
  exitMaxBtn.className = "ut-exit-max-btn";
  exitMaxBtn.textContent = locale.exitFullscreen;
  exitMaxBtn.addEventListener("click", onExitMaximize);

  const loadingOverlayEl = document.createElement("div");
  loadingOverlayEl.className = "ut-loading-overlay";
  loadingOverlayEl.setAttribute("aria-busy", "true");
  loadingOverlayEl.hidden = !loadingEnabled;
  const loadingBoxEl = document.createElement("div");
  loadingBoxEl.className = "ut-loading-box";
  const loadingSpinnerEl = document.createElement("span");
  loadingSpinnerEl.className = "ut-loading-spinner";
  loadingSpinnerEl.setAttribute("aria-hidden", "true");
  const loadingTextEl = document.createElement("span");
  loadingTextEl.className = "ut-loading-text";
  loadingTextEl.textContent = locale.loadingText;
  loadingBoxEl.append(loadingSpinnerEl, loadingTextEl);
  loadingOverlayEl.appendChild(loadingBoxEl);

  const viewportEl = document.createElement("div");
  viewportEl.className = "ut-viewport";

  const canvasEl = document.createElement("div");
  canvasEl.className = "ut-canvas";

  const headerEl = document.createElement("div");
  headerEl.className = "ut-header";
  headerEl.setAttribute("role", "rowgroup");
  if (!showHeaderEnabled) {
    headerEl.style.display = "none";
    rootEl.classList.add("ut-no-header");
  }

  const pinnedTopEl = document.createElement("div");
  pinnedTopEl.className = "ut-pinned-top";
  pinnedTopEl.setAttribute("role", "rowgroup");
  pinnedTopEl.style.display = "none";

  const stickyGroupEl = document.createElement("div");
  stickyGroupEl.className = "ut-sticky-group-bar";
  stickyGroupEl.style.display = "none";
  const stickyGroupBarInner = document.createElement("div");
  stickyGroupBarInner.className = "ut-group-bar";
  stickyGroupBarInner.dataset.gridInteractive = "1";
  const stickyGroupChevron = document.createElement("span");
  stickyGroupChevron.className = "ut-group-chevron is-expanded";
  stickyGroupChevron.innerHTML =
    '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const stickyGroupTitleEl = document.createElement("span");
  stickyGroupTitleEl.className = "ut-group-title";
  const stickyGroupTitleNode = document.createTextNode("");
  stickyGroupTitleEl.appendChild(stickyGroupTitleNode);
  const stickyGroupAggEl = document.createElement("div");
  stickyGroupAggEl.className = "ut-group-aggs";
  stickyGroupBarInner.append(stickyGroupChevron, stickyGroupTitleEl, stickyGroupAggEl);
  stickyGroupEl.appendChild(stickyGroupBarInner);
  stickyGroupBarInner.addEventListener("click", (e) => {
    e.stopPropagation();
    onStickyGroupClick();
  });

  const bodyEl = document.createElement("div");
  bodyEl.className = "ut-body";
  bodyEl.setAttribute("role", "rowgroup");

  const emptyEl = document.createElement("div");
  emptyEl.className = "ut-empty";
  emptyEl.hidden = true;

  const pinnedBottomEl = document.createElement("div");
  pinnedBottomEl.className = "ut-pinned-bottom";
  pinnedBottomEl.setAttribute("role", "rowgroup");
  pinnedBottomEl.style.display = "none";

  canvasEl.appendChild(headerEl);
  canvasEl.appendChild(pinnedTopEl);
  canvasEl.appendChild(stickyGroupEl);
  bodyEl.appendChild(emptyEl);
  canvasEl.appendChild(bodyEl);
  canvasEl.appendChild(pinnedBottomEl);
  viewportEl.appendChild(canvasEl);

  return {
    rootEl,
    exitMaxBtn,
    loadingOverlayEl,
    loadingTextEl,
    viewportEl,
    canvasEl,
    headerEl,
    pinnedTopEl,
    stickyGroupEl,
    stickyGroupBarInner,
    stickyGroupTitleNode,
    stickyGroupAggEl,
    bodyEl,
    emptyEl,
    pinnedBottomEl,
  };
}
