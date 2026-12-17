import "../src/dom/styles/index.css";
import { UTABLE_VERSION } from "../src";
import type { GridTheme } from "../src";
import { SHOWCASE_CATEGORIES, SHOWCASE_DEMOS } from "./showcaseDemos";
import type { DemoHandle, ShowcaseDemo } from "./showcaseDemos";

const versionEl = document.getElementById("gal-version");
const brandSubEl = document.getElementById("gal-brand-sub");
const navEl = document.getElementById("demo-nav");
const searchInput = document.getElementById("demo-search-input") as HTMLInputElement | null;
const titleEl = document.getElementById("demo-title");
const badgeEl = document.getElementById("demo-badge");
const summaryEl = document.getElementById("demo-summary");
const tipsEl = document.getElementById("demo-tips");
const toolbarEl = document.getElementById("demo-toolbar");
const stageEl = document.getElementById("demo-stage");
const codePanelEl = document.getElementById("demo-code-panel");
const codePreEl = document.getElementById("demo-code-pre");
const btnToggleCode = document.getElementById("btn-toggle-code") as HTMLButtonElement | null;
const btnCopyCode = document.getElementById("btn-copy-code") as HTMLButtonElement | null;
const btnThemeToggle = document.getElementById("btn-theme-toggle") as HTMLButtonElement | null;
const btnMaximize = document.getElementById("btn-maximize") as HTMLButtonElement | null;
const eventLogEl = document.getElementById("demo-event-log");
const mRowsEl = document.getElementById("m-rows");
const mColsEl = document.getElementById("m-cols");
const mInitEl = document.getElementById("m-init");
const mDomEl = document.getElementById("m-dom");

if (versionEl) {
  versionEl.textContent = `v${UTABLE_VERSION}`;
}
if (brandSubEl) {
  brandSubEl.textContent = `${SHOWCASE_DEMOS.length} 个独立功能演示（纯 DOM 内核 · 零框架依赖）`;
}

const DEMO_BY_ID = new Map<string, ShowcaseDemo>(SHOWCASE_DEMOS.map((d) => [d.id, d]));
const navButtons = new Map<string, HTMLButtonElement>();
let currentTheme: GridTheme = "light";
let activeHandle: DemoHandle | null = null;
let activeDemoId = SHOWCASE_DEMOS[0]!.id;

function setLog(msg: string): void {
  if (eventLogEl) {
    eventLogEl.textContent = msg;
  }
}

function updateDomCounter(): void {
  if (!mDomEl || !stageEl) return;
  const root = stageEl.querySelector(".ut-root");
  mDomEl.textContent = root ? String(root.querySelectorAll("*").length) : "0";
}

function renderNav(filterKeyword: string): void {
  if (!navEl) return;
  const q = filterKeyword.trim().toLowerCase();
  navEl.innerHTML = "";
  navButtons.clear();

  for (const cat of SHOWCASE_CATEGORIES) {
    const items = SHOWCASE_DEMOS.filter(
      (d) =>
        d.category === cat.id &&
        (!q ||
          d.title.toLowerCase().includes(q) ||
          d.badge.toLowerCase().includes(q) ||
          d.summary.toLowerCase().includes(q) ||
          d.id.toLowerCase().includes(q)),
    );
    if (items.length === 0) continue;

    const groupEl = document.createElement("div");
    const catTitle = document.createElement("div");
    catTitle.className = "gal-cat-title";
    catTitle.textContent = cat.label;
    groupEl.appendChild(catTitle);

    const listEl = document.createElement("div");
    listEl.className = "gal-cat-list";

    for (const demo of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `gal-nav-item${demo.id === activeDemoId ? " is-active" : ""}`;
      btn.dataset.demoId = demo.id;

      const tSpan = document.createElement("span");
      tSpan.className = "gal-nav-title";
      tSpan.textContent = demo.title;

      const bSpan = document.createElement("span");
      bSpan.className = "gal-nav-badge";
      bSpan.textContent = demo.badge;

      btn.append(tSpan, bSpan);
      btn.addEventListener("click", () => selectDemo(demo.id));
      listEl.appendChild(btn);
      navButtons.set(demo.id, btn);
    }

    groupEl.appendChild(listEl);
    navEl.appendChild(groupEl);
  }
}

function selectDemo(demoId: string): void {
  const demo = DEMO_BY_ID.get(demoId) ?? SHOWCASE_DEMOS[0]!;
  activeDemoId = demo.id;

  for (const [id, btn] of navButtons) {
    btn.classList.toggle("is-active", id === activeDemoId);
  }

  const url = new URL(window.location.href);
  url.searchParams.set("demo", activeDemoId);
  window.history.replaceState(null, "", url.toString());

  if (titleEl) titleEl.textContent = demo.title;
  if (badgeEl) badgeEl.textContent = demo.badge;
  if (summaryEl) summaryEl.textContent = demo.summary;
  if (codePreEl) codePreEl.textContent = demo.code;

  if (tipsEl) {
    tipsEl.innerHTML = "";
    for (const tip of demo.tips) {
      const span = document.createElement("span");
      span.className = "gal-tip-pill";
      span.textContent = `💡 ${tip}`;
      tipsEl.appendChild(span);
    }
  }

  activeHandle?.destroy();
  activeHandle = null;
  if (toolbarEl) toolbarEl.innerHTML = "";
  if (stageEl) stageEl.innerHTML = "";

  if (toolbarEl && stageEl) {
    activeHandle = demo.mount({
      stageEl,
      toolbarEl,
      theme: currentTheme,
      log: setLog,
      updateMetrics: ({ rows, cols, initMs }) => {
        if (mRowsEl && rows !== undefined) mRowsEl.textContent = rows.toLocaleString("en-US");
        if (mColsEl && cols !== undefined) mColsEl.textContent = String(cols);
        if (mInitEl && initMs !== undefined) mInitEl.textContent = `${initMs} ms`;
        requestAnimationFrame(updateDomCounter);
      },
    });
  }
}

function bootstrapGallery(): void {
  const params = new URLSearchParams(window.location.search);
  const queryId = params.get("demo");
  if (queryId && DEMO_BY_ID.has(queryId)) {
    activeDemoId = queryId;
  }

  renderNav("");
  selectDemo(activeDemoId);

  searchInput?.addEventListener("input", () => {
    renderNav(searchInput.value);
  });

  btnToggleCode?.addEventListener("click", () => {
    if (!codePanelEl || !btnToggleCode) return;
    codePanelEl.hidden = !codePanelEl.hidden;
    btnToggleCode.textContent = codePanelEl.hidden ? "查看示例代码" : "收起示例代码";
  });

  btnCopyCode?.addEventListener("click", () => {
    const text = codePreEl?.textContent ?? "";
    if (text && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        if (btnCopyCode) {
          btnCopyCode.textContent = "已复制";
          window.setTimeout(() => {
            btnCopyCode.textContent = "复制代码";
          }, 1200);
        }
      });
    }
  });

  btnThemeToggle?.addEventListener("click", () => {
    currentTheme = currentTheme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = currentTheme;
    if (btnThemeToggle) {
      btnThemeToggle.textContent = currentTheme === "dark" ? "浅色模式" : "暗黑模式";
    }
    activeHandle?.setTheme(currentTheme);
    setLog(`已切换至${currentTheme === "dark" ? "暗黑" : "浅色"}主题`);
  });

  btnMaximize?.addEventListener("click", () => {
    activeHandle?.getGrid()?.toggleMaximize();
  });
}

bootstrapGallery();
