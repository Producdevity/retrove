import { describe, expect, it } from "vite-plus/test";
import type { MethodValue } from "./implementations";
import { runtimeMethodImports } from "./runtime-methods";

const BASE = 0x100,
  CHILD = 0x200;
function setup() {
  const memory = new Map<number, number>();
  const strings = new Map<number, string>();
  let next = 0x10000;
  const selectors = new Map<string, number>();
  const registers = new Map<number, number>();
  const text = (value: string) => {
    const pointer = (next += 0x40);
    strings.set(pointer, value);
    return pointer;
  };
  const selector = (name: string) => {
    let pointer = selectors.get(name);
    if (!pointer) {
      pointer = text(name);
      selectors.set(name, pointer);
    }
    return pointer;
  };
  const methods = new Map<number, Map<string, MethodValue>>([
    [
      BASE,
      new Map<string, MethodValue>([
        ["draw", 0x1000],
        ["update", 0x2000],
        ["typed:with:", 0x5000],
      ]),
    ],
    [CHILD, new Map<string, MethodValue>()],
  ]);
  memory.set(CHILD + 4, BASE);
  const types = new Map([[`${BASE} typed:with:`, "q@:i{Pair=ii}"]]);
  const imports = runtimeMethodImports({
    read: (pointer) => memory.get(pointer) ?? 0,
    write: (pointer, value) => void memory.set(pointer, value),
    writeBytes: (pointer, bytes) => bytes.forEach((byte, i) => memory.set(pointer + i, byte)),
    allocate: (bytes) => (next += Math.max(bytes, 0x40)),
    cString: (pointer) => strings.get(pointer) ?? "",
    permanentString: text,
    selector,
    methods: (pointer) => methods.get(pointer),
    classList: () => [BASE, CHILD],
    address: (value) => (typeof value === "number" ? value : 0),
    typeEncoding: (owner, name) => types.get(`${owner} ${name}`),
    setTypeEncoding: (owner, name, encoding) => void types.set(`${owner} ${name}`, encoding),
    copyString: text,
    setRegister: (register, value) => void registers.set(register, value),
  });
  const call = (name: keyof typeof imports, ...values: number[]) =>
    Number(imports[name]?.((index) => values[index] ?? 0));
  return { call, imports, selector, methods, memory, registers, strings, text };
}

describe("runtime methods", () => {
  // As in objc4: replacing a method that is there ignores the types given.
  it("keeps the types a method is added with", () => {
    const { call, selector, strings, text } = setup();
    const typesOf = (name: string) =>
      strings.get(
        call("_method_getTypeEncoding", call("_class_getInstanceMethod", CHILD, selector(name))),
      );
    call("_class_addMethod", CHILD, selector("child"), 0x3000, text("@@:"));
    expect(typesOf("child")).toBe("@@:");
    call("_class_replaceMethod", CHILD, selector("child"), 0x4000, text("i@:"));
    expect(typesOf("child")).toBe("@@:");
    call("_class_replaceMethod", CHILD, selector("other"), 0x4000, text("i@:"));
    expect(typesOf("other")).toBe("i@:");
    call("_class_addMethod", CHILD, selector("third"), 0x3000, text("f@:i"));
    expect([typesOf("child"), typesOf("third")]).toEqual(["@@:", "f@:i"]);
  });
  it("finds inherited methods and exchanges implementations", () => {
    const { call, selector, methods } = setup();
    const draw = call("_class_getInstanceMethod", CHILD, selector("draw"));
    const update = call("_class_getInstanceMethod", BASE, selector("update"));
    expect(draw).toBeTruthy();
    expect(call("_method_getImplementation", draw ?? 0)).toBe(0x1000);
    call("_method_exchangeImplementations", draw ?? 0, update ?? 0);
    expect(methods.get(BASE)?.get("draw")).toBe(0x2000);
    expect(methods.get(BASE)?.get("update")).toBe(0x1000);
  });
  it("adds a method only when the class does not define it", () => {
    const { call, selector, methods } = setup();
    expect(call("_class_addMethod", CHILD, selector("draw"), 0x3000)).toBe(1);
    expect(call("_class_addMethod", CHILD, selector("draw"), 0x4000)).toBe(0);
    expect(methods.get(CHILD)?.get("draw")).toBe(0x3000);
  });
  it("lists classes into a buffer", () => {
    const { call, memory } = setup();
    expect(call("_objc_getClassList", 0x500, 1)).toBe(2);
    expect(memory.get(0x500)).toBe(BASE);
    expect(memory.has(0x504)).toBe(false);
  });
  it("describes a method's signature from its type encoding", () => {
    const { call, selector, strings, memory } = setup();
    const typed = call("_class_getInstanceMethod", BASE, selector("typed:with:")) ?? 0;
    expect(call("_method_getNumberOfArguments", typed)).toBe(4);
    expect(strings.get(call("_method_copyReturnType", typed) ?? 0)).toBe("q");
    expect(strings.get(call("_method_copyArgumentType", typed, 2) ?? 0)).toBe("i");
    expect(strings.get(call("_method_copyArgumentType", typed, 3) ?? 0)).toBe("{Pair=ii}");
    expect(call("_method_copyArgumentType", typed, 4)).toBe(0);
    call("_method_getArgumentType", typed, 1, 0x600, 4);
    expect(memory.get(0x600)).toBe(":".charCodeAt(0));
    expect(call("_method_getNumberOfArguments", 0)).toBe(0);
  });
  it("builds a signature from the selector when the host method has no encoding", () => {
    const { call, selector } = setup();
    const update = call("_class_getInstanceMethod", BASE, selector("draw")) ?? 0;
    expect(call("_method_getNumberOfArguments", update)).toBe(2);
  });
  it("invokes a method with its selector in the second register", () => {
    const { call, imports, selector, registers } = setup();
    const draw = call("_class_getInstanceMethod", BASE, selector("draw"));
    expect(imports._method_invoke?.((index) => [0x700, draw][index] ?? 0)).toEqual({
      jump: 0x1000,
    });
    expect(registers.get(1)).toBe(selector("draw"));
  });
});
