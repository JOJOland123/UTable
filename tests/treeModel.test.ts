import { describe, expect, it } from "vitest";
import { TreeModel } from "../src/core";

interface DemoTreeNode {
  id: string;
  name: string;
  children?: DemoTreeNode[];
}

function buildSampleTree(): DemoTreeNode[] {
  return [
    {
      id: "g1",
      name: "B集团",
      children: [
        {
          id: "d1",
          name: "华南分部",
          children: [
            { id: "i1", name: "子单A" },
            { id: "i2", name: "子单B" },
          ],
        },
        { id: "d2", name: "华东分部" },
      ],
    },
    {
      id: "g2",
      name: "A集团",
      children: [{ id: "d3", name: "华北分部" }],
    },
  ];
}

describe("TreeModel", () => {
  it("flattens tree respecting defaultExpandedKeys and tracks meta & descendants", () => {
    const model = new TreeModel<DemoTreeNode>();
    const roots = buildSampleTree();
    model.init(roots, (r) => r.id, {
      childrenField: "children",
      defaultExpandedKeys: ["g1"],
    });

    const res = model.rebuild(roots, (r) => r.id);
    expect(res.allNodes.map((n) => n.id)).toEqual(["g1", "d1", "i1", "i2", "d2", "g2", "d3"]);
    expect(res.displayRows.map((n) => n.id)).toEqual(["g1", "d1", "d2", "g2"]);
    expect(model.getMeta("d1")).toEqual({
      level: 1,
      parentKey: "g1",
      hasChildren: true,
      isExpanded: false,
      childCount: 2,
    });
    expect(model.getDescendantKeys("g1")).toEqual(["d1", "i1", "i2", "d2"]);
  });

  it("supports toggle, expandAll, collapseAll and sibling sorting", () => {
    const model = new TreeModel<DemoTreeNode>();
    const roots = buildSampleTree();
    model.init(roots, (r) => r.id, { defaultExpandAll: false });

    expect(model.rebuild(roots, (r) => r.id).displayRows.map((n) => n.id)).toEqual(["g1", "g2"]);

    expect(model.toggle("g2", true)).toBe(true);
    expect(model.rebuild(roots, (r) => r.id).displayRows.map((n) => n.id)).toEqual([
      "g1",
      "g2",
      "d3",
    ]);

    expect(model.expandAll()).toBe(true);
    const sorted = model.rebuild(roots, (r) => r.id, (a, b) => a.name.localeCompare(b.name, "zh-CN"));
    expect(sorted.displayRows.map((n) => n.id)).toEqual(["g2", "d3", "g1", "d2", "d1", "i1", "i2"]);

    expect(model.collapseAll()).toBe(true);
    expect(model.getExpandedKeys()).toEqual([]);
  });

  it("applies defaultExpandAll once on first non-empty rebuild after empty async init without overriding manual collapse", () => {
    const model = new TreeModel<DemoTreeNode>();
    model.init([], (r) => r.id, { defaultExpandAll: true });
    expect(model.rebuild([], (r) => r.id).displayRows).toEqual([]);

    const roots = buildSampleTree();
    const firstLoaded = model.rebuild(roots, (r) => r.id);
    expect(firstLoaded.displayRows.map((n) => n.id)).toEqual([
      "g1",
      "d1",
      "i1",
      "i2",
      "d2",
      "g2",
      "d3",
    ]);

    expect(model.collapseAll()).toBe(true);
    const afterCollapse = model.rebuild(roots, (r) => r.id);
    expect(afterCollapse.displayRows.map((n) => n.id)).toEqual(["g1", "g2"]);
  });
});
