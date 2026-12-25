import {
  DEFAULT_LOCALE,
  isNumber,
  isObject,
  type ColumnFilterConfig,
  type ColumnFilterOption,
  type ColumnFilterType,
  type ColumnFilterValue,
  type GridLocale,
  type LayoutColumn,
} from "../core";
import { attachPopupLayer, type PopupLayerOptions } from "./popupLayer";

export interface FilterPopoverControllerOptions<Row> {
  rootEl: HTMLElement;
  getColumn: (colId: string) => LayoutColumn<Row> | undefined;
  getFilterValue: (colId: string) => ColumnFilterValue | undefined;
  getDistinctOptions: (col: LayoutColumn<Row>) => ColumnFilterOption[];
  getLocale?: () => GridLocale;
  getPopupLayerOptions?: () => PopupLayerOptions;
  onApply: (colId: string, value: ColumnFilterValue | null) => void;
}

/**
 * 表头列筛选弹出层控制器（按需懒挂载至 body 并自动跟随根主题与视口防溢出）。
 */
export class FilterPopoverController<Row = Record<string, unknown>> {
  private readonly opts: FilterPopoverControllerOptions<Row>;
  private popoverEl: HTMLDivElement | null = null;
  private activeColId: string | null = null;
  private destroyed = false;

  constructor(options: FilterPopoverControllerOptions<Row>) {
    this.opts = options;
  }

  /** 是否处于打开态 */
  isOpen(): boolean {
    return Boolean(this.popoverEl && !this.popoverEl.hidden && this.activeColId !== null);
  }

  /** 打开或切换指定列的筛选弹出层 */
  toggle(colId: string, anchorEl: HTMLElement): void {
    if (this.destroyed) return;
    if (this.isOpen() && this.activeColId === colId) {
      this.close();
      return;
    }

    const col = this.opts.getColumn(colId);
    if (!col || !col.filter) return;

    const filterCfg: ColumnFilterConfig<Row> = isObject(col.filter)
      ? col.filter
      : {};
    const filterType: ColumnFilterType = filterCfg.type ?? "text";

    this.ensureMounted();
    if (!this.popoverEl) return;

    const loc = this.opts.getLocale ? this.opts.getLocale() : DEFAULT_LOCALE;
    this.activeColId = colId;
    this.popoverEl.dataset.theme = this.opts.rootEl.dataset.theme ?? "light";
    if (this.opts.rootEl.dataset.themeLocked === "1") {
      this.popoverEl.dataset.themeLocked = "1";
    } else {
      delete this.popoverEl.dataset.themeLocked;
    }
    this.popoverEl.textContent = "";

    const header = document.createElement("div");
    header.className = "ut-filter-pop-head";
    const title = document.createElement("span");
    title.className = "ut-filter-pop-title";
    title.textContent = `${col.def.title || col.colId} · ${loc.filterTitle}`;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ut-filter-pop-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => this.close());
    header.append(title, closeBtn);
    this.popoverEl.appendChild(header);

    const body = document.createElement("div");
    body.className = "ut-filter-pop-body";
    this.popoverEl.appendChild(body);

    const curVal = this.opts.getFilterValue(colId);
    let readDraft!: () => ColumnFilterValue | null;

    if (filterType === "select") {
      const options = filterCfg.options ?? this.opts.getDistinctOptions(col);
      const selectedSet = new Set<string>(
        (curVal?.selectedValues ?? []).map((v) => String(v)),
      );

      const searchInput = document.createElement("input");
      searchInput.type = "text";
      searchInput.className = "ut-filter-input";
      searchInput.placeholder = filterCfg.placeholder ?? loc.filterSearchPlaceholder;

      const quickBar = document.createElement("div");
      quickBar.className = "ut-filter-quick-bar";
      const btnSelectAll = document.createElement("button");
      btnSelectAll.type = "button";
      btnSelectAll.className = "ut-filter-link-btn";
      btnSelectAll.textContent = loc.filterSelectAll;
      const btnClearSel = document.createElement("button");
      btnClearSel.type = "button";
      btnClearSel.className = "ut-filter-link-btn";
      btnClearSel.textContent = loc.filterClearSelection;
      quickBar.append(btnSelectAll, btnClearSel);

      const listEl = document.createElement("div");
      listEl.className = "ut-filter-options";

      const checkboxes: Array<{
        rowEl: HTMLLabelElement;
        cb: HTMLInputElement;
        option: ColumnFilterOption;
      }> = [];

      for (let i = 0; i < options.length; i++) {
        const opt = options[i]!;
        const rowEl = document.createElement("label");
        rowEl.className = "ut-filter-option";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selectedSet.has(String(opt.value));
        cb.addEventListener("change", () => {
          const k = String(opt.value);
          if (cb.checked) selectedSet.add(k);
          else selectedSet.delete(k);
        });
        const span = document.createElement("span");
        span.textContent = opt.label;
        rowEl.append(cb, span);
        listEl.appendChild(rowEl);
        checkboxes.push({ rowEl, cb, option: opt });
      }

      if (options.length === 0) {
        const empty = document.createElement("div");
        empty.className = "ut-filter-empty";
        empty.textContent = loc.filterEmptyOptions;
        listEl.appendChild(empty);
      }

      searchInput.addEventListener("input", () => {
        const q = searchInput.value.trim().toLowerCase();
        for (let i = 0; i < checkboxes.length; i++) {
          const item = checkboxes[i]!;
          const match = !q || item.option.label.toLowerCase().includes(q);
          item.rowEl.style.display = match ? "" : "none";
        }
      });

      btnSelectAll.addEventListener("click", () => {
        for (let i = 0; i < checkboxes.length; i++) {
          const item = checkboxes[i]!;
          if (item.rowEl.style.display === "none") continue;
          item.cb.checked = true;
          selectedSet.add(String(item.option.value));
        }
      });

      btnClearSel.addEventListener("click", () => {
        for (let i = 0; i < checkboxes.length; i++) {
          const item = checkboxes[i]!;
          item.cb.checked = false;
        }
        selectedSet.clear();
      });

      body.append(searchInput, quickBar, listEl);
      readDraft = () => {
        const vals: Array<string | number | boolean> = [];
        for (let i = 0; i < options.length; i++) {
          const opt = options[i]!;
          if (selectedSet.has(String(opt.value))) vals.push(opt.value);
        }
        return vals.length > 0 ? { type: "select", selectedValues: vals } : null;
      };
    } else if (filterType === "number") {
      const rangeRow = document.createElement("div");
      rangeRow.className = "ut-filter-range-row";

      const minInput = document.createElement("input");
      minInput.type = "number";
      minInput.className = "ut-filter-input";
      minInput.placeholder = loc.filterMinPlaceholder;
      if (isNumber(curVal?.min)) minInput.value = String(curVal.min);

      const sep = document.createElement("span");
      sep.className = "ut-filter-range-sep";
      sep.textContent = "—";

      const maxInput = document.createElement("input");
      maxInput.type = "number";
      maxInput.className = "ut-filter-input";
      maxInput.placeholder = loc.filterMaxPlaceholder;
      if (isNumber(curVal?.max)) maxInput.value = String(curVal.max);

      const submitOnEnter = (e: KeyboardEvent): void => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyAndClose();
        }
      };
      minInput.addEventListener("keydown", submitOnEnter);
      maxInput.addEventListener("keydown", submitOnEnter);

      rangeRow.append(minInput, sep, maxInput);
      body.appendChild(rangeRow);

      readDraft = () => {
        const minStr = minInput.value.trim();
        const maxStr = maxInput.value.trim();
        const min = minStr !== "" ? Number(minStr) : null;
        const max = maxStr !== "" ? Number(maxStr) : null;
        const validMin = min !== null && Number.isFinite(min) ? min : null;
        const validMax = max !== null && Number.isFinite(max) ? max : null;
        if (validMin === null && validMax === null) return null;
        return { type: "number", min: validMin, max: validMax };
      };
      queueMicrotask(() => minInput.focus());
    } else {
      const modeSelect = document.createElement("select");
      modeSelect.className = "ut-filter-select";
      const modes: Array<{ label: string; value: "contains" | "equals" | "startsWith" }> = [
        { label: loc.filterContains, value: "contains" },
        { label: loc.filterEquals, value: "equals" },
        { label: loc.filterStartsWith, value: "startsWith" },
      ];
      for (let i = 0; i < modes.length; i++) {
        const o = document.createElement("option");
        o.value = modes[i]!.value;
        o.textContent = modes[i]!.label;
        modeSelect.appendChild(o);
      }
      modeSelect.value = curVal?.textMode ?? "contains";

      const textInput = document.createElement("input");
      textInput.type = "text";
      textInput.className = "ut-filter-input";
      textInput.placeholder = filterCfg.placeholder ?? loc.filterTextPlaceholder;
      textInput.value = curVal?.text ?? "";
      textInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyAndClose();
        }
      });

      body.append(modeSelect, textInput);
      readDraft = () => {
        const text = textInput.value.trim();
        if (!text) return null;
        return {
          type: "text",
          text,
          textMode: modeSelect.value as "contains" | "equals" | "startsWith",
        };
      };
      queueMicrotask(() => {
        textInput.focus();
        textInput.select();
      });
    }

    const footer = document.createElement("div");
    footer.className = "ut-filter-pop-footer";

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "ut-filter-btn";
    resetBtn.textContent = loc.filterReset;
    resetBtn.addEventListener("click", () => {
      const targetColId = this.activeColId;
      this.close();
      if (targetColId) this.opts.onApply(targetColId, null);
    });

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "ut-filter-btn is-primary";
    applyBtn.textContent = loc.filterApply;

    const applyAndClose = (): void => {
      const targetColId = this.activeColId;
      const nextVal = readDraft();
      this.close();
      if (targetColId) this.opts.onApply(targetColId, nextVal);
    };
    applyBtn.addEventListener("click", applyAndClose);

    footer.append(resetBtn, applyBtn);
    this.popoverEl.appendChild(footer);

    this.popoverEl.hidden = false;
    this.popoverEl.style.left = "0px";
    this.popoverEl.style.top = "0px";

    const anchorRect = anchorEl.getBoundingClientRect();
    const popRect = this.popoverEl.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(
      pad,
      Math.min(anchorRect.left, window.innerWidth - popRect.width - pad),
    );
    const top = Math.max(
      pad,
      Math.min(anchorRect.bottom + 6, window.innerHeight - popRect.height - pad),
    );
    this.popoverEl.style.left = `${Math.round(left)}px`;
    this.popoverEl.style.top = `${Math.round(top)}px`;
  }

  private ensureMounted(): void {
    if (!this.popoverEl) {
      const el = document.createElement("div");
      el.className = "ut-filter-popover";
      el.hidden = true;
      this.popoverEl = el;
      document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
      document.addEventListener("keydown", this.handleDocumentKeyDown);
      window.addEventListener("resize", this.close);
    }
    attachPopupLayer(
      this.popoverEl,
      this.opts.rootEl,
      this.opts.getPopupLayerOptions?.(),
      10060,
      60,
    );
  }

  private readonly handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.isOpen() || !this.popoverEl) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (this.popoverEl.contains(target) || target.closest("[data-ut-filter]")) return;
    this.close();
  };

  private readonly handleDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.isOpen()) {
      this.close();
    }
  };

  /** 关闭筛选弹出层 */
  readonly close = (): void => {
    if (!this.popoverEl || this.popoverEl.hidden) return;
    this.popoverEl.hidden = true;
    this.activeColId = null;
  };

  /** 销毁控制器并解除全局监听器 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.removeEventListener("keydown", this.handleDocumentKeyDown);
    window.removeEventListener("resize", this.close);
    this.popoverEl?.remove();
    this.popoverEl = null;
    this.activeColId = null;
  }
}
