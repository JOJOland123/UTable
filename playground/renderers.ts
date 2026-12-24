import type {
  CellRenderParams,
  CustomMountAdapter,
  FullWidthRenderParams,
  HeaderRenderParams,
  RowKey,
} from "../src";
import {
  CURRENCY_SYMBOL_MAP,
  MEMBER_STATUS_META,
  salaryFormatter,
} from "./mockData";
import type {
  CurrencyCode,
  MemberTag,
  OrgTreeRow,
  PersonProfileRow,
  SeniorityBand,
  SkillAssessment,
  WorkExperience,
} from "./mockData";

export type FormRenderMode = "fast" | "native";

let currentFormRenderMode: FormRenderMode = "fast";

/** 切换内联表单渲染模式：fast（默认极速轻量按需激活）/ native（常驻原生控件） */
export function setFormRenderMode(mode: FormRenderMode): void {
  currentFormRenderMode = mode;
}

const SENIORITY_LABEL: Record<SeniorityBand, string> = {
  JUNIOR: "初级 IC",
  SENIOR: "资深 IC",
  LEAD: "团队负责人",
};

/** 创建纯 DOM 多行堆叠表头适配器 */
export function createStackedHeaderRenderer(
  lines: readonly string[],
): CustomMountAdapter<HeaderRenderParams<PersonProfileRow>> {
  return {
    mount(container) {
      const wrap = document.createElement("div");
      wrap.className = "ut-biz-stack";
      for (let i = 0; i < lines.length; i++) {
        const div = document.createElement("div");
        div.className = i === 0 ? "ut-biz-hd-main" : "ut-biz-hd-sub";
        div.textContent = lines[i]!;
        wrap.appendChild(div);
      }
      container.appendChild(wrap);
    },
  };
}

/**
 * 复用既有 Text 节点原地更新文本，避免 `.textContent =` 在滚动复用时反复销毁与分配新 Text 节点。
 * @param el 目标文本容器元素
 * @param text 最新文本内容
 */
function setText(el: HTMLElement, text: string): void {
  const first = el.firstChild;
  if (first && first.nodeType === 3 && first.nextSibling === null) {
    if (first.nodeValue !== text) {
      first.nodeValue = text;
    }
    return;
  }
  el.textContent = text;
}

function createTextDiv(className: string, text = ""): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  el.appendChild(document.createTextNode(text));
  return el;
}

/* ==================== 1. 左固定：人员工号与所属部门卡片 ==================== */

interface PersonCardRefs {
  empSpan: HTMLSpanElement;
  copyBtn: HTMLButtonElement;
  badgePill: HTMLSpanElement;
  titleDiv: HTMLDivElement;
  deptDiv: HTMLDivElement;
  typeDiv: HTMLDivElement;
  noticeDiv: HTMLDivElement;
  lastKey: string;
  currentEmployeeNo: string;
  copyTimer: number | null;
}

const personCardRefsMap = new WeakMap<HTMLElement, PersonCardRefs>();

export const personCardRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = document.createElement("div");
    wrap.className = "ut-biz-stack ut-biz-order-card";

    const topLine = document.createElement("div");
    topLine.className = "ut-biz-order-top";

    const empSpan = document.createElement("span");
    empSpan.className = "ut-biz-mono ut-biz-strong";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "ut-biz-copy-btn";
    copyBtn.title = "复制员工工号";
    copyBtn.textContent = "复制";

    const badgePill = document.createElement("span");
    badgePill.className = "ut-biz-mini-pill";

    topLine.append(empSpan, copyBtn, badgePill);

    const titleDiv = createTextDiv("ut-biz-sub");
    const deptDiv = createTextDiv("ut-biz-sub");
    const typeDiv = createTextDiv("ut-biz-order-type");
    const noticeDiv = createTextDiv("ut-biz-danger-tag");

    wrap.append(topLine, titleDiv, deptDiv, typeDiv, noticeDiv);
    container.appendChild(wrap);

    const refs: PersonCardRefs = {
      empSpan,
      copyBtn,
      badgePill,
      titleDiv,
      deptDiv,
      typeDiv,
      noticeDiv,
      lastKey: "",
      currentEmployeeNo: params.row.employeeNo,
      copyTimer: null,
    };

    copyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void navigator.clipboard?.writeText(refs.currentEmployeeNo);
      if (refs.copyTimer !== null) window.clearTimeout(refs.copyTimer);
      copyBtn.textContent = "复制";
      setText(copyBtn, "已复制");
      copyBtn.classList.add("is-copied");
      refs.copyTimer = window.setTimeout(() => {
        refs.copyTimer = null;
        setText(copyBtn, "复制");
        copyBtn.classList.remove("is-copied");
      }, 1000);
    });

    personCardRefsMap.set(container, refs);
    syncPersonCardRefs(refs, params.row);
  },
  update(container, params) {
    const refs = personCardRefsMap.get(container);
    if (refs) syncPersonCardRefs(refs, params.row);
  },
  unmount(container) {
    const refs = personCardRefsMap.get(container);
    if (refs?.copyTimer !== null && refs?.copyTimer !== undefined) {
      window.clearTimeout(refs.copyTimer);
    }
    personCardRefsMap.delete(container);
  },
};

function syncPersonCardRefs(refs: PersonCardRefs, row: PersonProfileRow): void {
  if (refs.currentEmployeeNo !== row.employeeNo) {
    refs.currentEmployeeNo = row.employeeNo;
    if (refs.copyTimer !== null) {
      window.clearTimeout(refs.copyTimer);
      refs.copyTimer = null;
    }
    if (refs.copyBtn.classList.contains("is-copied")) {
      refs.copyBtn.classList.remove("is-copied");
      setText(refs.copyBtn, "复制");
    }
  }
  const sig = `${row.employeeNo}|${row.highlightBadge}|${row.jobTitle}|${row.department}|${row.employmentType}|${row.noticeTag}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;

  setText(refs.empSpan, row.employeeNo);
  if (row.highlightBadge) {
    refs.badgePill.style.display = "inline-flex";
    setText(refs.badgePill, row.highlightBadge);
  } else {
    refs.badgePill.style.display = "none";
  }
  setText(refs.titleDiv, row.jobTitle);
  setText(refs.deptDiv, row.department);

  setText(refs.typeDiv, row.employmentType);
  refs.typeDiv.classList.toggle("is-danger", row.employmentType === "特聘专家");

  if (row.noticeTag) {
    refs.noticeDiv.style.display = "block";
    setText(refs.noticeDiv, row.noticeTag);
  } else {
    refs.noticeDiv.style.display = "none";
  }
}

/* ==================== 2. 档案编号 / 办公方式 ==================== */

interface TwoLineRefs {
  topDiv: HTMLDivElement;
  bottomDiv: HTMLDivElement;
  lastKey: string;
}

const archiveRefsMap = new WeakMap<HTMLElement, TwoLineRefs>();

export const archiveWorkModeRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-stack");
    const topDiv = createTextDiv("ut-biz-mono ut-biz-strong");
    const bottomDiv = createTextDiv("ut-biz-sub");
    wrap.append(topDiv, bottomDiv);
    container.appendChild(wrap);
    const refs: TwoLineRefs = { topDiv, bottomDiv, lastKey: "" };
    archiveRefsMap.set(container, refs);
    syncArchiveRefs(refs, params.row);
  },
  update(container, params) {
    const refs = archiveRefsMap.get(container);
    if (refs) syncArchiveRefs(refs, params.row);
  },
  unmount(container) {
    archiveRefsMap.delete(container);
  },
};

function syncArchiveRefs(refs: TwoLineRefs, row: PersonProfileRow): void {
  const sig = `${row.archiveCode}|${row.workMode}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;
  setText(refs.topDiv, row.archiveCode);
  setText(refs.bottomDiv, row.workMode);
}

/* ==================== 3. 个人特长标签（预创建槽位零重建） ==================== */

interface TagCellRefs {
  wrap: HTMLDivElement;
  emptyEl: HTMLDivElement;
  chips: HTMLSpanElement[];
  lastRef: readonly MemberTag[] | null;
}

const tagRefsMap = new WeakMap<HTMLElement, TagCellRefs>();

function createTagChip(): HTMLSpanElement {
  const chip = document.createElement("span");
  chip.className = "ut-biz-tag-chip";
  chip.style.display = "none";
  return chip;
}

export const tagListRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-tags");
    const emptyEl = createTextDiv("ut-biz-muted", "-");
    emptyEl.style.display = "none";
    wrap.appendChild(emptyEl);
    container.appendChild(wrap);

    const refs: TagCellRefs = { wrap, emptyEl, chips: [], lastRef: null };
    tagRefsMap.set(container, refs);
    syncTagRefs(refs, params.row.tags);
  },
  update(container, params) {
    const refs = tagRefsMap.get(container);
    if (refs) syncTagRefs(refs, params.row.tags);
  },
  unmount(container) {
    tagRefsMap.delete(container);
  },
};

function syncTagRefs(refs: TagCellRefs, tags: readonly MemberTag[]): void {
  if (refs.lastRef === tags) return;
  refs.lastRef = tags;

  if (tags.length === 0) {
    if (refs.emptyEl.style.display !== "block") refs.emptyEl.style.display = "block";
    for (let i = 0; i < refs.chips.length; i++) {
      const chip = refs.chips[i]!;
      if (chip.style.display !== "none") chip.style.display = "none";
    }
    return;
  }

  if (refs.emptyEl.style.display !== "none") refs.emptyEl.style.display = "none";
  while (refs.chips.length < tags.length) {
    const chip = createTagChip();
    refs.chips.push(chip);
    refs.wrap.appendChild(chip);
  }

  for (let i = 0; i < refs.chips.length; i++) {
    const chip = refs.chips[i]!;
    if (i < tags.length) {
      const t = tags[i]!;
      if (chip.style.display !== "inline-flex") chip.style.display = "inline-flex";
      if (chip.dataset.bg !== t.bg) {
        chip.dataset.bg = t.bg;
        chip.style.backgroundColor = t.bg;
      }
      if (chip.dataset.fg !== t.color) {
        chip.dataset.fg = t.color;
        chip.style.color = t.color;
      }
      setText(chip, t.label);
    } else if (chip.style.display !== "none") {
      chip.style.display = "none";
    }
  }
}

/* ==================== 4. 团队与项目履历卡片（预创建 3 段零重建） ==================== */

interface ExpSlotDom {
  divider: HTMLDivElement | null;
  rowEl: HTMLDivElement;
  orgText: HTMLDivElement;
  periodText: HTMLDivElement;
  locText: HTMLDivElement;
  projectText: HTMLDivElement;
  roleCol: HTMLDivElement;
  levelCol: HTMLDivElement;
}

interface ExpRefs {
  wrap: HTMLDivElement;
  slots: ExpSlotDom[];
  lastRef: readonly WorkExperience[] | null;
}

const expRefsMap = new WeakMap<HTMLElement, ExpRefs>();

function createExpSlot(withDivider: boolean): ExpSlotDom {
  const divider = withDivider ? createTextDiv("ut-biz-seg-divider") : null;
  if (divider) divider.style.display = "none";

  const rowEl = createTextDiv("ut-biz-seg-row");
  rowEl.style.display = "none";

  const orgCol = createTextDiv("ut-biz-seg-col ut-biz-seg-route");
  const orgText = createTextDiv("ut-biz-seg-strong");
  const periodText = createTextDiv("ut-biz-sub ut-biz-mono");
  orgCol.append(orgText, periodText);

  const projCol = createTextDiv("ut-biz-seg-col ut-biz-seg-date");
  const locText = createTextDiv("ut-biz-sub");
  const projectText = createTextDiv("ut-biz-seg-strong");
  projCol.append(locText, projectText);

  const roleCol = createTextDiv("ut-biz-seg-col ut-biz-seg-code");
  const levelCol = createTextDiv("ut-biz-seg-col ut-biz-seg-cabin");

  rowEl.append(orgCol, projCol, roleCol, levelCol);

  return {
    divider,
    rowEl,
    orgText,
    periodText,
    locText,
    projectText,
    roleCol,
    levelCol,
  };
}

export const experiencesRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-seg-list");
    container.appendChild(wrap);

    const refs: ExpRefs = { wrap, slots: [], lastRef: null };
    expRefsMap.set(container, refs);
    syncExpRefs(refs, params.row.experiences);
  },
  update(container, params) {
    const refs = expRefsMap.get(container);
    if (refs) syncExpRefs(refs, params.row.experiences);
  },
  unmount(container) {
    expRefsMap.delete(container);
  },
};

function syncExpRefs(refs: ExpRefs, experiences: readonly WorkExperience[]): void {
  if (refs.lastRef === experiences) return;
  refs.lastRef = experiences;

  while (refs.slots.length < experiences.length) {
    const slot = createExpSlot(refs.slots.length > 0);
    refs.slots.push(slot);
    if (slot.divider) refs.wrap.appendChild(slot.divider);
    refs.wrap.appendChild(slot.rowEl);
  }

  for (let i = 0; i < refs.slots.length; i++) {
    const slot = refs.slots[i]!;
    if (i < experiences.length) {
      const exp = experiences[i]!;
      if (slot.divider && slot.divider.style.display !== "block") {
        slot.divider.style.display = "block";
      }
      if (slot.rowEl.style.display !== "flex") slot.rowEl.style.display = "flex";
      setText(slot.orgText, exp.org);
      setText(slot.periodText, exp.period);
      setText(slot.locText, exp.location);
      setText(slot.projectText, exp.project);
      setText(slot.roleCol, exp.role);
      setText(slot.levelCol, exp.level);
    } else {
      if (slot.divider && slot.divider.style.display !== "none") {
        slot.divider.style.display = "none";
      }
      if (slot.rowEl.style.display !== "none") slot.rowEl.style.display = "none";
    }
  }
}

/* ==================== 5. 企业邮箱 / 办公分机 ==================== */

const contactRefsMap = new WeakMap<HTMLElement, TwoLineRefs>();

export const contactRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-stack");
    const topDiv = createTextDiv("ut-biz-mono ut-biz-strong");
    const bottomDiv = createTextDiv("ut-biz-mono ut-biz-sub");
    wrap.append(topDiv, bottomDiv);
    container.appendChild(wrap);
    const refs: TwoLineRefs = { topDiv, bottomDiv, lastKey: "" };
    contactRefsMap.set(container, refs);
    syncContactRefs(refs, params.row);
  },
  update(container, params) {
    const refs = contactRefsMap.get(container);
    if (refs) syncContactRefs(refs, params.row);
  },
  unmount(container) {
    contactRefsMap.delete(container);
  },
};

function syncContactRefs(refs: TwoLineRefs, row: PersonProfileRow): void {
  const sig = `${row.email}|${row.phoneExt}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;
  setText(refs.topDiv, row.email || "-");
  setText(refs.bottomDiv, row.phoneExt || "-");
}

/* ==================== 6. 内联多表单：姓名 / 职级定位 / 常驻城市 ==================== */

interface FastFieldSlot {
  host: HTMLDivElement;
  fakeEl: HTMLDivElement;
  editorEl: HTMLInputElement | HTMLSelectElement | null;
  lastText: string;
  initialValue: string;
  getDisplayValue: () => string;
  onCommit: (nextVal: string) => void;
  commitOnInput: boolean;
}

function createFakeSlot(
  extraClass: string,
  dataField: string,
  roleKind: "input" | "select",
): FastFieldSlot {
  const host = createTextDiv(`ut-biz-fast-host ${extraClass}`);
  host.dataset.gridInteractive = "1";
  const fakeEl = createTextDiv(
    roleKind === "select" ? "ut-biz-fake-select" : "ut-biz-fake-input",
  );
  fakeEl.tabIndex = 0;
  fakeEl.dataset.gridInteractive = "1";
  fakeEl.setAttribute("data-field", dataField);
  fakeEl.addEventListener("click", (e) => e.stopPropagation());
  host.appendChild(fakeEl);
  return {
    host,
    fakeEl,
    editorEl: null,
    lastText: "",
    initialValue: "",
    getDisplayValue: () => "",
    onCommit: () => {},
    commitOnInput: false,
  };
}

function syncFakeSlotText(slot: FastFieldSlot, text: string): void {
  if (slot.lastText === text) return;
  slot.lastText = text;
  setText(slot.fakeEl, text);
}

function activateTextEditor(
  slot: FastFieldSlot,
  inputType: "text" | "number",
  inputClass: string,
  placeholder: string,
  dataField: string,
  currentValue: string,
  getDisplayValue: () => string,
  onCommit: (nextVal: string) => void,
  commitOnInput: boolean,
): void {
  if (slot.fakeEl.style.display === "none") return;
  slot.initialValue = currentValue;
  slot.getDisplayValue = getDisplayValue;
  slot.onCommit = onCommit;
  slot.commitOnInput = commitOnInput;

  if (!slot.editorEl) {
    const input = document.createElement("input");
    input.type = inputType;
    input.className = inputClass;
    input.placeholder = placeholder;
    input.setAttribute("data-field", dataField);
    input.addEventListener("input", () => {
      if (slot.commitOnInput) slot.onCommit(input.value);
    });
    input.addEventListener("change", () => {
      if (!slot.commitOnInput) slot.onCommit(input.value);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (!slot.commitOnInput) slot.onCommit(input.value);
        input.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        input.value = slot.initialValue;
        slot.onCommit(slot.initialValue);
        input.blur();
      }
    });
    input.addEventListener("blur", () => {
      input.style.display = "none";
      slot.fakeEl.style.display = "";
      syncFakeSlotText(slot, slot.getDisplayValue());
    });
    slot.editorEl = input;
    slot.host.appendChild(input);
  }
  const input = slot.editorEl as HTMLInputElement;
  slot.fakeEl.style.display = "none";
  input.style.display = "";
  input.value = currentValue;
  input.focus();
  if (inputType === "text") input.select();
}

function activateSelectEditor(
  slot: FastFieldSlot,
  selectClass: string,
  dataField: string,
  options: readonly { value: string; label: string }[],
  currentValue: string,
  getLabel: (val: string) => string,
  onCommit: (nextVal: string) => void,
  openPicker: boolean,
): void {
  if (slot.fakeEl.style.display === "none") return;
  slot.getDisplayValue = () => getLabel(currentValue);
  slot.onCommit = onCommit;

  if (!slot.editorEl) {
    const select = document.createElement("select");
    select.className = selectClass;
    select.setAttribute("data-field", dataField);
    for (let i = 0; i < options.length; i++) {
      const o = options[i]!;
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      select.appendChild(opt);
    }
    select.addEventListener("change", () => {
      slot.onCommit(select.value);
      syncFakeSlotText(slot, getLabel(select.value));
    });
    select.addEventListener("keydown", (e) => {
      if (e.key === "Escape" || e.key === "Enter") {
        select.blur();
      }
    });
    select.addEventListener("blur", () => {
      select.style.display = "none";
      slot.fakeEl.style.display = "";
    });
    slot.editorEl = select;
    slot.host.appendChild(select);
  }
  const select = slot.editorEl as HTMLSelectElement;
  slot.fakeEl.style.display = "none";
  select.style.display = "";
  select.value = currentValue;
  select.focus();
  if (openPicker) {
    try {
      (select as HTMLSelectElement & { showPicker?: () => void }).showPicker?.();
    } catch {
      // 忽略浏览器不支持或非用户手势场景下的 showPicker 限制
    }
  }
}

function resetFastSlotEditor(slot: FastFieldSlot): void {
  if (slot.editorEl && slot.editorEl.style.display !== "none") {
    slot.editorEl.style.display = "none";
    slot.fakeEl.style.display = "";
  }
}

interface IdentityFormRefs {
  mode: FormRenderMode;
  nameInput?: HTMLInputElement;
  bandSelect?: HTMLSelectElement;
  cityInput?: HTMLInputElement;
  nameSlot?: FastFieldSlot;
  bandSlot?: FastFieldSlot;
  citySlot?: FastFieldSlot;
  params: CellRenderParams<PersonProfileRow>;
  lastRowKey: RowKey | null;
}

const identityFormMap = new WeakMap<HTMLElement, IdentityFormRefs>();
const SENIORITY_OPTIONS = [
  { value: "JUNIOR", label: "初级 IC" },
  { value: "SENIOR", label: "资深 IC" },
  { value: "LEAD", label: "团队负责人" },
] as const;

export const inlineIdentityRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-form-cell");

    if (currentFormRenderMode === "fast") {
      const nameSlot = createFakeSlot("", "fullName", "input");
      const bottomRow = createTextDiv("ut-biz-form-row");
      const bandSlot = createFakeSlot("ut-biz-fast-flex", "seniorityBand", "select");
      const citySlot = createFakeSlot("ut-biz-input--short", "city", "input");

      bottomRow.append(bandSlot.host, citySlot.host);
      wrap.append(nameSlot.host, bottomRow);
      container.appendChild(wrap);

      const refs: IdentityFormRefs = {
        mode: "fast",
        nameSlot,
        bandSlot,
        citySlot,
        params,
        lastRowKey: null,
      };
      identityFormMap.set(container, refs);

      const commitIdentity = (field: "fullName" | "seniorityBand" | "city", val: string) => {
        refs.params.setValue(field, val);
        void refs.params.grid.validate([refs.params.rowKey]);
      };

      const openName = () => {
        activateTextEditor(
          nameSlot,
          "text",
          "ut-biz-input",
          "人员姓名",
          "fullName",
          refs.params.row.fullName,
          () => refs.params.row.fullName,
          (v) => commitIdentity("fullName", v),
          true,
        );
      };
      const openBand = (fromClick: boolean) => {
        activateSelectEditor(
          bandSlot,
          "ut-biz-select",
          "seniorityBand",
          SENIORITY_OPTIONS,
          refs.params.row.seniorityBand,
          (v) => SENIORITY_LABEL[v as SeniorityBand] ?? v,
          (v) => commitIdentity("seniorityBand", v),
          fromClick,
        );
      };
      const openCity = () => {
        activateTextEditor(
          citySlot,
          "text",
          "ut-biz-input",
          "常驻城市",
          "city",
          refs.params.row.city,
          () => refs.params.row.city,
          (v) => commitIdentity("city", v),
          true,
        );
      };

      nameSlot.fakeEl.addEventListener("click", openName);
      nameSlot.fakeEl.addEventListener("focus", openName);
      bandSlot.fakeEl.addEventListener("click", () => openBand(true));
      bandSlot.fakeEl.addEventListener("focus", () => openBand(false));
      citySlot.fakeEl.addEventListener("click", openCity);
      citySlot.fakeEl.addEventListener("focus", openCity);

      syncIdentityRefs(refs, params);
      return;
    }

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "ut-biz-input";
    nameInput.placeholder = "人员姓名";
    nameInput.setAttribute("data-field", "fullName");

    const bottomRow = createTextDiv("ut-biz-form-row");

    const bandSelect = document.createElement("select");
    bandSelect.className = "ut-biz-select";
    bandSelect.setAttribute("data-field", "seniorityBand");
    for (const optDef of SENIORITY_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = optDef.value;
      opt.textContent = optDef.label;
      bandSelect.appendChild(opt);
    }

    const cityInput = document.createElement("input");
    cityInput.type = "text";
    cityInput.className = "ut-biz-input ut-biz-input--short";
    cityInput.placeholder = "常驻城市";
    cityInput.setAttribute("data-field", "city");

    bottomRow.append(bandSelect, cityInput);
    wrap.append(nameInput, bottomRow);
    container.appendChild(wrap);

    const refs: IdentityFormRefs = {
      mode: "native",
      nameInput,
      bandSelect,
      cityInput,
      params,
      lastRowKey: null,
    };
    identityFormMap.set(container, refs);

    nameInput.addEventListener("input", () => {
      refs.params.setValue("fullName", nameInput.value);
      void refs.params.grid.validate([refs.params.rowKey]);
    });
    bandSelect.addEventListener("change", () => {
      refs.params.setValue("seniorityBand", bandSelect.value as SeniorityBand);
      void refs.params.grid.validate([refs.params.rowKey]);
    });
    cityInput.addEventListener("input", () => {
      refs.params.setValue("city", cityInput.value);
      void refs.params.grid.validate([refs.params.rowKey]);
    });

    syncIdentityRefs(refs, params);
  },
  update(container, params) {
    const refs = identityFormMap.get(container);
    if (refs) syncIdentityRefs(refs, params);
  },
  unmount(container) {
    identityFormMap.delete(container);
  },
};

function syncIdentityRefs(refs: IdentityFormRefs, params: CellRenderParams<PersonProfileRow>): void {
  const isSameRow = refs.lastRowKey === params.rowKey;
  refs.lastRowKey = params.rowKey;
  refs.params = params;
  const row = params.row;

  if (refs.mode === "fast" && refs.nameSlot && refs.bandSlot && refs.citySlot) {
    if (!isSameRow) {
      resetFastSlotEditor(refs.nameSlot);
      resetFastSlotEditor(refs.bandSlot);
      resetFastSlotEditor(refs.citySlot);
    }
    syncFakeSlotText(refs.nameSlot, row.fullName);
    syncFakeSlotText(refs.bandSlot, SENIORITY_LABEL[row.seniorityBand]);
    syncFakeSlotText(refs.citySlot, row.city);
    return;
  }

  if (
    refs.nameInput &&
    (!isSameRow || document.activeElement !== refs.nameInput) &&
    refs.nameInput.value !== row.fullName
  ) {
    refs.nameInput.value = row.fullName;
  }
  if (
    refs.bandSelect &&
    (!isSameRow || document.activeElement !== refs.bandSelect) &&
    refs.bandSelect.value !== row.seniorityBand
  ) {
    refs.bandSelect.value = row.seniorityBand;
  }
  if (
    refs.cityInput &&
    (!isSameRow || document.activeElement !== refs.cityInput) &&
    refs.cityInput.value !== row.city
  ) {
    refs.cityInput.value = row.city;
  }
}

/* ==================== 7. 内联多表单：月薪预算 / 币种 / 基础薪资 ==================== */

interface CompFormRefs {
  mode: FormRenderMode;
  salaryInput?: HTMLInputElement;
  currencySelect?: HTMLSelectElement;
  baseInput?: HTMLInputElement;
  salarySlot?: FastFieldSlot;
  currencySlot?: FastFieldSlot;
  baseSlot?: FastFieldSlot;
  params: CellRenderParams<PersonProfileRow>;
  lastRowKey: RowKey | null;
}

const compFormMap = new WeakMap<HTMLElement, CompFormRefs>();
const CURRENCY_OPTIONS = [
  { value: "CNY", label: "CNY" },
  { value: "USD", label: "USD" },
  { value: "JPY", label: "JPY" },
  { value: "HKD", label: "HKD" },
] as const;

export const inlineCompensationRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-form-cell");

    if (currentFormRenderMode === "fast") {
      const topRow = createTextDiv("ut-biz-form-row");
      const salarySlot = createFakeSlot("ut-biz-fast-flex ut-biz-mono", "monthlySalary", "input");
      const currencySlot = createFakeSlot("ut-biz-select--narrow", "currency", "select");
      topRow.append(salarySlot.host, currencySlot.host);

      const baseRow = createTextDiv("ut-biz-form-row");
      const baseLabel = createTextDiv("ut-biz-cost-label", "基本");
      const baseSlot = createFakeSlot("ut-biz-fast-flex ut-biz-mono", "baseSalary", "input");
      baseRow.append(baseLabel, baseSlot.host);

      wrap.append(topRow, baseRow);
      container.appendChild(wrap);

      const refs: CompFormRefs = {
        mode: "fast",
        salarySlot,
        currencySlot,
        baseSlot,
        params,
        lastRowKey: null,
      };
      compFormMap.set(container, refs);

      const commitComp = (
        field: "monthlySalary" | "currency" | "baseSalary",
        val: number | CurrencyCode,
      ) => {
        refs.params.setValue(field, val);
        void refs.params.grid.validate([refs.params.rowKey]);
      };

      const openSalary = () => {
        activateTextEditor(
          salarySlot,
          "number",
          "ut-biz-input ut-biz-mono",
          "月薪",
          "monthlySalary",
          String(refs.params.row.monthlySalary),
          () => String(refs.params.row.monthlySalary),
          (v) => {
            if (v.trim() === "") return;
            const parsed = Number(v);
            if (Number.isFinite(parsed)) commitComp("monthlySalary", parsed);
          },
          true,
        );
      };
      const openCurrency = (fromClick: boolean) => {
        activateSelectEditor(
          currencySlot,
          "ut-biz-select",
          "currency",
          CURRENCY_OPTIONS,
          refs.params.row.currency,
          (v) => v,
          (v) => commitComp("currency", v as CurrencyCode),
          fromClick,
        );
      };
      const openBase = () => {
        activateTextEditor(
          baseSlot,
          "number",
          "ut-biz-input ut-biz-mono",
          "基本薪资",
          "baseSalary",
          String(refs.params.row.baseSalary),
          () => String(refs.params.row.baseSalary),
          (v) => {
            if (v.trim() === "") return;
            const parsed = Number(v);
            if (Number.isFinite(parsed)) commitComp("baseSalary", parsed);
          },
          true,
        );
      };

      salarySlot.fakeEl.addEventListener("click", openSalary);
      salarySlot.fakeEl.addEventListener("focus", openSalary);
      currencySlot.fakeEl.addEventListener("click", () => openCurrency(true));
      currencySlot.fakeEl.addEventListener("focus", () => openCurrency(false));
      baseSlot.fakeEl.addEventListener("click", openBase);
      baseSlot.fakeEl.addEventListener("focus", openBase);

      syncCompRefs(refs, params);
      return;
    }

    const topRow = createTextDiv("ut-biz-form-row");
    const salaryInput = document.createElement("input");
    salaryInput.type = "number";
    salaryInput.className = "ut-biz-input ut-biz-mono";
    salaryInput.placeholder = "月薪";
    salaryInput.setAttribute("data-field", "monthlySalary");

    const currencySelect = document.createElement("select");
    currencySelect.className = "ut-biz-select ut-biz-select--narrow";
    currencySelect.setAttribute("data-field", "currency");
    for (const optDef of CURRENCY_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = optDef.value;
      opt.textContent = optDef.label;
      currencySelect.appendChild(opt);
    }
    topRow.append(salaryInput, currencySelect);

    const baseRow = createTextDiv("ut-biz-form-row");
    const baseLabel = createTextDiv("ut-biz-cost-label", "基本");
    const baseInput = document.createElement("input");
    baseInput.type = "number";
    baseInput.className = "ut-biz-input ut-biz-mono";
    baseInput.placeholder = "基本薪资";
    baseInput.setAttribute("data-field", "baseSalary");
    baseRow.append(baseLabel, baseInput);

    wrap.append(topRow, baseRow);
    container.appendChild(wrap);

    const refs: CompFormRefs = {
      mode: "native",
      salaryInput,
      currencySelect,
      baseInput,
      params,
      lastRowKey: null,
    };
    compFormMap.set(container, refs);

    const syncNumericField = (field: "monthlySalary" | "baseSalary", el: HTMLInputElement) => {
      const raw = el.value.trim();
      const parsed = raw === "" ? 0 : Number(raw);
      if (Number.isFinite(parsed)) {
        refs.params.setValue(field, parsed);
        void refs.params.grid.validate([refs.params.rowKey]);
      }
    };
    salaryInput.addEventListener("input", () => syncNumericField("monthlySalary", salaryInput));
    currencySelect.addEventListener("change", () => {
      refs.params.setValue("currency", currencySelect.value as CurrencyCode);
      void refs.params.grid.validate([refs.params.rowKey]);
    });
    baseInput.addEventListener("input", () => syncNumericField("baseSalary", baseInput));

    syncCompRefs(refs, params);
  },
  update(container, params) {
    const refs = compFormMap.get(container);
    if (refs) syncCompRefs(refs, params);
  },
  unmount(container) {
    compFormMap.delete(container);
  },
};

function syncCompRefs(refs: CompFormRefs, params: CellRenderParams<PersonProfileRow>): void {
  const isSameRow = refs.lastRowKey === params.rowKey;
  refs.lastRowKey = params.rowKey;
  refs.params = params;
  const row = params.row;

  if (refs.mode === "fast" && refs.salarySlot && refs.currencySlot && refs.baseSlot) {
    if (!isSameRow) {
      resetFastSlotEditor(refs.salarySlot);
      resetFastSlotEditor(refs.currencySlot);
      resetFastSlotEditor(refs.baseSlot);
    }
    syncFakeSlotText(refs.salarySlot, String(row.monthlySalary));
    syncFakeSlotText(refs.currencySlot, row.currency);
    syncFakeSlotText(refs.baseSlot, String(row.baseSalary));
    return;
  }

  const salStr = String(row.monthlySalary);
  if (
    refs.salaryInput &&
    (!isSameRow || document.activeElement !== refs.salaryInput) &&
    refs.salaryInput.value !== salStr
  ) {
    refs.salaryInput.value = salStr;
  }
  if (
    refs.currencySelect &&
    (!isSameRow || document.activeElement !== refs.currencySelect) &&
    refs.currencySelect.value !== row.currency
  ) {
    refs.currencySelect.value = row.currency;
  }
  const baseStr = String(row.baseSalary);
  if (
    refs.baseInput &&
    (!isSameRow || document.activeElement !== refs.baseInput) &&
    refs.baseInput.value !== baseStr
  ) {
    refs.baseInput.value = baseStr;
  }
}

/* ==================== 8. 绩效浮动 / 带队人数（跨列实时联动） ==================== */

interface BonusRefs {
  bonusDiv: HTMLDivElement;
  rateDiv: HTMLDivElement;
  teamDiv: HTMLDivElement;
  lastKey: string;
}

const bonusRefsMap = new WeakMap<HTMLElement, BonusRefs>();

export const bonusSummaryRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-stack");
    const bonusDiv = createTextDiv("ut-biz-mono ut-biz-strong ut-biz-profit");
    const rateDiv = createTextDiv("ut-biz-sub ut-biz-mono");
    const teamDiv = createTextDiv("ut-biz-sub");
    wrap.append(bonusDiv, rateDiv, teamDiv);
    container.appendChild(wrap);
    const refs: BonusRefs = { bonusDiv, rateDiv, teamDiv, lastKey: "" };
    bonusRefsMap.set(container, refs);
    syncBonusRefs(refs, params.row);
  },
  update(container, params) {
    const refs = bonusRefsMap.get(container);
    if (refs) syncBonusRefs(refs, params.row);
  },
  unmount(container) {
    bonusRefsMap.delete(container);
  },
};

function syncBonusRefs(refs: BonusRefs, row: PersonProfileRow): void {
  const sig = `${row.monthlySalary}|${row.baseSalary}|${row.currency}|${row.directReports}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;

  const bonus = row.monthlySalary - row.baseSalary;
  const symbol = CURRENCY_SYMBOL_MAP[row.currency];
  const sign = bonus > 0 ? "+" : bonus < 0 ? "-" : "";
  setText(refs.bonusDiv, `${sign}${symbol}${salaryFormatter.format(Math.abs(bonus))}`);
  refs.bonusDiv.dataset.profitTone = bonus >= 0 ? "positive" : "negative";

  const ratioPct = row.monthlySalary > 0 ? ((bonus / row.monthlySalary) * 100).toFixed(1) : "0.0";
  setText(refs.rateDiv, `浮动占比 ${ratioPct}%`);
  setText(refs.teamDiv, row.directReports > 0 ? `带队 ${row.directReports} 人` : "独立贡献者");
}

/* ==================== 9. 评审委员会 / 职级序列 / 招聘来源 ==================== */

interface ThreeLineRefs {
  line1: HTMLDivElement;
  line2: HTMLDivElement;
  line3: HTMLDivElement;
  lastKey: string;
}

const mentorLevelRefsMap = new WeakMap<HTMLElement, ThreeLineRefs>();

export const mentorLevelRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-stack");
    const line1 = createTextDiv("ut-biz-strong");
    const line2 = createTextDiv("ut-biz-mono ut-biz-sub");
    const line3 = createTextDiv("ut-biz-sub");
    wrap.append(line1, line2, line3);
    container.appendChild(wrap);
    const refs: ThreeLineRefs = { line1, line2, line3, lastKey: "" };
    mentorLevelRefsMap.set(container, refs);
    syncMentorLevelRefs(refs, params.row);
  },
  update(container, params) {
    const refs = mentorLevelRefsMap.get(container);
    if (refs) syncMentorLevelRefs(refs, params.row);
  },
  unmount(container) {
    mentorLevelRefsMap.delete(container);
  },
};

function syncMentorLevelRefs(refs: ThreeLineRefs, row: PersonProfileRow): void {
  const sig = `${row.mentorGroup}|${row.levelCode}|${row.recruitChannel}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;
  setText(refs.line1, row.mentorGroup);
  setText(refs.line2, row.levelCode);
  setText(refs.line3, row.recruitChannel);
}

/* ==================== 10. 入职 / 转正 / 续签里程碑 ==================== */

const milestoneRefsMap = new WeakMap<HTMLElement, ThreeLineRefs>();

export const milestonesRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-stack ut-biz-mono");
    const line1 = createTextDiv("ut-biz-sub");
    const line2 = createTextDiv("ut-biz-deadline-warn");
    const line3 = createTextDiv("ut-biz-deadline-warn");
    wrap.append(line1, line2, line3);
    container.appendChild(wrap);
    const refs: ThreeLineRefs = { line1, line2, line3, lastKey: "" };
    milestoneRefsMap.set(container, refs);
    syncMilestoneRefs(refs, params.row);
  },
  update(container, params) {
    const refs = milestoneRefsMap.get(container);
    if (refs) syncMilestoneRefs(refs, params.row);
  },
  unmount(container) {
    milestoneRefsMap.delete(container);
  },
};

function syncMilestoneRefs(refs: ThreeLineRefs, row: PersonProfileRow): void {
  const sig = `${row.joinDate}|${row.probationEndDate}|${row.contractRenewalDate}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;
  setText(refs.line1, row.joinDate);
  setText(refs.line2, row.probationEndDate);
  setText(refs.line3, row.contractRenewalDate);
}

/* ==================== 11. 能力认证评定（预创建槽位零重建） ==================== */

interface SkillRefs {
  wrap: HTMLDivElement;
  emptyEl: HTMLDivElement;
  items: HTMLDivElement[];
  lastRef: readonly SkillAssessment[] | null;
  lastState: string;
}

const skillRefsMap = new WeakMap<HTMLElement, SkillRefs>();

function createSkillItemDiv(): HTMLDivElement {
  const el = createTextDiv("ut-biz-cabin-item");
  el.style.display = "none";
  return el;
}

export const skillsRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-stack");
    const emptyEl = createTextDiv("ut-biz-muted", "-");
    emptyEl.style.display = "none";
    wrap.appendChild(emptyEl);
    container.appendChild(wrap);
    const refs: SkillRefs = { wrap, emptyEl, items: [], lastRef: null, lastState: "" };
    skillRefsMap.set(container, refs);
    syncSkillRefs(refs, params.row);
  },
  update(container, params) {
    const refs = skillRefsMap.get(container);
    if (refs) syncSkillRefs(refs, params.row);
  },
  unmount(container) {
    skillRefsMap.delete(container);
  },
};

function syncSkillRefs(refs: SkillRefs, row: PersonProfileRow): void {
  if (refs.lastRef === row.skills && refs.lastState === row.memberStatus) return;
  refs.lastRef = row.skills;
  refs.lastState = row.memberStatus;

  if (row.skills.length === 0) {
    refs.emptyEl.style.display = "block";
    for (let i = 0; i < refs.items.length; i++) {
      refs.items[i]!.style.display = "none";
    }
    return;
  }

  refs.emptyEl.style.display = "none";
  while (refs.items.length < row.skills.length) {
    const el = createSkillItemDiv();
    refs.items.push(el);
    refs.wrap.appendChild(el);
  }

  for (let i = 0; i < refs.items.length; i++) {
    const item = refs.items[i]!;
    if (i < row.skills.length) {
      const s = row.skills[i]!;
      item.style.display = "block";
      setText(item, `${s.category}-${s.score}分 【${s.grade},${s.endorsements}赞】 ${s.daysAgo}d`);
    } else {
      item.style.display = "none";
    }
  }
}

/* ==================== 12. 直属导师 / HRBP 与司龄 ==================== */

const mentorTenureRefsMap = new WeakMap<HTMLElement, TwoLineRefs>();

export const mentorTenureRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = createTextDiv("ut-biz-stack");
    const topDiv = createTextDiv("ut-biz-strong");
    const bottomDiv = createTextDiv("ut-biz-sub ut-biz-mono");
    wrap.append(topDiv, bottomDiv);
    container.appendChild(wrap);
    const refs: TwoLineRefs = { topDiv, bottomDiv, lastKey: "" };
    mentorTenureRefsMap.set(container, refs);
    syncMentorTenureRefs(refs, params.row);
  },
  update(container, params) {
    const refs = mentorTenureRefsMap.get(container);
    if (refs) syncMentorTenureRefs(refs, params.row);
  },
  unmount(container) {
    mentorTenureRefsMap.delete(container);
  },
};

function syncMentorTenureRefs(refs: TwoLineRefs, row: PersonProfileRow): void {
  const sig = `${row.mentorName}|${row.lastReviewDate}|${row.hrbpName}|${row.tenureText}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;
  setText(refs.topDiv, row.mentorName ? `导师: ${row.mentorName}` : "待指派导师");
  refs.topDiv.classList.toggle("ut-biz-locked", Boolean(row.mentorName));
  setText(refs.bottomDiv, `${row.hrbpName} · 司龄 ${row.tenureText}`);
}

/* ==================== 13. 右固定：在职状态徽章 + 月薪 ==================== */

interface StatusCellRefs {
  badge: HTMLSpanElement;
  amount: HTMLSpanElement;
  lastKey: string;
}

const statusCellRefs = new WeakMap<HTMLElement, StatusCellRefs>();

export const statusSalaryRenderer: CustomMountAdapter<CellRenderParams<PersonProfileRow>> = {
  reuseOnRecycle: true,
  mount(container, params) {
    const wrap = document.createElement("div");
    wrap.className = "ut-demo-status-cell";

    const badge = document.createElement("span");
    badge.className = "ut-demo-badge";

    const amount = document.createElement("span");
    amount.className = "ut-demo-amount";

    wrap.append(badge, amount);
    container.appendChild(wrap);

    const refs: StatusCellRefs = { badge, amount, lastKey: "" };
    statusCellRefs.set(container, refs);
    syncStatusRefs(refs, params.row);
  },
  update(container, params) {
    const refs = statusCellRefs.get(container);
    if (refs) syncStatusRefs(refs, params.row);
  },
  unmount(container) {
    statusCellRefs.delete(container);
  },
};

function syncStatusRefs(refs: StatusCellRefs, row: PersonProfileRow): void {
  const sig = `${row.memberStatus}|${row.monthlySalary}|${row.currency}`;
  if (refs.lastKey === sig) return;
  refs.lastKey = sig;

  const meta = MEMBER_STATUS_META[row.memberStatus];
  refs.badge.dataset.tone = meta.tone;
  setText(refs.badge, meta.label);
  setText(
    refs.amount,
    `${CURRENCY_SYMBOL_MAP[row.currency]}${salaryFormatter.format(row.monthlySalary)}`,
  );
}

/* ==================== 14. 右固定：多按钮操作列 ==================== */

interface ActionCellRefs {
  focusBtn: HTMLButtonElement;
  mentorBtn: HTMLButtonElement;
  deleteBtn: HTMLButtonElement;
  params: CellRenderParams<PersonProfileRow>;
}

const actionRefsMap = new WeakMap<HTMLElement, ActionCellRefs>();

export function createActionRenderer(
  onAfterMutate: (actionName: string, row: PersonProfileRow) => void,
): CustomMountAdapter<CellRenderParams<PersonProfileRow>> {
  return {
    reuseOnRecycle: true,
    mount(container, params) {
      const wrap = createTextDiv("ut-biz-actions");

      const focusBtn = document.createElement("button");
      focusBtn.type = "button";
      focusBtn.className = "ut-biz-op-btn ut-biz-op-btn--primary";

      const mentorBtn = document.createElement("button");
      mentorBtn.type = "button";
      mentorBtn.className = "ut-biz-op-btn";

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "ut-biz-op-btn ut-biz-op-btn--danger";
      deleteBtn.textContent = "移除";

      wrap.append(focusBtn, mentorBtn, deleteBtn);
      container.appendChild(wrap);

      const refs: ActionCellRefs = { focusBtn, mentorBtn, deleteBtn, params };
      actionRefsMap.set(container, refs);

      focusBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = refs.params.row;
        const nextCare = cur.memberStatus !== "URGENT_CARE";
        refs.params.grid.updateRow(cur.id, {
          memberStatus: nextCare ? "URGENT_CARE" : "ACTIVE",
          employmentType: nextCare ? "特聘专家" : "全职正式",
          bio: nextCare
            ? `【已标记重点关注】成员 ${cur.fullName} (${cur.employeeNo}) 已纳入骨干发展一对一沟通计划，近期将协同部门负责人跟进目标对齐与成长辅导。`
            : "性格沉稳细心，日常负责核心模块迭代与代码评审，团队协作顺畅可靠。",
        });
        onAfterMutate(nextCare ? "设为重点" : "取消重点", cur);
      });

      mentorBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = refs.params.row;
        const willAssign = !cur.mentorName;
        refs.params.grid.updateRow(cur.id, {
          mentorName: willAssign ? "当前负责人" : "",
          lastReviewDate: willAssign ? "2026-12-11 17:55" : "-",
        });
        onAfterMutate(willAssign ? "指派导师" : "取消导师", cur);
      });

      deleteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = refs.params.row;
        refs.params.grid.applyTransaction({ remove: [cur.id] });
        onAfterMutate("移除成员", cur);
      });

      syncActionRefs(refs, params);
    },
    update(container, params) {
      const refs = actionRefsMap.get(container);
      if (refs) syncActionRefs(refs, params);
    },
    unmount(container) {
      actionRefsMap.delete(container);
    },
  };
}

function syncActionRefs(refs: ActionCellRefs, params: CellRenderParams<PersonProfileRow>): void {
  refs.params = params;
  const row = params.row;
  const isCare = row.memberStatus === "URGENT_CARE";
  setText(refs.focusBtn, isCare ? "取消重" : "重点");
  refs.focusBtn.classList.toggle("is-active", isCare);
  setText(refs.mentorBtn, row.mentorName ? "解绑" : "指派");
}

interface TreeSlotRefs {
  wrap: HTMLSpanElement;
  badge: HTMLSpanElement;
  lock: HTMLSpanElement;
}

const treeSlotRefsMap = new WeakMap<HTMLElement, TreeSlotRefs>();

const NODE_TYPE_LABEL_MAP: Record<OrgTreeRow["nodeType"], string> = {
  group: "中心",
  dept: "小组",
  member: "成员",
};

/**
 * 树形多选列自定义插槽渲染器（演示复选框旁挂载组织层级徽章与冻结锁定态）
 */
export function createTreeSelectorSlotRenderer(): CustomMountAdapter<
  CellRenderParams<OrgTreeRow>
> {
  return {
    reuseOnRecycle: true,
    mount(container, params) {
      const wrap = document.createElement("span");
      wrap.className = "ut-slot-wrap";

      const badge = document.createElement("span");
      badge.className = "ut-slot-badge";

      const lock = document.createElement("span");
      lock.className = "ut-slot-lock";
      lock.textContent = "已归档";

      wrap.append(badge, lock);
      container.replaceChildren(wrap);

      const refs: TreeSlotRefs = { wrap, badge, lock };
      treeSlotRefsMap.set(container, refs);
      syncTreeSlotRefs(refs, params);
    },
    update(container, params) {
      const refs = treeSlotRefsMap.get(container);
      if (!refs) return;
      syncTreeSlotRefs(refs, params);
    },
    unmount(container) {
      treeSlotRefsMap.delete(container);
    },
  };
}

function syncTreeSlotRefs(refs: TreeSlotRefs, params: CellRenderParams<OrgTreeRow>): void {
  const { row, checked, disabled } = params;
  refs.wrap.classList.toggle("is-checked", Boolean(checked));
  refs.wrap.classList.toggle("is-disabled", Boolean(disabled));
  setText(refs.badge, NODE_TYPE_LABEL_MAP[row.nodeType]);
  refs.badge.className = `ut-slot-badge is-${row.nodeType}`;
  refs.lock.style.display = row.locked ? "inline-flex" : "none";
}

/**
 * 人员行展开详情通栏卡片渲染器（演示横滚 500 列始终锚定视口左边界的 FullWidth 展开行）
 */
export function createPersonExpandRenderer(): CustomMountAdapter<
  FullWidthRenderParams<PersonProfileRow>
> {
  return {
    reuseOnRecycle: true,
    mount(container, params) {
      const card = document.createElement("div");
      card.className = "ut-expand-card";
      container.replaceChildren(card);
      renderPersonExpandCard(card, params.row);
    },
    update(container, params) {
      const card = container.firstElementChild as HTMLElement | null;
      if (!card) return;
      renderPersonExpandCard(card, params.row);
    },
  };
}

function renderPersonExpandCard(card: HTMLElement, row: PersonProfileRow): void {
  const expText = row.experiences
    .map((e) => `${e.period} · ${e.org} (${e.role} / ${e.project} · ${e.level})`)
    .join("  |  ");
  const bonus = row.monthlySalary - row.baseSalary;

  card.innerHTML = "";

  const header = document.createElement("div");
  header.className = "ut-expand-head";
  const title = document.createElement("strong");
  title.textContent = `人员档案 · ${row.fullName || "-"} (${row.employeeNo} · ${row.department})`;
  const chip = document.createElement("span");
  chip.className = "ut-expand-chip";
  chip.textContent = `${MEMBER_STATUS_META[row.memberStatus].label} · 浮动薪资 ${CURRENCY_SYMBOL_MAP[row.currency]}${salaryFormatter.format(bonus)}`;
  header.append(title, chip);

  const grid = document.createElement("div");
  grid.className = "ut-expand-grid";
  const cells = [
    `档案编号：${row.archiveCode} (${row.workMode})`,
    `姓名与职级：${row.fullName || "-"} (${SENIORITY_LABEL[row.seniorityBand]} · ${row.city})`,
    `邮箱 / 职级线：${row.email} / ${row.levelCode} (${row.mentorGroup})`,
    `转正日期：${row.probationEndDate} | 直属导师：${row.mentorName || "待指派"}`,
    `成长履历：${expText}`,
    `个人简介：${row.bio}`,
  ];
  for (let i = 0; i < cells.length; i++) {
    const item = document.createElement("div");
    item.className = i >= 4 ? "ut-expand-item is-wide" : "ut-expand-item";
    item.textContent = cells[i]!;
    grid.appendChild(item);
  }

  card.append(header, grid);
}

/**
 * 每行下方常驻通栏附属条渲染器（演示 `getRowAfter` 附属人员信息摘要条）
 */
export function createRowAfterRenderer(): CustomMountAdapter<
  FullWidthRenderParams<PersonProfileRow>
> {
  return {
    reuseOnRecycle: true,
    mount(container, params) {
      const strip = document.createElement("div");
      strip.className = "ut-row-after-strip";
      container.replaceChildren(strip);
      syncRowAfterStrip(strip, params.row);
    },
    update(container, params) {
      const strip = container.firstElementChild as HTMLElement | null;
      if (!strip) return;
      syncRowAfterStrip(strip, params.row);
    },
  };
}

function syncRowAfterStrip(strip: HTMLElement, row: PersonProfileRow): void {
  setText(
    strip,
    `附属履历摘要：${row.recruitChannel} | 入职 ${row.joinDate} | 合同续签 ${row.contractRenewalDate} | 职级编码 ${row.levelCode}`,
  );
}
