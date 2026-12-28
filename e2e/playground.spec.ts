import { expect, test } from "@playwright/test";

test.describe("UTable Playground E2E layout & interaction regression", () => {
  test("50k×500 perf benchmark page: virtualization DOM cap & ARIA semantics", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto("/?page=perf-benchmark");
    await page.waitForSelector(".ut-root .ut-body .ut-row");

    const summary = await page.evaluate(() => {
      const root = document.querySelector(".ut-root");
      const rows = [...document.querySelectorAll(".ut-body .ut-row")];
      return {
        rowCount: Number(root?.getAttribute("aria-rowcount") ?? 0),
        colCount: Number(root?.getAttribute("aria-colcount") ?? 0),
        renderedRows: rows.length,
      };
    });

    expect(summary.rowCount).toBeGreaterThan(1000);
    expect(summary.colCount).toBeGreaterThanOrEqual(10);
    expect(summary.renderedRows).toBeGreaterThan(0);
    expect(summary.renderedRows).toBeLessThan(60);
    expect(pageErrors).toEqual([]);
  });

  test("3-zone merged spans page: 0px alignment & click interaction", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto("/?page=span-merge");
    await page.waitForSelector(".ut-span-cell");
    await page.waitForSelector(".ut-body .ut-row[data-row-index='0']");

    const spanCheck = await page.evaluate(() => {
      const rect = (el: Element | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right) };
      };
      const root = document.querySelector(".ut-root");
      if (!root) return null;
      const r0 = [...root.querySelectorAll<HTMLElement>(".ut-body .ut-row")].find(
        (e) => e.dataset.rowIndex === "0",
      );
      const fixedL = rect(r0?.querySelector(".ut-row-fixed-left") ?? null);
      const fixedR = rect(r0?.querySelector(".ut-row-fixed-right") ?? null);
      const zoneL = rect(root.querySelector(".ut-span-zone--left"));
      const zoneR = rect(root.querySelector(".ut-span-zone--right"));
      const spans = [...root.querySelectorAll<HTMLElement>(".ut-span-cell")];
      return {
        fixedL,
        fixedR,
        zoneL,
        zoneR,
        spanCount: spans.length,
        hasAriaColIndex: spans.every((s) => s.getAttribute("aria-colindex") !== null),
      };
    });

    expect(spanCheck).not.toBeNull();
    expect(spanCheck!.spanCount).toBeGreaterThan(0);
    expect(spanCheck!.hasAriaColIndex).toBe(true);
    expect(spanCheck!.fixedL).not.toBeNull();
    expect(spanCheck!.zoneL).not.toBeNull();
    expect(spanCheck!.fixedL!.w).toBeGreaterThan(0);
    expect(spanCheck!.zoneL!.w).toBeGreaterThan(0);
    expect(Math.abs(spanCheck!.fixedL!.right - spanCheck!.zoneL!.right)).toBeLessThanOrEqual(1);
    if (spanCheck!.fixedR && spanCheck!.fixedR.w > 0) {
      expect(spanCheck!.zoneR).not.toBeNull();
      expect(spanCheck!.zoneR!.w).toBeGreaterThan(0);
      expect(Math.abs(spanCheck!.fixedR.x - spanCheck!.zoneR!.x)).toBeLessThanOrEqual(1);
    }

    const firstCenterSpan = page.locator(".ut-root .ut-span-zone--center .ut-span-cell").first();
    const box = await firstCenterSpan.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(40);
    expect(box!.height).toBeGreaterThan(100);
    await firstCenterSpan.click();
    await expect(firstCenterSpan).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("multi-level grouped header page: 0px header/body column alignment", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto("/?page=multi-header");
    await page.waitForSelector(".ut-header-cell");
    await page.waitForSelector(".ut-body .ut-row[data-row-index='0']");

    const headerDiffs = await page.evaluate(() => {
      const r0 = [...document.querySelectorAll<HTMLElement>(".ut-body .ut-row")].find(
        (e) => e.dataset.rowIndex === "0",
      );
      const hCells = [...document.querySelectorAll<HTMLElement>(".ut-header-cell")];
      return hCells
        .map((h) => {
          const colId = h.dataset.colId;
          const bodyCell = r0
            ? [...r0.querySelectorAll<HTMLElement>(".ut-cell")].find((c) => c.dataset.colId === colId)
            : null;
          if (!bodyCell) return null;
          const hr = h.getBoundingClientRect();
          const br = bodyCell.getBoundingClientRect();
          return {
            colId,
            dx: Math.abs(Math.round(hr.x) - Math.round(br.x)),
            dw: Math.abs(Math.round(hr.width) - Math.round(br.width)),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
    });

    expect(headerDiffs.length).toBeGreaterThan(0);
    expect(headerDiffs.every((d) => d.dx <= 1 && d.dw <= 1)).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test("pinned summary page: pinned top/bottom rows render without double border", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto("/?page=pinned-summary");
    await page.waitForSelector(".ut-pinned-top .ut-row");
    await page.waitForSelector(".ut-pinned-bottom .ut-row");

    const pinnedBorders = await page.evaluate(() => {
      const topLast = document.querySelector(".ut-pinned-top > .ut-row:last-child");
      const bottomLast = document.querySelector(".ut-pinned-bottom > .ut-row:last-child");
      return {
        topLastBb: topLast ? getComputedStyle(topLast).borderBottomWidth : null,
        bottomLastBb: bottomLast ? getComputedStyle(bottomLast).borderBottomWidth : null,
      };
    });

    expect(pinnedBorders.topLastBb).toBe("0px");
    expect(pinnedBorders.bottomLastBb).toBe("0px");
    expect(pageErrors).toEqual([]);
  });

  test("vue playground: mounts Vue 3 UTable demo without runtime errors", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto("/vue-demo.html");
    await page.waitForSelector(".ut-root .ut-body .ut-row");

    const rowCount = await page.locator(".ut-body .ut-row").count();
    expect(rowCount).toBeGreaterThan(0);
    expect(pageErrors).toEqual([]);
  });
});
