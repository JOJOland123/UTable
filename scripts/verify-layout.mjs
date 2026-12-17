const baseUrl = "http://localhost:5173/";
const task = await createTaskSpace("utable-layout-regression");
const page = await task.newPage();

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`Layout regression assertion failed: ${msg}`);
  }
}

try {
  await page.goto(baseUrl);
  await page.waitForSelector(".ut-root");

  // 1. 默认 50,000×500 场景：验证 ARIA 属性与表头排序语义
  const ariaSummary = await page.evaluate(() => {
    const root = document.querySelector(".ut-root");
    const sortable = [...document.querySelectorAll(".ut-header-cell.is-sortable")];
    const rows = [...document.querySelectorAll(".ut-body .ut-row")];
    return {
      rowCount: root?.getAttribute("aria-rowcount"),
      colCount: root?.getAttribute("aria-colcount"),
      sortableWithAria: sortable.every(
        (el) => el.hasAttribute("aria-sort") && el.getAttribute("tabindex") === "0",
      ),
      sortableCount: sortable.length,
      rowAriaIndices: rows.slice(0, 3).map((r) => r.getAttribute("aria-rowindex")),
    };
  });
  assert(Number(ariaSummary.rowCount) > 1000, `expected aria-rowcount > 1000, got ${ariaSummary.rowCount}`);
  assert(Number(ariaSummary.colCount) >= 10, `expected aria-colcount >= 10, got ${ariaSummary.colCount}`);
  assert(ariaSummary.sortableCount > 0 && ariaSummary.sortableWithAria, "sortable header aria-sort/tabindex check failed");
  console.log("[PASS] 1. ARIA semantics & sortable headers verified");

  // 2. 三区独立跨行跨列合并：验证 0px 对齐与合并单元格点击选中高亮
  await page.click("text=三区独立跨行跨列合并");
  await new Promise((r) => setTimeout(r, 350));
  const spanRects = await page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right) };
    };
    const r0 = [...document.querySelectorAll(".ut-body .ut-row")].find((e) => e.dataset.rowIndex === "0");
    const cell = (colId) =>
      r0 ? [...r0.querySelectorAll(".ut-cell")].find((c) => c.dataset.colId === colId) : null;
    const spans = [...document.querySelectorAll(".ut-span-cell")];
    return {
      fixedL: rect(r0?.querySelector(".ut-row-fixed-left")),
      fixedR: rect(r0?.querySelector(".ut-row-fixed-right")),
      zoneL: rect(document.querySelector(".ut-span-zone--left")),
      zoneR: rect(document.querySelector(".ut-span-zone--right")),
      nameCell: rect(cell("fullName")),
      deptCell: rect(cell("department")),
      jobCell: rect(cell("jobTitle")),
      spanL: rect(spans.find((c) => c.dataset.colId === "employeeNo")),
      spanC: rect(spans.find((c) => c.dataset.colId === "department")),
      spanR: rect(spans.find((c) => c.dataset.colId === "monthlySalary")),
      spanColIndex: spans[0]?.getAttribute("aria-colindex") ?? null,
    };
  });
  assert(
    spanRects.fixedL &&
      spanRects.fixedL.right === spanRects.zoneL.right &&
      spanRects.zoneL.right === spanRects.spanL.right &&
      spanRects.spanL.right === spanRects.nameCell.x,
    `left zone mismatch: ${JSON.stringify(spanRects)}`,
  );
  assert(
    spanRects.deptCell.x === spanRects.spanC.x && spanRects.spanC.right === spanRects.jobCell.x,
    `center span mismatch: ${JSON.stringify(spanRects)}`,
  );
  assert(
    spanRects.fixedR.x === spanRects.zoneR.x &&
      spanRects.zoneR.x === spanRects.spanR.x &&
      spanRects.fixedR.w === spanRects.spanR.w,
    `right zone mismatch: ${JSON.stringify(spanRects)}`,
  );
  assert(spanRects.spanColIndex !== null, "span cell missing aria-colindex");

  await page.click("css=.ut-span-zone--center .ut-span-cell >> nth=0");
  await new Promise((r) => setTimeout(r, 100));
  const spanSelected = await page.evaluate(() => {
    const el = document.querySelector(".ut-span-zone--center .ut-span-cell");
    return Boolean(el?.classList.contains("is-in-range") && el?.classList.contains("is-range-focus"));
  });
  assert(spanSelected, "clicked merged span cell should activate is-in-range & is-range-focus");
  console.log("[PASS] 2. 3-zone span alignment (0px diff) & span selection verified");

  // 3. 多级分组表头：验证表头与表体列边界 0px 对齐且无居中悬空短线
  await page.click("text=多级分组表头与表头问号");
  await new Promise((r) => setTimeout(r, 350));
  const headerCheck = await page.evaluate(() => {
    const r0 = [...document.querySelectorAll(".ut-body .ut-row")].find((e) => e.dataset.rowIndex === "0");
    const hCells = [...document.querySelectorAll(".ut-header-cell")];
    const diffs = [];
    for (const h of hCells) {
      const colId = h.dataset.colId;
      const bodyCell = r0 ? [...r0.querySelectorAll(".ut-cell")].find((c) => c.dataset.colId === colId) : null;
      if (!bodyCell) continue;
      const hr = h.getBoundingClientRect();
      const br = bodyCell.getBoundingClientRect();
      diffs.push({
        colId,
        dx: Math.abs(Math.round(hr.x) - Math.round(br.x)),
        dw: Math.abs(Math.round(hr.width) - Math.round(br.width)),
      });
    }
    return diffs;
  });
  assert(headerCheck.length > 0 && headerCheck.every((d) => d.dx === 0 && d.dw === 0), `grouped header misalignment: ${JSON.stringify(headerCheck)}`);
  console.log("[PASS] 3. Grouped header columns aligned 0px with body");

  // 4. 置顶行 / 置底行：验证最末行无双底线
  await page.click("text=置顶行 · 置底行");
  await new Promise((r) => setTimeout(r, 350));
  const pinnedBorders = await page.evaluate(() => {
    const topLast = document.querySelector(".ut-pinned-top > .ut-row:last-child");
    const bottomLast = document.querySelector(".ut-pinned-bottom > .ut-row:last-child");
    return {
      topLastBb: topLast ? getComputedStyle(topLast).borderBottomWidth : null,
      bottomLastBb: bottomLast ? getComputedStyle(bottomLast).borderBottomWidth : null,
    };
  });
  assert(pinnedBorders.topLastBb === "0px" && pinnedBorders.bottomLastBb === "0px", `pinned double border detected: ${JSON.stringify(pinnedBorders)}`);
  console.log("[PASS] 4. Pinned top/bottom rows have 0px double-border");
} finally {
  await task.finish({ keep: [] });
}
