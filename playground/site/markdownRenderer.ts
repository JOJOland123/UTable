import { highlightCode } from "./syntaxHighlight";

export interface TocHeading {
  level: 2 | 3;
  text: string;
  slug: string;
}

export interface MarkdownRenderOptions {
  /** 是否忽略一级标题 `# ...`（当页面头部已独立渲染 H1 时设为 true） */
  omitH1?: boolean;
  /** 按当前文档框架裁切 `<!-- framework:vue|native --> ... <!-- /framework -->` 条件块 */
  framework?: "vue" | "native";
}

const FRAMEWORK_BLOCK_RE =
  /<!--\s*framework:(vue|native)\s*-->\n?([\s\S]*?)<!--\s*\/framework\s*-->\n?/g;

/**
 * 按目标框架裁切 Markdown 中的条件内容块，保持原生 Markdown 在 GitHub 中无痕可读
 * @param markdown 原始 Markdown 文本
 * @param framework 目标框架（不传时仅移除注释标记并保留全部内容）
 * @returns 裁切后的 Markdown 文本
 */
export function filterMarkdownByFramework(
  markdown: string,
  framework?: "vue" | "native",
): string {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  if (!normalized.includes("<!-- framework:") && !normalized.includes("<!--framework:")) {
    return normalized;
  }
  const filtered = normalized.replace(
    FRAMEWORK_BLOCK_RE,
    (_match, blockFw: string, body: string) => {
      if (!framework || blockFw === framework) {
        return body;
      }
      return "";
    },
  );
  return filtered.replace(/\n{3,}/g, "\n\n");
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** 按 GitHub 规则生成标题锚点，保证目录与正文跳转一致 */
export function createSlug(text: string, seen: Map<string, number>): string {
  const plain = text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim()
    .toLowerCase();
  const base =
    plain
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-") || "section";
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

/** 按未转义 `|` 拆分 Markdown 表格行，正确保留联合类型中的 `\|` */
export function splitTableRow(line: string): string[] {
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

export function isTableSeparator(line: string): boolean {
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

export function renderInline(raw: string): string {
  const codeSegments: string[] = [];
  const withPlaceholders = raw.replace(/`([^`]+)`/g, (_match, code: string) => {
    const idx = codeSegments.length;
    codeSegments.push(`<code>${escapeHtml(code)}</code>`);
    return `%%UT_CODE_${idx}%%`;
  });

  let html = escapeHtml(withPlaceholders);

  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
    const cleanHref = href.trim();
    const docMatch = cleanHref.match(/([a-z0-9-]+\.md)(?:#(.+))?$/i);
    if (docMatch) {
      const hashAttr = docMatch[2] ? ` data-doc-hash="${escapeHtml(docMatch[2])}"` : "";
      return `<a href="#${escapeHtml(cleanHref)}" data-doc-file="${escapeHtml(docMatch[1]!)}"${hashAttr}>${label}</a>`;
    }
    if (cleanHref.startsWith("#")) {
      return `<a href="${escapeHtml(cleanHref)}" data-hash-link="${escapeHtml(cleanHref.slice(1))}">${label}</a>`;
    }
    const safeExternal = /^https?:\/\//i.test(cleanHref);
    return safeExternal
      ? `<a href="${escapeHtml(cleanHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`
      : `<a href="${escapeHtml(cleanHref)}">${label}</a>`;
  });

  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  return html.replace(/%%UT_CODE_(\d+)%%/g, (_m, i: string) => codeSegments[Number(i)] ?? "");
}

/** 将 Markdown 文档渲染为带锚点、表格包装与代码块复制按钮的 HTML */
export function renderMarkdown(
  markdown: string,
  options?: MarkdownRenderOptions,
): { html: string; toc: TocHeading[] } {
  const lines = filterMarkdownByFramework(markdown, options?.framework).split("\n");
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
      const highlighted = highlightCode(codeStr, lang);
      out.push(
        `<div class="doc-pre-wrap">${langBadge}<button type="button" class="doc-copy-btn">复制</button><pre><code>${highlighted}</code></pre></div>`,
      );
      continue;
    }

    if (/^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed)) {
      out.push("<hr />");
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3 | 4;
      const rawTitle = headingMatch[2]!.trim();
      const slug = createSlug(rawTitle, slugSeen);
      if (level === 1 && options?.omitH1) {
        i += 1;
        continue;
      }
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

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const firstLine = quoteLines[0]?.trim() ?? "";
      const alertMatch = firstLine.match(/^\[!(CAUTION|WARNING)\]$/i);
      if (alertMatch) {
        const bodyLines = quoteLines.slice(1).filter((l, idx, arr) => !(idx === 0 && l === "" && arr.length > 1));
        const bodyHtml = bodyLines.map((l) => renderInline(l)).join("<br />");
        const title = alertMatch[1]!.toUpperCase() === "CAUTION" ? "⚠️ 重点提醒" : "⚠️ 注意";
        out.push(
          `<blockquote class="doc-callout doc-callout-danger"><div class="doc-callout-title">${title}</div><p>${bodyHtml}</p></blockquote>`,
        );
      } else {
        const bodyHtml = quoteLines.map((l) => renderInline(l)).join("<br />");
        out.push(`<blockquote><p>${bodyHtml}</p></blockquote>`);
      }
      continue;
    }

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
