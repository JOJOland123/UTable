import apiReferenceMd from "../../docs/api-reference.md?raw";
import { isTableSeparator, splitTableRow } from "./markdownRenderer";

export type ApiKind = "props" | "column" | "vue" | "events" | "methods" | "types";
export type ApiFramework = "both" | "vue" | "native";

export interface ApiEntry {
  id: string;
  name: string;
  aliases: readonly string[];
  kind: ApiKind;
  categoryLabel: string;
  framework: ApiFramework;
  type: string;
  required: string;
  defaultValue: string;
  description: string;
  rawDescription: string;
  parentType?: string;
  children?: readonly ApiEntry[];
  matchedChildNames?: readonly string[];
}

export interface ApiKindTab {
  id: ApiKind | "all";
  label: string;
}

export const API_KIND_TABS: readonly ApiKindTab[] = [
  { id: "all", label: "全部 API" },
  { id: "props", label: "表格参数 GridOptions" },
  { id: "column", label: "列配置 ColumnDef" },
  { id: "vue", label: "Vue Props & 插槽" },
  { id: "events", label: "事件 Events" },
  { id: "methods", label: "实例方法 Methods" },
  { id: "types", label: "子配置类型" },
];

export const API_FRAMEWORK_LABELS: Record<ApiFramework, string> = {
  both: "Vue / 原生通用",
  vue: "Vue 3 专属",
  native: "原生 TS 专属",
};

function stripBackticks(raw: string): string {
  return raw.replace(/`/g, "").trim();
}

/** 提取单元格中包含的 API 标识符，如 "`setData(rows)` / `getData()`" -> ["setData", "getData"] */
export function extractApiTokens(raw: string): string[] {
  const cleaned = stripBackticks(raw)
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "");
  const parts = cleaned.split(/\s*\/\s*/);
  const tokens: string[] = [];
  for (const part of parts) {
    const token = part
      .trim()
      .replace(/^[#@]+/, "")
      .replace(/[^a-zA-Z0-9_.-].*$/, "");
    if (token) tokens.push(token);
  }
  return tokens;
}

function buildDisplayName(raw: string): string {
  return stripBackticks(raw).replace(/\s+/g, " ").trim();
}

function inferFramework(
  kind: ApiKind,
  sectionTitle: string,
  name: string,
  description: string,
): ApiFramework {
  if (kind === "vue" || sectionTitle.includes("7.1")) return "vue";
  if (
    name === "emptyRenderer" ||
    name === "cellRenderer" ||
    name === "headerRenderer" ||
    name === "tooltipRenderer" ||
    name === "renderer" ||
    description.includes("原生专用")
  ) {
    return "native";
  }
  if (description.includes("仅 Vue")) return "vue";
  return "both";
}

function detectKind(h2: string, h3: string, tableIdxInH2: number): ApiKind {
  if (h2.startsWith("2.") || h2.includes("GridOptions")) return "props";
  if (h2.startsWith("3.") || h2.includes("ColumnDef")) {
    return tableIdxInH2 === 0 ? "column" : "types";
  }
  if (h2.startsWith("4.") || h2.includes("子配置")) return "types";
  if (h2.startsWith("5.") || h2.includes("Vue 3")) return "vue";
  if (h2.startsWith("6.") || h2.includes("GridEventMap")) return "events";
  if (h2.startsWith("7.") || h2.includes("GridInstance")) return "methods";
  if (h3.startsWith("4.")) return "types";
  return "props";
}

interface ParsedSectionMeta {
  kind: ApiKind;
  categoryLabel: string;
  parentType?: string;
}

function parseSectionMeta(h2: string, h3: string, tableIdxInH2: number): ParsedSectionMeta {
  const kind = detectKind(h2, h3, tableIdxInH2);
  if (h2.startsWith("3.") && tableIdxInH2 > 0) {
    return {
      kind: "types",
      categoryLabel: "CellRenderParams 单元格参数",
      parentType: "CellRenderParams",
    };
  }
  if (h2.startsWith("4.")) {
    const match = h3.match(/^4\.\d+(?:\.\d+)?\s+([A-Za-z0-9_]+)/);
    const parentType = match?.[1];
    const cleanLabel = h3.replace(/^4\.\d+(?:\.\d+)?\s+/, "").trim() || h2;
    return { kind: "types", categoryLabel: cleanLabel, parentType };
  }
  const label = h3 || h2.replace(/^\d+\.\s*/, "");
  return { kind, categoryLabel: label };
}

function parseMarkdownApiCatalog(md: string): {
  entries: ApiEntry[];
  subConfigMap: Map<string, ApiEntry[]>;
} {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const rawEntries: ApiEntry[] = [];
  const subConfigMap = new Map<string, ApiEntry[]>();

  let currentH2 = "";
  let currentH3 = "";
  let tableIdxInH2 = 0;

  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i]!.trim();

    if (trimmed.startsWith("## ") && !trimmed.startsWith("### ")) {
      currentH2 = trimmed.slice(3).trim();
      currentH3 = "";
      tableIdxInH2 = 0;
      i += 1;
      continue;
    }

    if (trimmed.startsWith("### ")) {
      currentH3 = trimmed.slice(4).trim();
      i += 1;
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = splitTableRow(lines[i]!).map((h) => h.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i]!.trim();
        if (!rowLine || !rowLine.includes("|")) break;
        rows.push(splitTableRow(lines[i]!));
        i += 1;
      }

      // 第 1 节只作说明表；第 5.2 节为 2.x/5.1 的动态 Props 汇总视图，避免速查表重复出现
      if (!currentH2 || currentH2.startsWith("1.") || currentH3.startsWith("5.2")) {
        continue;
      }

      const meta = parseSectionMeta(currentH2, currentH3, tableIdxInH2);
      tableIdxInH2 += 1;

      const idxName = 0;
      const exactTypeIdx = headers.findIndex((h) => h === "类型");
      const idxType =
        exactTypeIdx >= 0 ? exactTypeIdx : headers.findIndex((h, idx) => idx > 0 && h === "参数");
      const idxRequired = headers.findIndex((h) => h === "必填");
      const idxDefault = headers.findIndex((h) => h === "默认值");
      const idxDesc = headers.findIndex((h) => h === "说明" || h === "触发时机" || h === "键");

      for (let r = 0; r < rows.length; r++) {
        const cells = rows[r]!;
        const rawFirst = cells[idxName] ?? "";
        const displayName = buildDisplayName(rawFirst);
        if (!displayName) continue;

        const aliases = extractApiTokens(rawFirst);
        const primaryName = aliases[0] ?? displayName;
        const typeStr =
          idxType > 0 ? stripBackticks(cells[idxType] ?? "") : meta.kind === "methods" ? "method" : "—";
        const requiredStr = idxRequired >= 0 ? stripBackticks(cells[idxRequired] ?? "—") : "否";
        const defaultStr = idxDefault >= 0 ? stripBackticks(cells[idxDefault] ?? "—") : "—";
        const rawDesc =
          idxDesc >= 0 ? (cells[idxDesc] ?? "").trim() : (cells[cells.length - 1] ?? "").trim();
        const descStr = stripBackticks(rawDesc).replace(/\*\*([^*]+)\*\*/g, "$1");

        const entry: ApiEntry = {
          id: `${meta.kind}:${meta.parentType ?? ""}:${primaryName}:${rawEntries.length}`,
          name: displayName,
          aliases: aliases.length > 0 ? aliases : [displayName],
          kind: meta.kind,
          categoryLabel: meta.categoryLabel,
          framework: inferFramework(meta.kind, currentH3 || currentH2, primaryName, descStr),
          type: typeStr || "—",
          required: requiredStr || "否",
          defaultValue: defaultStr || "—",
          description: descStr,
          rawDescription: rawDesc,
          parentType: meta.parentType,
        };

        rawEntries.push(entry);

        if (meta.parentType) {
          const list = subConfigMap.get(meta.parentType) ?? [];
          list.push(entry);
          subConfigMap.set(meta.parentType, list);
        }
      }
      continue;
    }

    i += 1;
  }

  // 为引用子配置类型的属性自动挂载 children，支持树形展开
  const subTypeNames = Array.from(subConfigMap.keys()).sort((a, b) => b.length - a.length);
  const enriched = rawEntries.map((entry) => {
    if (entry.kind === "types" || !entry.type || entry.type === "—") {
      return entry;
    }
    const matchedChildren: ApiEntry[] = [];
    for (const typeName of subTypeNames) {
      const pattern = new RegExp(`\\b${typeName}\\b`);
      if (pattern.test(entry.type)) {
        const list = subConfigMap.get(typeName);
        if (list) matchedChildren.push(...list);
      }
    }
    if (matchedChildren.length === 0) return entry;
    return { ...entry, children: matchedChildren };
  });

  return { entries: enriched, subConfigMap };
}

const PARSED = parseMarkdownApiCatalog(apiReferenceMd);

export const ALL_API_ENTRIES: readonly ApiEntry[] = PARSED.entries;
export const API_SUB_CONFIG_MAP: ReadonlyMap<string, readonly ApiEntry[]> = PARSED.subConfigMap;
export const API_RAW_MARKDOWN: string = apiReferenceMd;

/** 依据规范名称列表查找匹配的 API 条目（支持分组斜杠项，如 rowKey / showCheckbox） */
export function findApiEntries(names: readonly string[]): ApiEntry[] {
  const seen = new Set<string>();
  const result: ApiEntry[] = [];

  for (const rawTarget of names) {
    const target = rawTarget.trim().toLowerCase();
    for (const entry of ALL_API_ENTRIES) {
      if (seen.has(entry.id)) continue;
      const hitAlias = entry.aliases.some((a) => a.toLowerCase() === target);
      const hitParent = entry.parentType?.toLowerCase() === target;
      const hitName = entry.name.toLowerCase() === target;
      if (hitAlias || hitParent || hitName) {
        seen.add(entry.id);
        result.push(entry);
      }
    }
  }
  return result;
}

/** 根据关键字、分类与适用端过滤 API；若命中子配置字段，同时带回 matchedChildNames 便于自动展开 */
export function searchApiEntries(
  query: string,
  kindFilter: ApiKind | "all" = "all",
  frameworkFilter: ApiFramework | "all" = "all",
): ApiEntry[] {
  const kw = query.trim().toLowerCase();
  const out: ApiEntry[] = [];

  for (const entry of ALL_API_ENTRIES) {
    if (kindFilter !== "all" && entry.kind !== kindFilter) continue;
    if (frameworkFilter !== "all" && entry.framework !== frameworkFilter) continue;

    if (!kw) {
      out.push(entry);
      continue;
    }

    const selfMatched =
      entry.name.toLowerCase().includes(kw) ||
      entry.type.toLowerCase().includes(kw) ||
      entry.description.toLowerCase().includes(kw) ||
      entry.categoryLabel.toLowerCase().includes(kw) ||
      entry.aliases.some((a) => a.toLowerCase().includes(kw));

    const matchedChildren = entry.children
      ? entry.children
          .filter(
            (c) =>
              c.name.toLowerCase().includes(kw) ||
              c.type.toLowerCase().includes(kw) ||
              c.description.toLowerCase().includes(kw),
          )
          .map((c) => c.name)
      : [];

    if (selfMatched || matchedChildren.length > 0) {
      out.push(
        matchedChildren.length > 0 ? { ...entry, matchedChildNames: matchedChildren } : entry,
      );
    }
  }

  return out;
}
