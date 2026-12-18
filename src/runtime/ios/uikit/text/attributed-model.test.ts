import { describe, expect, it } from "vite-plus/test";
import { AttributedText } from "./attributed-model";

const make = (text: string, ...attributes: [string, number][]) => {
  const model = new AttributedText({ retain: (pointer) => pointer });
  model.assign(text, new Map(attributes));
  return model;
};
const runs = (model: AttributedText) =>
  model.runs.map((run) => [run.length, Object.fromEntries(run.attributes)]);

describe("AttributedText", () => {
  it("splits runs for added attributes and merges them back when removed", () => {
    const model = make("hello world");
    model.add(6, 5, new Map([["bold", 1]]));
    expect(runs(model)).toEqual([
      [6, {}],
      [5, { bold: 1 }],
    ]);
    model.remove(6, 5, "bold");
    expect(runs(model)).toEqual([[11, {}]]);
    expect(model.takeDropped()).toEqual([1]);
  });
  it("reports the effective range of one attribute across other changes", () => {
    const model = make("abcdef", ["color", 7]);
    model.add(2, 2, new Map([["font", 9]]));
    expect(model.effectiveFor(0, "color")).toEqual({ value: 7, start: 0, end: 6 });
    expect(model.effectiveFor(3, "font")).toEqual({ value: 9, start: 2, end: 4 });
    expect(model.at(0)).toMatchObject({ start: 0, length: 2 });
  });
  it("lets replaced text inherit the attributes where it lands", () => {
    const model = make("ab", ["color", 1]);
    model.add(1, 1, new Map([["color", 2]]));
    model.replace(1, 1, "XYZ");
    expect(model.text).toBe("aXYZ");
    expect(runs(model)).toEqual([
      [1, { color: 1 }],
      [3, { color: 2 }],
    ]);
    model.replace(0, 4, "");
    expect(model.runs).toEqual([]);
  });
  it("inserts another attributed text with its own runs", () => {
    const model = make("ac");
    const source = make("B", ["font", 5]);
    model.replace(1, 0, "B", source);
    expect(model.text).toBe("aBc");
    expect(runs(model)).toEqual([
      [1, {}],
      [1, { font: 5 }],
      [1, {}],
    ]);
  });
  it("copies a range and compares by text and attributes", () => {
    const model = make("abcd");
    model.add(1, 2, new Map([["font", 3]]));
    const part = make("");
    model.copyInto(part, 1, 2);
    expect(part.text).toBe("bc");
    expect(part.equals(make("bc", ["font", 3]))).toBe(true);
    expect(part.equals(make("bc"))).toBe(false);
  });
});
