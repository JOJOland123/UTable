import { escapeHtml } from "./markdownRenderer";

const TS_KEYWORDS = new Set([
  "import",
  "export",
  "from",
  "as",
  "default",
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "of",
  "in",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "async",
  "await",
  "try",
  "catch",
  "finally",
  "throw",
  "new",
  "typeof",
  "keyof",
  "extends",
  "type",
  "interface",
  "enum",
  "implements",
  "readonly",
  "true",
  "false",
  "null",
  "undefined",
  "void",
]);

function readQuotedLiteral(code: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (ch === "\n" && quote !== "`") return i;
    i += 1;
  }
  return code.length;
}

function wrapToken(cls: string, raw: string): string {
  return `<span class="hl-${cls}">${escapeHtml(raw)}</span>`;
}

/** 轻量零依赖代码词法高亮（支持 TS / JS / Vue 模板与 Shell 片段，已内置 HTML 转义） */
export function highlightCode(code: string, lang = ""): string {
  const normalizedLang = lang.trim().toLowerCase();
  const isShell = normalizedLang === "bash" || normalizedLang === "sh" || normalizedLang === "shell";
  const out: string[] = [];
  let i = 0;

  while (i < code.length) {
    const ch = code[i]!;

    // HTML / Vue 注释 <!-- ... -->
    if (code.startsWith("<!--", i)) {
      const end = code.indexOf("-->", i + 4);
      const next = end >= 0 ? end + 3 : code.length;
      out.push(wrapToken("comment", code.slice(i, next)));
      i = next;
      continue;
    }

    // 单行注释 // 或 Shell #
    if ((ch === "/" && code[i + 1] === "/") || (isShell && ch === "#")) {
      const end = code.indexOf("\n", i);
      const next = end >= 0 ? end : code.length;
      out.push(wrapToken("comment", code.slice(i, next)));
      i = next;
      continue;
    }

    // 块级注释 /* ... */
    if (ch === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      const next = end >= 0 ? end + 2 : code.length;
      out.push(wrapToken("comment", code.slice(i, next)));
      i = next;
      continue;
    }

    // 字符串 / 模板字符串
    if (ch === "'" || ch === '"' || ch === "`") {
      const next = readQuotedLiteral(code, i, ch);
      out.push(wrapToken("string", code.slice(i, next)));
      i = next;
      continue;
    }

    // Vue / HTML 标签名 <tag 或 </tag
    if (ch === "<") {
      const tagMatch = code.slice(i).match(/^<\/?([a-zA-Z][\w-]*)/);
      if (tagMatch) {
        const prefixLen = code[i + 1] === "/" ? 2 : 1;
        out.push(escapeHtml(code.slice(i, i + prefixLen)));
        out.push(wrapToken("tag", tagMatch[1]!));
        i += tagMatch[0].length;
        continue;
      }
    }

    // 数字字面量
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_$]/.test(code[i - 1]!))) {
      const numMatch = code.slice(i).match(/^\d+(?:\.\d+)?/);
      if (numMatch) {
        out.push(wrapToken("number", numMatch[0]));
        i += numMatch[0].length;
        continue;
      }
    }

    // 标识符 / 关键字 / PascalCase 类型
    if (/[a-zA-Z_$]/.test(ch)) {
      const idMatch = code.slice(i).match(/^[a-zA-Z_$][\w$]*/);
      if (idMatch) {
        const word = idMatch[0];
        if (TS_KEYWORDS.has(word)) {
          out.push(wrapToken("keyword", word));
        } else if (/^[A-Z][a-zA-Z0-9]*$/.test(word) && word.length > 1) {
          out.push(wrapToken("type", word));
        } else {
          out.push(escapeHtml(word));
        }
        i += word.length;
        continue;
      }
    }

    // 模板指令 @xxx / :xxx / #xxx
    if ((ch === "@" || ch === "#" || ch === ":") && /[a-zA-Z]/.test(code[i + 1] ?? "")) {
      const prev = i > 0 ? code[i - 1]! : " ";
      if (/\s/.test(prev) || prev === "<") {
        const attrMatch = code.slice(i).match(/^[@#:][a-zA-Z0-9_.-]+/);
        if (attrMatch) {
          out.push(wrapToken("attr", attrMatch[0]));
          i += attrMatch[0].length;
          continue;
        }
      }
    }

    out.push(escapeHtml(ch));
    i += 1;
  }

  return out.join("");
}
