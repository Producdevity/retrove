import { expect, test } from "vite-plus/test";
import {
  deferClasses,
  deferredFunctions,
  installedMethods,
  listedMethods,
  methodKey,
  type DeferredClasses,
  savedArguments,
} from "./deferred";
import type { MethodImplementation } from "../objc/registrars";

const SELF = 0x100;
const RESULT = 0x200;
const part = <Code>(load: () => Promise<Code>, notes: string[] = []) => ({
  name: "the part",
  load,
  offline: ({ message }: Error) => void notes.push(message),
});
const OFFLINE = "Could not download the part";

test("a function loads once, keeps the arguments of the call that waited, then runs at once", async () => {
  let loads = 0;
  const functions = deferredFunctions<number>(
    ["_Add"],
    part(async () => {
      loads++;
      return { _Add: (a) => a(0) + a(1) };
    }),
    () => 0,
  );
  const live = [2, 3];
  const first = functions["_Add"]?.((index) => live[index] ?? 0);
  live.fill(100);
  expect(await first).toBe(5);
  expect(functions["_Add"]?.(() => 4)).toBe(8);
  expect(loads).toBe(1);
});

test("a function without its code answers instead, and the next call tries again", async () => {
  const notes: string[] = [];
  let online = false;
  const load = async () => {
    if (!online) throw new Error("offline");
    return { _One: () => 1 };
  };
  const functions = deferredFunctions<number>(["_One"], part(load, notes), (name, args) =>
    name === "_One" ? -args(0) : 0,
  );
  expect(await functions["_One"]?.(() => 4)).toBe(-4);
  expect(notes).toEqual([expect.stringContaining(OFFLINE)]);
  online = true;
  expect(await functions["_One"]?.(() => 4)).toBe(1);
});

test("a class without its code answers as nil does, and the next message tries again", async () => {
  const methods = new Map<string, MethodImplementation>(),
    notes: string[] = [];
  const set = (name: string, meta: boolean, selector: string, value: MethodImplementation) =>
    void methods.set(methodKey(name, meta, selector), value);
  let online = false;
  const install: Parameters<typeof installedMethods>[0] = ({ method }) =>
    method("Thing", true, "make", () => 7);
  const load = async () => {
    if (!online) throw new Error("offline");
    return install;
  };
  const table = { Thing: { parent: "NSObject", class: "make", structures: "frame" } };
  deferClasses({ hostClass: () => 0, method: set, structure: set }, table, part(load, notes));
  const make = methods.get("+[Thing make]");
  expect(await make?.(SELF, () => 0, 0)).toBe(0);
  await methods.get("-[Thing frame]")?.(SELF, () => 0, RESULT);
  expect(notes).toHaveLength(2);
  online = true;
  expect(await make?.(SELF, () => 0, 0)).toBe(7);
});

test("a class answers through its code once loaded", async () => {
  const methods = new Map<string, MethodImplementation>();
  const set = (name: string, meta: boolean, selector: string, value: MethodImplementation) =>
    void methods.set(methodKey(name, meta, selector), value);
  const table: DeferredClasses = {
    Thing: { parent: "NSObject", class: "make", instance: "size:", structures: "frame" },
  };
  const written: number[] = [];
  const install: Parameters<typeof installedMethods>[0] = ({ method, structure }) => {
    method("Thing", true, "make", () => 7);
    method("Thing", false, "size:", (_self, args) => args(0) * 2);
    structure(
      "Thing",
      false,
      "frame",
      Object.assign((_self: number, _args: unknown, at: number) => void written.push(at), {
        stret: true as const,
      }),
    );
  };
  deferClasses(
    { hostClass: () => 0, method: set, structure: set },
    table,
    part(async () => install),
  );
  const waiting = methods.get("-[Thing size:]");
  expect(await waiting?.(SELF, () => 4, 0)).toBe(8);
  const own: MethodImplementation = () => 1;
  methods.set("-[Thing size:]", own);
  await methods.get("+[Thing make]")?.(SELF, () => 0, 0);
  expect(methods.get("-[Thing size:]")).toBe(own);
  expect(waiting?.(SELF, () => 5, 0)).toBe(10);
  await methods.get("-[Thing frame]")?.(SELF, () => 0, RESULT);
  expect(written).toEqual([RESULT]);
  expect(installedMethods(install).sort()).toEqual(listedMethods(table).sort());
});

test("arguments are copied before other threads use the registers", () => {
  const registers = [1, 2, 3, 4],
    saved = savedArguments((index) => registers[index] ?? 0);
  registers.fill(9);
  expect([0, 1, 2, 3].map(saved)).toEqual([1, 2, 3, 4]);
});

test("a stack that ends early gives the words it has", () => {
  const live = (index: number) => {
    if (index > 5) throw new Error("Invalid memory read");
    return index;
  };
  const saved = savedArguments(live);
  expect(saved(5)).toBe(5);
  expect(() => saved(6)).toThrow("Invalid memory read");
});
