import { expect, test, vi } from "vite-plus/test";
import { failurePosition, XMLPositions } from "./positions";
import { newXMLRecord, recordPosition } from "./session";

const SOURCE = `<?xml version="1.0"?>\n<list>\n  <item id="1"/>\n  <!-- note -->\n</list>\n`;

test("the parser stands behind the token of the last event", () => {
  expect(new XMLPositions(SOURCE).after([])).toEqual({ line: 1, column: 1 });
  expect(new XMLPositions(SOURCE).after(["start"])).toEqual({ line: 2, column: 7 });
  expect(new XMLPositions(SOURCE).after(["start", "text", "start"])).toEqual({
    line: 3,
    column: 17,
  });
  const events = ["start", "text", "start", "end", "text", "comment", "text", "end"] as const;
  expect(new XMLPositions(SOURCE).after(events)).toEqual({ line: 5, column: 8 });
});
test("offsets count lines and columns from one", () => {
  expect(new XMLPositions("ab\ncd").at(4)).toEqual({ line: 2, column: 2 });
});
test("a position before the last one is right too", () => {
  const positions = new XMLPositions("ab\ncd\n\nef");
  expect(positions.at(8)).toEqual({ line: 4, column: 2 });
  expect(positions.at(4)).toEqual({ line: 2, column: 2 });
  expect(positions.at(1)).toEqual({ line: 1, column: 2 });
  expect(positions.at(7)).toEqual({ line: 4, column: 1 });
});
test("asking at every element reads the document once", () => {
  const elements = 200,
    record = newXMLRecord(),
    bytes = new TextEncoder().encode(`<list>${"\n<item/>".repeat(elements)}\n</list>`);
  let decoded = 0;
  Object.defineProperty(record, "bytes", {
    get: () => {
      decoded++;
      return bytes;
    },
  });
  const slice = vi.spyOn(String.prototype, "slice"),
    startsWith = vi.spyOn(String.prototype, "startsWith");
  try {
    record.events.push("start");
    for (let line = 1; line <= elements; line++) {
      record.events.push("text", "start");
      expect(recordPosition(record)).toEqual({ line: line + 1, column: "<item/>".length + 1 });
      record.events.push("end");
    }
    const read = slice.mock.results.reduce((sum, { value }) => sum + String(value).length, 0),
      tokens = elements + elements + 1,
      testsEach = 7;
    expect(decoded).toBe(1);
    expect(read).toBeLessThanOrEqual(bytes.length);
    expect(startsWith.mock.calls.length).toBeLessThanOrEqual(tokens * testsEach);
  } finally {
    vi.restoreAllMocks();
  }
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
