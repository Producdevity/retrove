import { expect, test } from "vite-plus/test";
import { eventPosition, failurePosition, positionAt } from "./positions";

const SOURCE = `<?xml version="1.0"?>\n<list>\n  <item id="1"/>\n  <!-- note -->\n</list>\n`;

test("the parser stands behind the token of the last event", () => {
  expect(eventPosition(SOURCE, [])).toEqual({ line: 1, column: 1 });
  expect(eventPosition(SOURCE, ["start"])).toEqual({ line: 2, column: 7 });
  expect(eventPosition(SOURCE, ["start", "text", "start"])).toEqual({ line: 3, column: 17 });
  const events = ["start", "text", "start", "end", "text", "comment", "text", "end"] as const;
  expect(eventPosition(SOURCE, events)).toEqual({ line: 5, column: 8 });
});
test("offsets count lines and columns from one", () => {
  expect(positionAt("ab\ncd", 4)).toEqual({ line: 2, column: 2 });
});
test("a browser's parser error names the position", () => {
  expect(failurePosition("error on line 3 at column 9: mismatched tag")).toEqual({
    line: 3,
    column: 9,
  });
  expect(failurePosition("XML Parsing Error\nLine Number 4, Column 12:")).toEqual({
    line: 4,
    column: 12,
  });
  expect(failurePosition("no position")).toBeUndefined();
});
