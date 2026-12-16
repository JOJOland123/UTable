import apiReferenceMd from "../docs/api-reference.md?raw";
import architectureMd from "../docs/architecture.md?raw";
import columnsAndHeadersMd from "../docs/columns-and-headers.md?raw";
import editingValidationHistoryMd from "../docs/editing-validation-history.md?raw";
import filterSortSearchMd from "../docs/filter-sort-search.md?raw";
import gettingStartedMd from "../docs/getting-started.md?raw";
import interactionAndThemeMd from "../docs/interaction-and-theme.md?raw";
import performanceMd from "../docs/performance.md?raw";
import pinnedAttachedSummaryMd from "../docs/pinned-attached-summary.md?raw";
import pluginsMd from "../docs/plugins.md?raw";
import selectionAndRangeMd from "../docs/selection-and-range.md?raw";
import treeGroupExpandSpanMd from "../docs/tree-group-expand-span.md?raw";
import vueUseTableMd from "../docs/vue-use-table.md?raw";

interface DocEntry {
  id: string;
  file: string;
  label: string;
  content: string;
}

interface TocHeading {
  level: 2 | 3;
  text: string;
  slug: string;
}

const DOCS: DocEntry[] = [
  { id: "getting-started", file: "getting-started.md", label: "快速上手与接入", content: gettingStartedMd },
  { id: "api-reference", file: "api-reference.md", label: "全量参数与 API 手册", content: apiReferenceMd },
  { id: "vue-use-table", file: "vue-use-table.md", label: "Vue 3 胶水层", content: vueUseTableMd },
  { id: "columns-and-headers", file: "columns-and-headers.md", label: "列与多级表头", content: columnsAndHeadersMd },
  { id: "selection-and-range", file: "selection-and-range.md", label: "选择与框选复制", content: selectionAndRangeMd },
  {
    id: "tree-group-expand-span",
    file: "tree-group-expand-span.md",
    label: "树 / 分组 / 展开 / 合并",
    content: treeGroupExpandSpanMd,
  },
  {
    id: "pinned-attached-summary",
    file: "pinned-attached-summary.md",
    label: "置顶 / 置底 / 汇总 / 附属",
    content: pinnedAttachedSummaryMd,
  },
  {
    id: "editing-validation-history",
    file: "editing-validation-history.md",
    label: "编辑 / 校验 / 历史",
    content: editingValidationHistoryMd,
  },
  { id: "filter-sort-search", file: "filter-sort-search.md", label: "排序 / 筛选 / 查找", content: filterSortSearchMd },
  { id: "interaction-and-theme", file: "interaction-and-theme.md", label: "交互与主题", content: interactionAndThemeMd },
  { id: "plugins", file: "plugins.md", label: "插件与扩展开发", content: pluginsMd },
  { id: "architecture", file: "architecture.md", label: "架构设计", content: architectureMd },
  { id: "performance", file: "performance.md", label: "性能压测报告", content: performanceMd },
];

const DOC_BY_ID = new Map(DOCS.map((d) => [d.id, d]));
const DOC_BY_FILE = new Map(DOCS.map((d) => [d.file, d]));

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** 按 GitHub 规则生成标题锚点，保证页面内跳转与 Markdown 目录一致 */
function createSlug(text: string, seen: Map<string, number>): string {
  const plain = text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim()
    .toLowerCase();
  const base = plain
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-") || "section";
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

/** 按未转义的 `|` 拆分表格行，正确保留类型联合中的 `\|` */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const raw = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const endTrimmed = raw.endsWith("|") && !raw.endsWith("\\|") ? raw.slice(0, -1) : raw;
  const cells: string[] = [];
  let buf = "";
  for (let i = 0; i < endTrimmed.length; i++) {
    const ch = endTrimmed[i]!;
    if (ch === "\\" && endTrimmed[i + 1] === "|") {
      buf += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlignments(line: string): Array<"left" | "center" | "right" | null> {
  return splitTableRow(line).map((cell) => {
    const c = cell.trim();
    if (c.startsWith(":") && c.endsWith(":")) return "center";
    if (c.endsWith(":")) return "right";
    if (c.startsWith(":")) return "left";
    return null;
  });
}

function renderInline(raw: string): string {
  const codeSegments: string[] = [];
  const withPlaceholders = raw.replace(/`([^`]+)`/g, (_match, code: string) => {
    const idx = codeSegments.length;
    codeSegments.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE_${idx}\u0000`;
  });

  let html = escapeHtml(withPlaceholders);

  // Markdown links: [text](href)
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
    const cleanHref = href.trim();
    const docMatch = cleanHref.match(/([a-z0-9-]+\.md)(?:#(.+))?$/i);
    if (docMatch) {
      const targetDoc = DOC_BY_FILE.get(docMatch[1]!);
      if (targetDoc) {
        const hashPart = docMatch[2] ? ` data-doc-hash="${escapeHtml(docMatch[2])}"` : "";
        return `<a href="?doc=${targetDoc.id}" data-doc-link="${targetDoc.id}"${hashPart}>${label}</a>`;
      }
    }
    if (cleanHref.startsWith("#")) {
      return `<a href="${cleanHref}" data-hash-link="${cleanHref.slice(1)}">${label}</a>`;
    }
    const safeExternal = /^https?:\/\//i.test(cleanHref);
    return safeExternal
      ? `<a href="${cleanHref}" target="_blank" rel="noopener noreferrer">${label}</a>`
      : `<a href="${cleanHref}">${label}</a>`;
  });

  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  return html.replace(/\u0000CODE_(\d+)\u0000/g, (_m, i: string) => codeSegments[Number(i)] ?? "");
}

function renderMarkdown(markdown: string): { html: string; toc: TocHeading[] } {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const slugSeen = new Map<string, number>();
  const toc: TocHeading[] = [];
  const out: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed === "") {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const codeStr = codeLines.join("\n");
      const langBadge = lang ? `<span class="doc-pre-lang">${escapeHtml(lang)}</span>` : "";
      out.push(
        `<div class="doc-pre-wrap">${langBadge}<button type="button" class="doc-copy-btn">复制</button><pre><code>${escapeHtml(codeStr)}</code></pre></div>`,
      );
      continue;
    }

    // Horizontal rule
    if (/^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed)) {
      out.push("<hr />");
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3 | 4;
      const rawTitle = headingMatch[2]!.trim();
      const slug = createSlug(rawTitle, slugSeen);
      if (level === 2 || level === 3) {
        const plainTitle = rawTitle
          .replace(/`([^`]+)`/g, "$1")
          .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
          .trim();
        toc.push({ level, text: plainTitle, slug });
      }
      out.push(`<h${level} id="${escapeHtml(slug)}">${renderInline(rawTitle)}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      out.push(`<blockquote><p>${renderInline(quoteLines.join("<br />"))}</p></blockquote>`);
      continue;
    }

    // GFM table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headerCells = splitTableRow(line);
      const aligns = parseTableAlignments(lines[i + 1]!);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i]!.trim();
        if (!rowLine || !rowLine.includes("|")) break;
        rows.push(splitTableRow(lines[i]!));
        i += 1;
      }

      const thHtml = headerCells
        .map((cell, idx) => {
          const align = aligns[idx];
          const styleAttr = align ? ` style="text-align:${align};"` : "";
          return `<th${styleAttr}>${renderInline(cell)}</th>`;
        })
        .join("");

      const bodyHtml = rows
        .map((cells) => {
          const tds = headerCells
            .map((_h, idx) => {
              const align = aligns[idx];
              const styleAttr = align ? ` style="text-align:${align};"` : "";
              return `<td${styleAttr}>${renderInline(cells[idx] ?? "")}</td>`;
            })
            .join("");
          return `<tr>${tds}</tr>`;
        })
        .join("");

      out.push(
        `<div class="doc-table-wrap"><table><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`,
      );
      continue;
    }

    // Unordered or ordered list
    const isUl = /^[-*]\s+/.test(trimmed);
    const isOl = /^\d+\.\s+/.test(trimmed);
    if (isUl || isOl) {
      const tag = isUl ? "ul" : "ol";
      const pattern = isUl ? /^[-*]\s+/ : /^\d+\.\s+/;
      const items: string[] = [];
      while (i < lines.length && pattern.test(lines[i]!.trim())) {
        items.push(`<li>${renderInline(lines[i]!.trim().replace(pattern, ""))}</li>`);
        i += 1;
      }
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!;
      const t = cur.trim();
      if (
        t === "" ||
        t.startsWith("```") ||
        t.startsWith(">") ||
        /^#{1,4}\s+/.test(t) ||
        /^-{3,}$/.test(t) ||
        /^[-*]\s+/.test(t) ||
        /^\d+\.\s+/.test(t) ||
        (t.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(t);
      i += 1;
    }
    out.push(`<p>${renderInline(paraLines.join(" "))}</p>`);
  }

  return { html: out.join("\n"), toc };
}

function initDocsPage(): void {
  const navEl = document.getElementById("doc-nav");
  const contentEl = document.getElementById("doc-content");
  const tocEl = document.getElementById("doc-toc");
  const mainEl = document.querySelector<HTMLElement>(".doc-main");
  const filterInput = document.getElementById("doc-filter-input") as HTMLInputElement | null;
  const filterClearBtn = document.getElementById("doc-filter-clear");
  const filterBanner = document.getElementById("doc-filter-banner");
  const themeBtn = document.getElementById("btn-doc-theme");
  const subtitleEl = document.getElementById("doc-subtitle");
  if (!navEl || !contentEl || !tocEl || !mainEl) return;

  const queryDoc = new URLSearchParams(window.location.search).get("doc");
  let activeDocId = queryDoc && DOC_BY_ID.has(queryDoc) ? queryDoc : DOCS[0]!.id;
  let currentTheme: "light" | "dark" =
    document.documentElement.dataset.theme === "dark" ? "dark" : "light";

  const applyTheme = (next: "light" | "dark"): void => {
    currentTheme = next;
    document.documentElement.dataset.theme = next;
    if (themeBtn) {
      themeBtn.textContent = next === "dark" ? "浅色模式" : "暗黑模式";
    }
  };
  applyTheme(currentTheme);

  themeBtn?.addEventListener("click", () => {
    applyTheme(currentTheme === "light" ? "dark" : "light");
  });

  const navButtons = new Map<string, HTMLButtonElement>();
  const navLabel = document.createElement("div");
  navLabel.className = "doc-nav-label";
  navLabel.textContent = "文档目录";
  navEl.appendChild(navLabel);

  for (const doc of DOCS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "doc-nav-item";
    btn.dataset.docId = doc.id;
    btn.textContent = doc.label;
    btn.addEventListener("click", () => selectDoc(doc.id));
    navEl.appendChild(btn);
    navButtons.set(doc.id, btn);
  }

  /** 对参数表格行应用关键字过滤，快速定位任意配置项 */
  const applyKeywordFilter = (): void => {
    const keyword = (filterInput?.value ?? "").trim().toLowerCase();
    filterClearBtn?.classList.toggle("is-visible", keyword.length > 0);

    const rows = contentEl.querySelectorAll<HTMLTableRowElement>("tbody tr");
    let matchedCount = 0;
    let totalCount = 0;
    for (let i = 0; i < rows.length; i++) {
      const tr = rows[i]!;
      totalCount += 1;
      if (!keyword) {
        tr.classList.remove("is-filter-hidden");
        matchedCount += 1;
        continue;
      }
      const matched = (tr.textContent ?? "").toLowerCase().includes(keyword);
      tr.classList.toggle("is-filter-hidden", !matched);
      if (matched) matchedCount += 1;
    }

    if (filterBanner) {
      if (keyword) {
        filterBanner.textContent = `当前关键字 "${filterInput?.value.trim()}" 匹配到 ${matchedCount} / ${totalCount} 条表格参数项`;
        filterBanner.classList.add("is-visible");
      } else {
        filterBanner.textContent = "";
        filterBanner.classList.remove("is-visible");
      }
    }
  };

  const selectDoc = (docId: string, hash?: string): void => {
    const entry = DOC_BY_ID.get(docId) ?? DOCS[0]!;
    activeDocId = entry.id;

    for (const [id, btn] of navButtons) {
      btn.classList.toggle("is-active", id === activeDocId);
    }

    const url = new URL(window.location.href);
    url.searchParams.set("doc", activeDocId);
    if (hash) {
      url.hash = `#${hash}`;
    } else {
      url.hash = "";
    }
    window.history.replaceState(null, "", url.toString());

    if (subtitleEl) {
      subtitleEl.textContent = `docs/${entry.file} · 源码与 Markdown 单一数据源实时渲染`;
    }

    const { html, toc } = renderMarkdown(entry.content);
    contentEl.innerHTML = html;

    tocEl.innerHTML = '<div class="doc-toc-title">本页大纲</div>';
    for (const item of toc) {
      const a = document.createElement("a");
      a.className = item.level === 3 ? "doc-toc-link is-h3" : "doc-toc-link";
      a.href = `#${item.slug}`;
      a.textContent = item.text;
      a.addEventListener("click", (e) => {
        e.preventDefault();
        document.getElementById(item.slug)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      tocEl.appendChild(a);
    }

    applyKeywordFilter();

    if (hash) {
      const target = document.getElementById(decodeURIComponent(hash));
      if (target) {
        target.scrollIntoView({ block: "start" });
        return;
      }
    }
    mainEl.scrollTop = 0;
  };

  contentEl.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const copyBtn = target.closest<HTMLButtonElement>(".doc-copy-btn");
    if (copyBtn) {
      const code = copyBtn.parentElement?.querySelector("pre code")?.textContent ?? "";
      if (code && navigator.clipboard) {
        void navigator.clipboard.writeText(code).then(() => {
          copyBtn.textContent = "已复制";
          window.setTimeout(() => {
            copyBtn.textContent = "复制";
          }, 1200);
        });
      }
      return;
    }

    const docLink = target.closest<HTMLAnchorElement>("a[data-doc-link]");
    if (docLink) {
      e.preventDefault();
      selectDoc(docLink.dataset.docLink!, docLink.dataset.docHash);
      return;
    }

    const hashLink = target.closest<HTMLAnchorElement>("a[data-hash-link]");
    if (hashLink) {
      e.preventDefault();
      const id = decodeURIComponent(hashLink.dataset.hashLink ?? "");
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  filterInput?.addEventListener("input", applyKeywordFilter);
  filterClearBtn?.addEventListener("click", () => {
    if (filterInput) {
      filterInput.value = "";
      applyKeywordFilter();
      filterInput.focus();
    }
  });

  const initialHash = window.location.hash ? window.location.hash.slice(1) : undefined;
  selectDoc(activeDocId, initialHash);
}

initDocsPage();
