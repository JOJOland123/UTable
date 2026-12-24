import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = process.cwd();
const PKG_PATH = resolve(ROOT, "package.json");
const CHANGELOG_PATH = resolve(ROOT, "CHANGELOG.md");

const TYPE_SECTIONS = [
  { key: "feat", title: "新特性" },
  { key: "perf", title: "性能优化" },
  { key: "fix", title: "问题修复" },
  { key: "refactor", title: "重构" },
  { key: "docs", title: "文档" },
  { key: "other", title: "其他变更" },
];

/**
 * 执行只读 git 命令并返回标准输出
 * @param {string[]} args git 参数列表
 * @returns {string} 命令输出文本
 */
function runGit(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

/**
 * 获取当前最新版本号与上一个发布 tag
 * @returns {{ version: string, prevTag: string }} 版本信息
 */
function readReleaseRange() {
  const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
  const version = String(pkg.version || "").trim();
  if (!version) {
    throw new Error("package.json 缺少 version 字段");
  }
  let prevTag = "";
  try {
    prevTag = runGit(["describe", "--tags", "--abbrev=0"]);
  } catch {
    prevTag = "";
  }
  return { version, prevTag };
}

/**
 * 采集自上一 tag 以来的业务提交并按类型分组
 * @param {string} prevTag 上一个 git tag
 * @returns {Map<string, string[]>} 按提交类型分组后的文案列表
 */
function collectGroupedCommits(prevTag) {
  const range = prevTag ? `${prevTag}..HEAD` : "HEAD";
  const raw = runGit(["log", range, "--pretty=format:%s"]);
  const groups = new Map(TYPE_SECTIONS.map((s) => [s.key, []]));
  const seen = new Set();

  for (const line of raw.split(/\r?\n/)) {
    const subject = line.replace(/\s+/g, " ").trim();
    if (!subject || /^chore:\s*release\b/i.test(subject)) continue;
    if (seen.has(subject)) continue;
    seen.add(subject);

    const match = subject.match(/^([a-z]+)(?:\(([^)]+)\))?!?:\s*(.+)$/i);
    if (match) {
      const type = match[1].toLowerCase();
      const scope = match[2] ? `**${match[2]}**: ` : "";
      const desc = match[3].trim();
      const bucket = groups.has(type) ? type : "other";
      groups.get(bucket).push(`${scope}${desc}`);
    } else {
      groups.get("other").push(subject);
    }
  }
  return groups;
}

/**
 * 生成单个版本的 Markdown 段落
 * @param {string} version 版本号（不含 v 前缀）
 * @param {Map<string, string[]>} groups 分组提交
 * @returns {string} Markdown 文本块
 */
function buildVersionSection(version, groups) {
  const today = new Date().toISOString().slice(0, 10);
  const lines = [`## v${version} (${today})`];
  let hasAny = false;

  for (const sec of TYPE_SECTIONS) {
    const items = groups.get(sec.key) ?? [];
    if (items.length === 0) continue;
    hasAny = true;
    lines.push("", `### ${sec.title}`);
    for (const item of items) {
      lines.push(`- ${item}`);
    }
  }

  if (!hasAny) {
    lines.push("", "### 其他变更", "- 版本维护与产物更新");
  }
  return lines.join("\n");
}

function main() {
  const shouldStage = process.argv.includes("--stage");
  const { version, prevTag } = readReleaseRange();
  const groups = collectGroupedCommits(prevTag);
  const section = buildVersionSection(version, groups);

  const header = "# Changelog\n\nAll notable changes to UTable will be documented in this file.\n";
  let content = "";
  try {
    content = readFileSync(CHANGELOG_PATH, "utf8").replace(/\r\n?/g, "\n");
  } catch {
    content = header;
  }

  const versionHeadingRe = new RegExp(
    `^## v${version.replace(/\./g, "\\.")}\\b[\\s\\S]*?(?=^## v|$(?![\\s\\S]))`,
    "m",
  );
  let nextContent;
  if (versionHeadingRe.test(content)) {
    nextContent = content.replace(versionHeadingRe, `${section}\n\n`);
  } else {
    const firstVersionIdx = content.search(/^## v/m);
    if (firstVersionIdx >= 0) {
      nextContent = `${content.slice(0, firstVersionIdx).trimEnd()}\n\n${section}\n\n${content.slice(firstVersionIdx)}`;
    } else {
      nextContent = `${content.trimEnd()}\n\n${section}\n`;
    }
  }

  writeFileSync(CHANGELOG_PATH, `${nextContent.trimEnd()}\n`, "utf8");
  console.log(`[changelog] 已更新 CHANGELOG.md -> v${version}`);

  if (shouldStage) {
    execFileSync("git", ["add", "CHANGELOG.md"], { cwd: ROOT, stdio: "inherit" });
  }
}

main();
