import { describe, expect, it } from "vitest";
import { MAX_DOM_HEIGHT, VirtualEngine } from "../src/core";

describe("VirtualEngine", () => {
  it("computes Y visible range and anchor row accurately", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, 50, 10);

    expect(engine.getRowHeight(0)).toBe(50);
    expect(engine.getRowTop(1)).toBe(60);
    expect(engine.getVirtualHeight()).toBe(6000);

    const range = engine.computeYRange(630, 300, 2);
    expect(range.anchorRowIndex).toBe(10);
    expect(range.anchorOffset).toBe(30);
    expect(range.startIndex).toBe(8);
    expect(range.endIndex).toBe(17);
  });

  it("enforces high-water mark and returns anchor scrollDelta compensation", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, "auto");

    // 锚点行在第 5 行，第 2 行实测长高到 90（+50px），应返回 +50 的 scrollDelta
    const growAboveAnchor = engine.applyMeasuredHeight(2, 90, 5, true);
    expect(growAboveAnchor.delta).toBe(50);
    expect(growAboveAnchor.scrollDelta).toBe(50);

    // 横向滚回导致实测变矮到 50，高水位锁定下不应回缩
    const shrinkAttempt = engine.applyMeasuredHeight(2, 50, 5, true);
    expect(shrinkAttempt.delta).toBe(0);
    expect(engine.getRowHeight(2)).toBe(90);

    // 锚点行以下的行变化，不应补偿 scrollTop
    const growBelowAnchor = engine.applyMeasuredHeight(8, 100, 5, true);
    expect(growBelowAnchor.delta).toBe(60);
    expect(growBelowAnchor.scrollDelta).toBe(0);
  });

  it("allows height to shrink after invalidateRow or invalidateAllMeasured", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, "auto");

    engine.applyMeasuredHeight(3, 120, 0, true);
    expect(engine.getRowHeight(3)).toBe(120);

    // 未失效前受高水位保护不会回缩
    engine.applyMeasuredHeight(3, 60, 0, true);
    expect(engine.getRowHeight(3)).toBe(120);

    // 失效单行后允许回缩到新高度
    engine.invalidateRow(3);
    expect(engine.isRowMeasured(3)).toBe(false);
    const shrinkRes = engine.applyMeasuredHeight(3, 60, 0, true);
    expect(shrinkRes.delta).toBe(-60);
    expect(engine.getRowHeight(3)).toBe(60);

    // 全局失效后全部行可按新宽度重新测量
    engine.applyMeasuredHeight(4, 110, 0, true);
    engine.invalidateAllMeasured();
    expect(engine.isRowMeasured(3)).toBe(false);
    expect(engine.isRowMeasured(4)).toBe(false);
    engine.applyMeasuredHeight(4, 52, 0, true);
    expect(engine.getRowHeight(4)).toBe(52);
  });

  it("compresses virtual height above MAX_DOM_HEIGHT via linear scrollScale", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 300000 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, 50);

    expect(engine.getVirtualHeight()).toBe(15_000_000);
    expect(engine.getDomHeight()).toBe(MAX_DOM_HEIGHT);
    expect(engine.isScaled()).toBe(true);

    const viewportHeight = 600;
    const maxDomScroll = MAX_DOM_HEIGHT - viewportHeight;
    const bottomRange = engine.computeYRange(maxDomScroll, viewportHeight, 2);
    expect(bottomRange.endIndex).toBe(299999);

    const domYLast = engine.getRowDomY(299999, maxDomScroll, bottomRange.virtualScrollTop);
    expect(Math.round(domYLast + 50)).toBe(MAX_DOM_HEIGHT);

    const targetDomScroll = engine.virtualToDomScroll(engine.getRowTop(150000), viewportHeight);
    const mappedVirtual = engine.domScrollToVirtual(targetDomScroll, viewportHeight);
    expect(Math.abs(mappedVirtual - engine.getRowTop(150000))).toBeLessThan(1);
  });

  it("converges default height across unmeasured rows once initial sample rows are measured", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 10000 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, "auto");

    expect(engine.getVirtualHeight()).toBe(400_000);

    for (let i = 0; i < 4; i++) {
      const r = engine.applyMeasuredHeight(i, 110, 0, true);
      expect(r.converged).toBe(false);
    }

    const fifth = engine.applyMeasuredHeight(4, 110, 0, true);
    expect(fifth.converged).toBe(true);
    expect(engine.getRowHeight(9999)).toBe(110);
    expect(engine.getVirtualHeight()).toBe(1_100_000);

    // 增删改或排序调用 reset(..., true) 时应保留已收敛的默认均高，避免总高退回 40px
    const nextRows = Array.from({ length: 10001 }, (_, i) => ({ id: i + 1 }));
    engine.reset(nextRows, "auto", 0, true);
    expect(engine.getRowHeight(10000)).toBe(110);
    expect(engine.getVirtualHeight()).toBe(1_100_110);
  });

  it("computes unscaled direct Y range past MAX_DOM_HEIGHT with exact getRowLocalY", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 300000 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, 50);

    expect(engine.getVirtualHeight()).toBe(15_000_000);
    const viewportHeight = 600;
    const directRange = engine.computeYRangeDirect(12_000_025, viewportHeight, 2);
    expect(directRange.virtualScrollTop).toBe(12_000_025);
    expect(directRange.anchorRowIndex).toBe(240000);
    expect(directRange.anchorOffset).toBe(25);
    expect(directRange.startIndex).toBe(239998);
    expect(engine.getRowLocalY(240000, directRange.virtualScrollTop)).toBe(-25);

    // 超出最大可滚范围时应自动钳制到贴底位置
    const clampedBottom = engine.computeYRangeDirect(20_000_000, viewportHeight, 2);
    expect(clampedBottom.virtualScrollTop).toBe(15_000_000 - viewportHeight);
    expect(clampedBottom.endIndex).toBe(299999);
    expect(engine.getRowLocalY(299999, clampedBottom.virtualScrollTop)).toBe(viewportHeight - 50);
  });

  it("maps vertical logical offset back to row index via getRowIndexAtOffset", () => {
    const engine = new VirtualEngine<{ id: number }>();
    expect(engine.getRowIndexAtOffset(100)).toBe(-1);

    const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, 40, 10);
    // stride = 50: row 0 -> [0, 50), row 1 -> [50, 100), row 9 -> [450, 500)
    expect(engine.getRowIndexAtOffset(-20)).toBe(0);
    expect(engine.getRowIndexAtOffset(0)).toBe(0);
    expect(engine.getRowIndexAtOffset(49)).toBe(0);
    expect(engine.getRowIndexAtOffset(50)).toBe(1);
    expect(engine.getRowIndexAtOffset(9999)).toBe(9);
  });

  it("applies manual row height updates via setManualRowHeight", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, 50, 5);

    expect(engine.getVirtualHeight()).toBe(550);
    const delta = engine.setManualRowHeight(2, 92);
    expect(delta).toBe(42);
    expect(engine.getRowHeight(2)).toBe(92);
    expect(engine.getVirtualHeight()).toBe(592);
  });

  it("preserves per-row measured flags and default height across resetWithEntryHeights", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, "auto");
    for (let i = 0; i < 5; i++) {
      engine.applyMeasuredHeight(i, 96, 0, true);
    }
    expect(engine.getDefaultRowHeight()).toBe(96);

    const heights = new Float64Array([96, 96, 120, 96, 96, 96]);
    const measured = new Uint8Array([1, 1, 1, 1, 0, 0]);
    engine.resetWithEntryHeights(heights, true, 0, true, measured);

    expect(engine.isRowMeasured(0)).toBe(true);
    expect(engine.isRowMeasured(2)).toBe(true);
    expect(engine.isRowMeasured(4)).toBe(false);
    expect(engine.getRowHeight(2)).toBe(120);
    expect(engine.getDefaultRowHeight()).toBe(96);
  });

  it("preserves manually resized rows during invalidateAllMeasured(keepPredicate)", () => {
    const engine = new VirtualEngine<{ id: number }>();
    const rows = Array.from({ length: 6 }, (_, i) => ({ id: i + 1 }));
    engine.reset(rows, "auto");
    engine.applyMeasuredHeight(0, 88, 0, true);
    engine.setManualRowHeight(1, 180);
    engine.applyMeasuredHeight(2, 92, 0, true);

    engine.invalidateAllMeasured((idx) => idx === 1);

    expect(engine.isRowMeasured(0)).toBe(false);
    expect(engine.isRowMeasured(1)).toBe(true);
    expect(engine.getRowHeight(1)).toBe(180);
    expect(engine.isRowMeasured(2)).toBe(false);
  });
});
