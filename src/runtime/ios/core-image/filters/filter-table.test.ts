import { expect, test } from "vite-plus/test";
import { colorOutputs } from "../effects/color";
import { compositeOutputs } from "../effects/composite";
import { generatorOutputs } from "../effects/generators";
import { imageOutputs } from "../effects/stylize";
import { tableOutputs } from "../effects/tables";
import { FILTERS, INPUT_CLASSES } from "./table";
import entries from "./filter-table.json";

test("every filter with an entry has an implementation, and the other way around", () => {
  const outputs = [colorOutputs, compositeOutputs, generatorOutputs, imageOutputs, tableOutputs];
  const names = outputs.flatMap((table) => Object.keys(table)).toSorted();
  expect(Object.keys(entries).toSorted()).toEqual(names);
  expect([...FILTERS.keys()]).toEqual(names);
});

test("an implementation reads only the inputs its filter lists", () => {
  for (const [name, { inputs, output }] of FILTERS) {
    const listed = new Set(Object.keys(inputs));
    const read =
      <Value>(kind: string, value: Value) =>
      (key: string): Value => {
        expect(listed.has(key), `${name} ${key}`).toBe(true);
        expect(inputs[key]?.kind, `${name} ${key}`).toBe(kind);
        return value;
      };
    const extent = { left: 0, bottom: 0, right: 1, top: 1 };
    const pixel = {
      extent,
      render: () => ({ area: extent, width: 1, height: 1, data: new Float32Array(4) }),
    };
    output({
      image: read("image", pixel),
      number: read("number", 1),
      vector: read("vector", [0, 0, 1, 1]),
      color: read("color", [0, 0, 0, 1] as const),
      transform: read("transform", [1, 0, 0, 1, 0, 0] as const),
      bytes: read("data", new Uint8Array()),
      text: read("text", "M"),
    });
    for (const { kind } of Object.values(inputs)) expect(INPUT_CLASSES[kind]).toBeDefined();
  }
});
