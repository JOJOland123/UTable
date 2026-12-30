// @vitest-environment happy-dom
import { it, afterEach, expect } from "vitest";
import { createGrid } from "../src";
import { ValidationModel } from "../src/core/ValidationModel";

function withResolvers<T>() {
  let resolve!: (v: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tree = { childrenField: "children", defaultExpandAll: true };
let active: ReturnType<typeof createGrid>[] = [];
afterEach(() => {
  for (const g of active) g.destroy();
  active = [];
  document.body.innerHTML = "";
});

function init(data: unknown[], opts: Record<string, unknown> = {}, fields = ["name", "id"]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const g = createGrid(host, {
    rowKey: "id",
    height: 260,
    columns: fields.map((field) => ({
      field,
      title: field,
      width: 130,
      filter: field === "name",
    })),
    data,
    tree,
    rangeSelection: true,
    clipboard: true,
    undoRedo: true,
    ...opts,
  } as Parameters<typeof createGrid>[1]);
  active.push(g);
  function paste(text: string, r = 0, c = fields[0]!) {
    g.setSelectedRange({ startRow: r, endRow: r, startColId: c, endColId: c });
    (host.querySelector(".ut-root") as HTMLElement).focus();
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: { getData: (t: string) => (t === "text/plain" ? text : "") },
    });
    document.dispatchEvent(event);
  }
  return { g, paste };
}

function initOrig(
  data: unknown[],
  opts: Record<string, unknown> = {},
  fields = ["name", "id", "children"],
) {
  return init(
    data,
    {
      clipboard: {
        enabled: true,
        allowPaste: true,
        parseCellValue: ({ colId, text }: { colId: string; text: string }) =>
          colId === "name" ? text : JSON.parse(text),
      },
      ...opts,
    },
    fields,
  );
}

const branch = () => [{ id: 1, name: "A", children: [{ id: 2, name: "B" }] }];

function capture(field = "id") {
  let last: {
    row: Record<string, unknown>;
    setValue: (f: string, v: unknown) => void;
    setValues: (p: Record<string, unknown>) => void;
  } | undefined;
  function put(_el: HTMLElement, p: Record<string, unknown>) {
    if ((p.row as Record<string, unknown>).id === 1) {
      last = p as typeof last;
    }
  }
  return {
    columns: [
      { field, width: 150, cellRenderer: { mount: put, update: put } },
      { field: "name", filter: true, width: 150 },
    ],
    params: () => last!,
  };
}

const tick = () => new Promise((done) => setTimeout(done, 0));

// ===== Recheck 24 cases (R01–R12) =====
for (const method of ["setValue", "setValues"] as const)
  it("R01 filtered " + method, () => {
    const field = "children.0.code",
      c = capture(field);
    const { g } = init(
      [
        {
          id: 1,
          name: "A",
          children: [
            { id: 2, name: "hidden", code: "xA" },
            { id: 3, name: "match", code: "xB" },
          ],
        },
      ],
      { columns: c.columns },
    );
    g.setFilter("name", { type: "text", text: "match" });
    const p = c.params();
    expect((p.row.children as Array<Record<string, unknown>>)[0]!.id).toBe(3);
    if (method === "setValue") p.setValue(field, "z");
    else p.setValues({ [field]: "z" });
    expect(
      ((g.getData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>).map(
        (r) => r.code,
      ),
    ).toEqual(["xA", "z"]);
  });

for (const action of ["revertParent", "revertAll", "undo"] as const)
  it("R02 shifted child " + action, () => {
    const { g, paste } = init(
      [
        {
          id: 1,
          children: [
            { id: 2, name: "B" },
            { id: 3, name: "C" },
            { id: 4, name: "D" },
          ],
        },
      ],
      {},
      ["children.1.name"],
    );
    paste("new");
    expect(
      ((g.getData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>)[1]!
        .name,
    ).toBe("new");
    g.applyTransaction({ remove: [2] });
    if (action === "undo") g.undo();
    else g.revertData(action === "revertAll" ? undefined : [1]);
    expect((g.getData()[0] as Record<string, unknown>).children).toEqual([
      { id: 3, name: "C" },
      { id: 4, name: "D" },
    ]);
  });

for (const method of ["setValue", "setValues", "replaceActive", "undo"] as const)
  it("R03 replace data on " + method, async () => {
    const c = capture();
    const { g, paste } = init(
      [{ id: 1, name: "A" }],
      {
        tree: undefined,
        columns: c.columns,
        search: true,
        rowSchema: (r: Record<string, unknown>) => (r.name === "A" ? { name: "bad" } : null),
      },
      ["id", "name"],
    );
    const id = method === "undo" ? 1 : 4;
    if (method === "undo") paste("4");
    await g.validate();
    const fresh = [{ id, name: "fresh" }];
    g.on("validation-change", (e) => {
      if (e.errors.has(id)) g.setData(fresh);
    });
    const p = c.params();
    if (method === "setValue") p.setValue("id", 4);
    if (method === "setValues") p.setValues({ id: 4 });
    if (method === "replaceActive") {
      g.find("1");
      g.replaceActive("4");
    }
    if (method === "undo") g.undo();
    expect(g.getData()).toEqual(fresh);
    const before = g.getRecordset().updateRecords;
    const replayed = g.undo();
    expect([before, replayed, (g.getData()[0] as Record<string, unknown>).id]).toEqual([
      [],
      false,
      id,
    ]);
  });

it("R04 mixed root and child keys", () => {
  const { g } = init(
    [...branch(), { id: 3, name: "C" }, { id: 12, name: "D" }],
    { tree: { ...tree, defaultExpandAll: false }, search: true },
    ["children.0.id", "id"],
  );
  expect(g.find("2").total).toBe(2);
  g.replaceAll("3");
  const [parent, root] = g.getData() as Array<Record<string, unknown>>;
  expect((parent!.children as Array<Record<string, unknown>>)[0]!.id).not.toBe(root!.id);
});

it("R05 overlapping validations", async () => {
  const p = withResolvers<Record<string, string> | null>(),
    q = withResolvers<Record<string, string> | null>();
  let calls = 0;
  const { g } = init([{ id: 1, name: "bad" }], {
    tree: undefined,
    rowSchema: () => (++calls === 1 ? p.promise : q.promise),
  });
  const first = g.validate([1]),
    second = g.validate([1]);
  p.resolve({ name: "bad" });
  await tick();
  q.resolve({ name: "bad" });
  const results = await Promise.all([first, second]);
  expect(results.map((r) => r?.has(1))).toEqual([true, true]);
});

for (const kind of ["checked", "offpage", "transaction", "revert"] as const)
  it("R06 mutation " + kind, async () => {
    const p = withResolvers<Record<string, string> | null>();
    const { g } = init(
      [
        { id: 1, name: "ok" },
        { id: 2, name: kind === "revert" ? "bad" : "ok" },
      ],
      {
        tree: undefined,
        pagination: kind === "checked" ? undefined : { mode: "client", pageSize: 1 },
        rowSchema: (r: Record<string, unknown>) =>
          r.name === "bad" ? { name: "bad" } : r.id === 2 ? p.promise : null,
      },
    );
    if (kind === "revert") g.updateRow(2, { name: "ok" });
    const activeV = g.validate();
    const id = kind === "checked" ? 1 : 2;
    if (kind === "transaction") g.applyTransaction({ update: [{ id, name: "bad" }] });
    else if (kind === "revert") g.revertData();
    else g.updateRow(id, { name: "bad" });
    p.resolve(null);
    const result = await activeV;
    expect((await g.validate())?.has(id)).toBe(true);
    expect(result?.has(id)).toBe(true);
  });

it("R07 caught validation failure leaves no unhandled rejection", async () => {
  const { g } = init([{ id: 1 }], {
    tree: undefined,
    rowSchema: async () => {
      throw Error("initial failed");
    },
  });
  await expect(g.validate()).rejects.toThrow("initial failed");
  await tick();
});

it("R07 failed recheck cannot pass", async () => {
  const p = withResolvers<Record<string, string> | null>(),
    q = withResolvers<Record<string, string> | null>();
  const { g } = init([{ id: 1, name: "bad" }], {
    tree: undefined,
    rowSchema: (r: Record<string, unknown>) => (r.id === 1 ? p.promise : q.promise),
  });
  const activeV = g.validate();
  g.updateRow(1, { id: 4 });
  p.resolve({ name: "bad" });
  await tick();
  q.reject(new Error("followup failed"));
  await expect(activeV).rejects.toThrow("followup failed");
});

it("R08 stale error after reverting children", async () => {
  const { g } = init(branch(), {
    rowSchema: (r: Record<string, unknown>) => (r.name === "bad" ? { name: "bad" } : null),
  });
  g.updateRow(1, { children: [{ id: 2, name: "bad" }] });
  await g.validate();
  expect(g.getValidationErrors().has(2)).toBe(true);
  g.revertData();
  await tick();
  expect(g.getData()).toEqual(branch());
  expect(g.getValidationErrors().has(2)).toBe(false);
});

it("R08 revert during validation", async () => {
  const p = withResolvers<Record<string, string> | null>();
  const { g } = init(branch(), {
    rowSchema: (r: Record<string, unknown>) =>
      r.id === 1 ? null : r.name === "B" ? { name: "bad" } : p.promise,
  });
  g.updateRow(1, { children: [{ id: 2, name: "ok" }] });
  const activeV = g.validate();
  g.revertData();
  p.resolve(null);
  const result = await activeV;
  expect((await g.validate())?.has(2)).toBe(true);
  expect(result?.has(2)).toBe(true);
});

const good = () => [
  { id: 1, name: "good" },
  { id: 2, name: "good" },
];

it("R09 transaction disables selection", () => {
  const { g } = init(good(), {
    tree: undefined,
    selection: { checkable: (r: Record<string, unknown>) => r.name === "good" },
  });
  g.toggleRowSelection(1, true);
  g.setRadioRowKey(1);
  const boxes: number[] = [],
    radios: Array<string | number | null> = [];
  g.on("checkbox-change", (e) => boxes.push(e.state.selectedCount));
  g.on("radio-change", (e) => radios.push(e.rowKey));
  g.applyTransaction({ update: [{ id: 1, name: "bad" }] });
  expect([g.getSelectedCount(), g.getRadioRowKey(), boxes, radios]).toEqual([
    0,
    null,
    [0],
    [null],
  ]);
});

for (const excluded of [false, true])
  it("R10 filter zero, exclusion " + excluded, () => {
    const { g } = init(good(), {
      tree: undefined,
      selection: excluded ? {} : { checkable: () => true },
    });
    g.toggleAllSelection(true);
    if (excluded) g.toggleRowSelection(2, false);
    g.setFilter("name", { type: "text", text: "none" });
    g.clearFilters();
    expect(g.getSelectedRowKeys()).toEqual(excluded ? [1] : [1, 2]);
  });

function replaceCalls(n: number) {
  let calls = 0;
  const rows = Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    name: "tx",
    children: [{ id: i + 1000, name: "tx" }],
  }));
  const { g } = init(
    rows,
    {
      tree: { ...tree, defaultExpandAll: false },
      getRowKey: (r: Record<string, unknown>) => {
        calls++;
        return r.id as number;
      },
      search: true,
    },
    ["children.0.name"],
  );
  g.find("tx");
  calls = 0;
  expect(g.replaceAll("z")).toBe(n);
  return calls;
}

it("R11 replace work", () => {
  const a = replaceCalls(100);
  expect(replaceCalls(200)).toBeLessThan(3 * a);
});

function mapCalls(n: number, filtered: boolean) {
  let calls = 0;
  const kids = Array.from({ length: n }, (_, i) => ({
    id: i + 2,
    name: "match",
    code: "x",
  }));
  kids.unshift({ id: 10000, name: "hidden", code: "x" });
  const fields = Array.from({ length: n }, (_, i) => "children." + i + ".code");
  const { g, paste } = init(
    [{ id: 1, name: "parent", children: kids }],
    {
      getRowKey: (r: Record<string, unknown>) => {
        calls++;
        return r.id as number;
      },
      clipboard: true,
    },
    [...fields, "name"],
  );
  if (filtered) g.setFilter("name", { type: "text", text: "match" });
  calls = 0;
  paste(fields.map(() => "x").join("\t"));
  return calls;
}

it("R12 path lookup work", () => {
  const a = mapCalls(80, true);
  expect(mapCalls(160, true)).toBeLessThan(3 * a);
});

// ===== Original 14 cases (A–N) =====
it("A validation listener must not transfer undo to replacement data", async () => {
  const { g, paste } = initOrig(
    [{ id: 1, name: "A" }],
    {
      tree: undefined,
      rowSchema: (r: Record<string, unknown>) => (r.name === "A" ? { name: "bad" } : null),
    },
    ["id", "name"],
  );
  await g.validate();
  g.on("validation-change", (e) => {
    if (e.errors.has(4)) g.setData([{ id: 4, name: "new source" }]);
  });
  paste("4");
  expect((g.getData()[0] as Record<string, unknown>).name).toBe("new source");
  expect([
    g.getRecordset().updateRecords.length,
    g.undo(),
    (g.getData()[0] as Record<string, unknown>).id,
  ]).toEqual([0, false, 4]);
});

it("B validate must not pass invalid data after rekey", async () => {
  const p = withResolvers<Record<string, string> | null>(),
    q = withResolvers<Record<string, string> | null>();
  const { g } = initOrig([{ id: 1, name: "bad" }], {
    tree: undefined,
    rowSchema: (r: Record<string, unknown>) => (r.id === 1 ? p.promise : q.promise),
  });
  const validation = g.validate();
  g.updateRow(1, { id: 4 });
  p.resolve({ name: "bad" });
  await tick();
  q.resolve({ name: "bad" });
  const result = await validation;
  await tick();
  expect([...g.getValidationErrors().keys()]).toEqual([4]);
  expect(result?.has(4)).toBe(true);
});

it("C nested revert", () => {
  const { g, paste } = initOrig(branch(), { clipboard: true }, ["children.0.name"]);
  paste("new");
  expect(
    ((g.getData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>)[0]!
      .name,
  ).toBe("new");
  g.revertData();
  expect(g.getRecordset().updateRecords).toHaveLength(0);
  expect(g.getData()).toEqual(branch());
});

it("D move and revert order", () => {
  const { g } = initOrig([...branch(), { id: 3, children: [] }]);
  g.updateRow(2, { name: "edit" });
  g.applyTransaction({
    update: [
      { id: 1, children: [] },
      { id: 3, children: [{ id: 2, name: "edit" }] },
    ],
  });
  expect(
    ((g.getData()[1] as Record<string, unknown>).children as Array<Record<string, unknown>>)[0]!
      .name,
  ).toBe("edit");
  g.revertData([1, 3, 2]);
  expect(g.getRecordset().updateRecords).toHaveLength(0);
  expect(g.getData()[0]).toEqual(branch()[0]);
});

it("E nested key conflict", () => {
  const rows = [...branch(), { id: 3, name: "C" }];
  const { g } = initOrig(rows, { search: true }, ["children.0.id"]);
  g.find("2");
  const n = g.replaceAll("3");
  expect([
    n,
    ((g.getData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>)[0]!.id,
    g.getHistoryState().dirtyCount,
  ]).toEqual([0, 2, 0]);
});

it("F move then update leaf", () => {
  const node = () => ({ id: 3, children: [{ id: 4, name: "old" }] });
  const { g } = initOrig([
    { id: 1, children: [node()] },
    { id: 2, children: [] },
  ]);
  g.applyTransaction({
    update: [
      { id: 2, children: [node()] },
      { id: 1, children: [] },
      { id: 4, name: "new" },
    ],
  });
  expect(
    (
      ((g.getData()[1] as Record<string, unknown>).children as Array<Record<string, unknown>>)[0]!
        .children as Array<Record<string, unknown>>
    )[0]!.name,
  ).toBe("new");
});

it("G page 2 filtered", () => {
  const { g } = initOrig(
    [
      {
        id: 1,
        name: "A",
        children: [
          { id: 2, name: "BB" },
          { id: 3, name: "hidden" },
        ],
      },
    ],
    { pagination: { mode: "client", pageSize: 1 } },
  );
  g.setFilter("name", { type: "text", text: "BB" });
  g.setPagination({ currentPage: 2 });
  g.updateRow(2, { name: "BB2" });
  expect(
    ((g.getData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>)[0]!
      .name,
  ).toBe("BB2");
  expect(
    (
      (g.getDisplayData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>
    )[0]!.name,
  ).toBe("BB2");
});

it("H retained child error", async () => {
  const { g } = initOrig(branch(), {
    rowSchema: (r: Record<string, unknown>) => (r.name === "B" ? { name: "bad" } : null),
  });
  await g.validate();
  expect(g.getValidationErrors().has(2)).toBe(true);
  g.updateRow(1, { children: [{ id: 2, name: "good" }] });
  await tick();
  expect(g.getValidationErrors().has(2)).toBe(false);
});

it("I clear selection on lock", () => {
  const { g } = initOrig(
    [
      { id: 1, name: "good" },
      { id: 2, name: "good" },
    ],
    { tree: undefined, selection: { checkable: (r: Record<string, unknown>) => r.name === "good" } },
  );
  g.toggleRowSelection(1, true);
  g.setRadioRowKey(1);
  const changes: number[] = [];
  g.on("checkbox-change", (e) => changes.push(e.state.selectedCount));
  g.updateRow(1, { id: 3, name: "bad" });
  expect([g.getSelectedCount(), g.getRadioRowKey(), changes]).toEqual([0, null, [0]]);
});

it("J validation snapshot work", async () => {
  const n = 200;
  const rows = Array.from({ length: n }, (_, i) => ({ id: i, name: "bad" }));
  const { g, paste } = initOrig(
    rows,
    {
      tree: undefined,
      rowSchema: (r: Record<string, unknown>) => (r.name === "bad" ? { name: "bad" } : null),
    },
    ["name"],
  );
  await g.validate();
  let entries = 0;
  g.on("validation-change", (e) => {
    entries += e.errors.size;
  });
  paste(rows.map(() => "good").join("\n"));
  await tick();
  expect(g.getValidationErrors().size).toBe(0);
  expect(entries).toBeLessThanOrEqual(n * 5);
});

it("K filtered batch work", () => {
  const n = 200;
  const kids = Array.from({ length: n }, (_, i) => ({
    id: i + 2,
    name: "find-" + i,
  }));
  kids.push({ id: 10000, name: "hidden" });
  const { g, paste } = initOrig([{ id: 1, name: "parent", children: kids }]);
  g.setFilter("name", { type: "text", text: "find" });
  const origSlice = Array.prototype.slice;
  let copies = 0;
  try {
    Array.prototype.slice = function (...args: unknown[]) {
      if (this.length === n && (this[0] as Record<string, unknown> | undefined)?.id === 2) {
        copies += n;
      }
      return origSlice.apply(this, args as [number?, number?]);
    };
    paste(Array.from({ length: n }, (_, i) => "find-edit-" + i).join("\n"), 1);
  } finally {
    Array.prototype.slice = origSlice;
  }
  expect(
    (
      (g.getDisplayData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>
    )[n - 1]!.name,
  ).toBe("find-edit-199");
  expect(copies).toBeLessThanOrEqual(n * 5);
});

it("L rekey revert work", () => {
  const n = 100;
  let calls = 0;
  const rows = Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    name: "r",
    children: [{ id: i + 1000, name: "old" }],
  }));
  const { g, paste } = initOrig(
    rows,
    {
      tree: { childrenField: "children", defaultExpandAll: false },
      getRowKey: (r: Record<string, unknown>) => {
        calls++;
        return r.id as number;
      },
    },
    ["id", "children"],
  );
  paste(
    rows
      .map(
        (_r, i) => 5000 + i + "\t" + JSON.stringify([{ id: 1000 + i, name: "new" }]),
      )
      .join("\n"),
  );
  expect((g.getData()[0] as Record<string, unknown>).id).toBe(5000);
  calls = 0;
  g.revertData();
  expect(g.getData()).toEqual(rows);
  expect(calls).toBeLessThan(n * 50);
});

it("M no validator version memory", () => {
  const orig = ValidationModel.prototype.clear;
  let model: { rowVersions: Map<unknown, unknown> } | undefined;
  ValidationModel.prototype.clear = function (...args: Parameters<typeof orig>) {
    model = this as unknown as typeof model;
    return orig.apply(this, args);
  };
  try {
    const { g } = initOrig([], { tree: undefined });
    for (let i = 0; i < 3; i++) {
      const rows = Array.from({ length: 500 }, (_, j) => ({
        id: 500 * i + j,
        name: "ok",
      }));
      g.applyTransaction({ add: rows });
      g.applyTransaction({ remove: rows.map((r) => r.id) });
    }
    expect(g.getData().length).toBe(0);
    expect(model!.rowVersions.size).toBe(0);
  } finally {
    ValidationModel.prototype.clear = orig;
  }
});

it("N filtered path hidden sibling", () => {
  const { g } = initOrig(
    [
      {
        id: 1,
        name: "A",
        children: [
          { id: 2, name: "hidden", code: "xA" },
          { id: 3, name: "match", code: "xB" },
        ],
      },
    ],
    { search: true },
    ["children.0.code", "name"],
  );
  g.setFilter("name", { type: "text", text: "match" });
  expect(
    (
      (g.getDisplayData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>
    )[0]!.id,
  ).toBe(3);
  g.find("x");
  expect(g.replaceActive("z")).toBe(true);
  const after = (
    (g.getData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>
  ).map((r) => r.code);
  expect(g.undo()).toBe(true);
  expect([
    after,
    (
      (g.getData()[0] as Record<string, unknown>).children as Array<Record<string, unknown>>
    ).map((r) => r.code),
  ]).toEqual([
    ["xA", "zB"],
    ["xA", "xB"],
  ]);
});
