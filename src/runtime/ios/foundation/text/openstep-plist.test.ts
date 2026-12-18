import { describe, expect, it } from "vite-plus/test";
import { parseOpenStepPlist } from "./openstep-plist";

describe("old-style property lists", () => {
  it("parses dictionaries, arrays, quoted strings and data", () => {
    const value = parseOpenStepPlist(
      '{ a = 1; /* note */ "b c" = (x, "y\\n", ); d = <0aFF>; e = { f = g; }; }',
    );
    expect(value).toEqual({
      a: "1",
      "b c": ["x", "y\n"],
      d: Uint8Array.of(0x0a, 0xff),
      e: { f: "g" },
    });
  });
  it("returns a bare string as a string", () => {
    expect(parseOpenStepPlist("  hello ")).toBe("hello");
  });
  it("rejects malformed text", () => {
    for (const bad of ["", "{ a = b }", "(a b)", "{ a = b; } x", "<0>", '"open'])
      expect(() => parseOpenStepPlist(bad)).toThrow();
  });
});
