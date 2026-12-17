import type { GridInstance, GridTheme } from "../src";
import type { OrgTreeRow, PersonProfileRow } from "./mockData";

export type DemoCategory = "core" | "structure" | "interaction" | "ecosystem";

export interface DemoCategoryMeta {
  id: DemoCategory;
  label: string;
}

export interface DemoMountContext {
  stageEl: HTMLElement;
  toolbarEl: HTMLElement;
  theme: GridTheme;
  log: (msg: string) => void;
  updateMetrics: (metrics: { rows?: number; cols?: number; initMs?: number }) => void;
}

export interface DemoHandle {
  setTheme: (theme: GridTheme) => void;
  getGrid: () => GridInstance<PersonProfileRow> | GridInstance<OrgTreeRow> | null;
  destroy: () => void;
}

export interface ShowcaseDemo {
  id: string;
  category: DemoCategory;
  title: string;
  badge: string;
  summary: string;
  tips: readonly string[];
  code: string;
  mount: (ctx: DemoMountContext) => DemoHandle;
}

export function addButton(
  parent: HTMLElement,
  text: string,
  onClick: () => void,
  opts?: { id?: string; primary?: boolean; active?: boolean },
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "gal-btn";
  if (opts?.id) btn.id = opts.id;
  if (opts?.primary) btn.classList.add("is-primary");
  if (opts?.active) btn.classList.add("is-active");
  btn.textContent = text;
  btn.addEventListener("click", onClick);
  parent.appendChild(btn);
  return btn;
}

export function addSelect(
  parent: HTMLElement,
  label: string,
  options: readonly { label: string; value: string }[],
  initialValue: string,
  onChange: (value: string) => void,
  id?: string,
): HTMLSelectElement {
  const wrap = document.createElement("label");
  wrap.className = "gal-ctrl-pair";
  const span = document.createElement("span");
  span.textContent = label;
  const sel = document.createElement("select");
  sel.className = "gal-select";
  if (id) sel.id = id;
  for (const item of options) {
    const opt = document.createElement("option");
    opt.value = item.value;
    opt.textContent = item.label;
    if (item.value === initialValue) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener("change", () => onChange(sel.value));
  wrap.append(span, sel);
  parent.appendChild(wrap);
  return sel;
}

export function addCheckbox(
  parent: HTMLElement,
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
  id?: string,
): HTMLInputElement {
  const wrap = document.createElement("label");
  wrap.className = "gal-check";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  if (id) input.id = id;
  input.addEventListener("change", () => onChange(input.checked));
  const text = document.createElement("span");
  text.textContent = label;
  wrap.append(input, text);
  parent.appendChild(wrap);
  return input;
}
