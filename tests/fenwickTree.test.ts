import { describe, expect, it } from "vitest";
import { FenwickTree } from "../src/core";

describe("FenwickTree", () => {
  it("builds O(N) initial heights and computes prefix sums & binary lifting", () => {
    const tree = new FenwickTree();
    tree.reset(5, 40);

    expect(tree.size).toBe(5);
    expect(tree.total()).toBe(200);
    expect(tree.get(0)).toBe(40);
    expect(tree.prefixSum(0)).toBe(0);
    expect(tree.prefixSum(3)).toBe(120);
    expect(tree.prefixSum(5)).toBe(200);

    expect(tree.findIndexByOffset(-10)).toBe(0);
    expect(tree.findIndexByOffset(0)).toBe(0);
    expect(tree.findIndexByOffset(39.9)).toBe(0);
    expect(tree.findIndexByOffset(40)).toBe(1);
    expect(tree.findIndexByOffset(119)).toBe(2);
    expect(tree.findIndexByOffset(160)).toBe(4);
    expect(tree.findIndexByOffset(999)).toBe(4);
  });

  it("handles empty tree safely", () => {
    const tree = new FenwickTree();
    tree.reset(0, 40);
    expect(tree.size).toBe(0);
    expect(tree.total()).toBe(0);
    expect(tree.prefixSum(10)).toBe(0);
    expect(tree.findIndexByOffset(100)).toBe(-1);
    expect(tree.update(0, 50)).toBe(0);
  });

  it("updates dynamic row heights, ignores < 0.5px jitter, and reconciles unmeasured rows", () => {
    const tree = new FenwickTree();
    tree.reset(4, 40);

    expect(tree.update(1, 40.3)).toBe(0);
    expect(tree.isMeasured(1)).toBe(true);
    expect(tree.total()).toBe(160);

    const delta = tree.update(1, 100);
    expect(delta).toBe(60);
    expect(tree.total()).toBe(220);
    expect(tree.prefixSum(1)).toBe(40);
    expect(tree.prefixSum(2)).toBe(140);
    expect(tree.findIndexByOffset(139)).toBe(1);
    expect(tree.findIndexByOffset(140)).toBe(2);

    tree.reconcileUnmeasured(55);
    expect(tree.get(1)).toBe(100);
    expect(tree.get(0)).toBe(55);
    expect(tree.get(2)).toBe(55);
    expect(tree.total()).toBe(55 * 3 + 100);
  });

  it("performs 50,000-row build, updates, and lookups within milliseconds", () => {
    const tree = new FenwickTree();
    const start = performance.now();
    tree.reset(50000, 40);
    for (let i = 0; i < 1000; i++) {
      tree.update(i * 47, 72);
    }
    let lastFound = 0;
    for (let i = 0; i < 1000; i++) {
      lastFound = tree.findIndexByOffset(i * 1500);
    }
    const elapsed = performance.now() - start;

    expect(lastFound).toBeGreaterThan(0);
    expect(tree.total()).toBe(50000 * 40 + 1000 * 32);
    expect(elapsed).toBeLessThan(200);
  });
});
