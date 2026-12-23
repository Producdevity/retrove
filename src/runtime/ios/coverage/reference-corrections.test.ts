import { readFile } from "node:fs/promises";
import { expect, test } from "vite-plus/test";
import { isRecord } from "../../../domain/validation";
import { parseReference } from "./api";
import { NOT_IN_REFERENCE } from "./reference-corrections";

async function rawFrameworks(): Promise<Map<string, string>> {
  const value: unknown = JSON.parse(
    await readFile(new URL("./ios-api.json", import.meta.url), "utf8"),
  );
  if (!isRecord(value) || !Array.isArray(value["frameworks"])) throw new Error("No frameworks");
  return new Map(
    value["frameworks"]
      .filter(isRecord)
      .map((entry) => [String(entry["name"]), JSON.stringify(entry)]),
  );
}

test("every correction names something the list has", async () => {
  const raw = await rawFrameworks();
  for (const [framework, wrong] of NOT_IN_REFERENCE)
    for (const item of wrong) {
      const [name = "", method] = item.split(" ");
      const text = raw.get(framework) ?? "";
      expect(text, item).toMatch(new RegExp(`[" ]${name}[" ]`, "u"));
      if (method) expect(text, item).toContain(method.slice(1));
    }
});

test("informal protocols and newer API are not expected of the runtime", () => {
  const { frameworks } = parseReference({
    ios: "7.1",
    frameworks: [
      {
        name: "UIKit",
        group: "Interface",
        classes: {
          UIResponder: { parent: "NSObject", instance: "cut: nextResponder", class: "cut:" },
          UIWindowSceneGeometryPreferencesMac: { parent: "NSObject", instance: "", class: "" },
        },
        functions: "",
        constants: "",
      },
    ],
  });
  expect([...(frameworks[0]?.classes ?? [])]).toEqual([
    ["UIResponder", { parent: "NSObject", instance: ["nextResponder"], class: ["cut:"] }],
  ]);
});
