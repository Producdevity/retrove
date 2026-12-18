import { describe, expect, test } from "vite-plus/test";
import type { Binding } from "../macho/fixups";
import { importTarget, type ImportSources } from "./import-target";

const GATE = 0x2000_0000;
const binding = (name: string, mode: Binding["mode"], weak: boolean): Binding => ({
  address: 0x9000,
  name,
  library: "/System/Library/Frameworks/OpenGLES.framework/OpenGLES",
  ordinal: 1,
  kind: 1,
  weak,
  addend: 0,
  mode,
});
const sources = (overrides: Partial<ImportSources> = {}): ImportSources & { gated: string[] } => {
  const gated: string[] = [];
  return {
    address: undefined,
    host: undefined,
    gate: (b) => (gated.push(b.name), GATE),
    deferred: new Map(),
    gated,
    ...overrides,
  };
};

describe("import targets", () => {
  test("a missing weak symbol stays NULL where code can compare it", () => {
    const s = sources();
    expect(importTarget(binding("_glMultiTexCoord4f", "normal", true), s)).toBeNull();
    expect(s.gated).toEqual([]);
  });

  test("a missing weak function reached through a lazy stub names itself when called", () => {
    const s = sources();
    expect(importTarget(binding("_glMultiTexCoord4f", "lazy", true), s)).toBe(GATE);
    expect(s.gated).toEqual(["_glMultiTexCoord4f"]);
  });

  test("known addresses win and unknown eager imports get one unmapped page each", () => {
    expect(importTarget(binding("_errno", "normal", false), sources({ address: 0x1234 }))).toBe(
      0x1234,
    );
    const s = sources();
    const first = importTarget(binding("_kSomething", "normal", false), s);
    expect(importTarget(binding("_kSomething", "normal", false), s)).toBe(first);
    expect(importTarget(binding("_kOther", "normal", false), s)).not.toBe(first);
    expect(s.gated).toEqual([]);
  });
});
