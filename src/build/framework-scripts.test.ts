import { expect, test } from "vite-plus/test";
import { FrameworkScripts } from "./framework-scripts";

test("the scripts that only frameworks need are named after them", () => {
  const maps = "/src/maps/framework-maps.ts",
    imports: Readonly<Record<string, readonly string[]>> = {
      player: ["catalog", "colors"],
      catalog: [maps],
      [maps]: ["colors", "shapes"],
      shapes: ["lines"],
    },
    scripts = new FrameworkScripts();
  scripts.find(["player"], [maps], (id) => imports[id] ?? []);
  const file = (name: string, ...moduleIds: string[]) => scripts.fileName({ name, moduleIds });
  expect(file("framework-maps", maps)).toBe("assets/[name]-[hash].js");
  expect(file("shapes", "shapes", "lines")).toBe("assets/framework-[name]-[hash].js");
  expect(file("colors", "colors")).toBe("assets/[name]-[hash].js");
  expect(file("runtime", "\0rolldown/runtime.js")).toBe("assets/[name]-[hash].js");
  expect(file("empty")).toBe("assets/[name]-[hash].js");
});
