import { doubleFromBigInt, doubleWords, floatBits, floatFromBits } from "../abi/scalars";
import { Argument, type HostResult } from "../objc/host";
import { ExceptionName } from "./exceptions";
import { instanceObjectOffset, storeInstanceObject } from "../objc/outlets";
import { readString } from "../../memory/guest-memory";
import { installKeyValueDefaults } from "./key-value-errors";
import { followKeyPath, installKeyValueOperators } from "./key-value-operators";
import { installObjectCodingDefaults } from "./object-coding-defaults";
import type { FoundationContext } from "./host/types";

const OBJECT_TYPES = "@#";
const CHAR_SHIFT = 24;
/** Guest objects never live in the first page. */
const FIRST_OBJECT_ADDRESS = 4096;
const COUNT_KEY = "@count";
const WIDE_TYPES = "qQ";
const INTEGER_TYPES = "cCsSiIlLB";

/** Boxes a getter's result by the type its method encoding declares, as key-value coding does. */
function boxed(ctx: FoundationContext, result: HostResult, type: string): number {
  if (typeof result === "bigint") {
    return ctx.h.number(type === "d" ? doubleFromBigInt(result) : result);
  }
  if (typeof result !== "number") return 0;
  if (OBJECT_TYPES.includes(type)) return result;
  if (type === "f") return ctx.h.number(floatFromBits(result));
  if (type === "c") return ctx.h.number((result << CHAR_SHIFT) >> CHAR_SHIFT);
  return ctx.h.number("ILSCB".includes(type) ? result >>> 0 : result | 0);
}
async function property(ctx: FoundationContext, self: number, key: string): Promise<HostResult> {
  for (const selector of [key, `is${key.charAt(0).toUpperCase()}${key.slice(1)}`]) {
    const implementation = ctx.lookup(ctx.read(self), selector);
    if (!implementation) continue;
    const result = await ctx.send(self, selector);
    if (typeof implementation === "number")
      return boxed(ctx, result, ctx.returnType(self, selector));
    const object =
      typeof result === "number" &&
      (!result || (result >= FIRST_OBJECT_ADDRESS && ctx.isKind(result, "NSObject")));
    return boxed(ctx, result, object ? "@" : "i");
  }
  return ctx.send(self, "valueForUndefinedKey:", [ctx.string(key)]);
}

/** The argument words for a scalar setter of the encoded type. */
function unboxed(ctx: FoundationContext, pointer: number, type: string): number[] | undefined {
  const value = ctx.state.numbers.get(pointer);
  if (value === undefined) return undefined;
  if (type === "f") return [floatBits(Number(value))];
  if (type === "d") return doubleWords(Number(value));
  if (WIDE_TYPES.includes(type)) {
    const words = new Uint32Array(new BigInt64Array([BigInt(value)]).buffer);
    return [...words];
  }
  if (INTEGER_TYPES.includes(type)) return [Number(value) | 0];
  throw new Error(`Key-value coding cannot set a value of type ${type}`);
}
async function setProperty(
  ctx: FoundationContext,
  self: number,
  key: string,
  value: number,
): Promise<HostResult> {
  const selector = `set${key.charAt(0).toUpperCase()}${key.slice(1)}:`;
  if (ctx.lookup(ctx.read(self), selector)) {
    const type = ctx.argumentType(self, selector);
    if (!value && type !== undefined && !OBJECT_TYPES.includes(type))
      return ctx.send(self, "setNilValueForKey:", [ctx.string(key)]);
    if (type === undefined && ctx.state.numbers.has(value))
      throw new Error(`Key-value coding does not know the type of ${key}`);
    const args = OBJECT_TYPES.includes(type ?? "@") ? [value] : unboxed(ctx, value, type ?? "");
    if (!args)
      return ctx.h.raise(
        ExceptionName.InvalidArgument,
        `[${ctx.h.description(self)} setValue:forKey:]: could not set a non-number value for the scalar key ${key}`,
      );
    return ctx.send(self, selector, args);
  }
  const host = { ...ctx, cString: (pointer: number) => readString(ctx.cpu, pointer) };
  const stored = ctx.string(key);
  const sendChange = async (selector: string) => ctx.send(self, selector, [stored]);
  if (instanceObjectOffset(host, self, key) === undefined)
    return ctx.send(self, "setValue:forUndefinedKey:", [value, stored]);
  const before = await sendChange("willChangeValueForKey:");
  if (typeof before === "object") return before;
  await storeInstanceObject(host, self, key, value);
  return sendChange("didChangeValueForKey:");
}

export function installKeyValues(ctx: FoundationContext): void {
  const { method, text, items } = ctx;
  installKeyValueDefaults(ctx);
  installObjectCodingDefaults(ctx);
  method("NSObject", false, "valueForKey:", (self, args) =>
    property(ctx, self, text(args(Argument.First))),
  );
  for (const cls of ["NSArray", "NSSet"])
    method(cls, false, "valueForKey:", async (self, args) => {
      if (text(args(Argument.First)) === COUNT_KEY) return ctx.h.number(items(self).length);
      const set = cls === "NSSet",
        values: number[] = [];
      for (const member of [...items(self)]) {
        const value = await ctx.send(member, "valueForKey:", [args(Argument.First)]);
        if (typeof value === "object") return value;
        if (value) values.push(Number(value));
        else if (!set) values.push(await nullObject(ctx));
      }
      const array = ctx.autorelease(ctx.array(values));
      return set ? ctx.send(ctx.h.classPointer(cls), "setWithArray:", [array]) : array;
    });
  method("NSObject", false, "setValue:forKey:", (self, args) =>
    setProperty(ctx, self, text(args(Argument.Second)), args(Argument.First)),
  );
  for (const cls of ["NSArray", "NSSet"])
    method(cls, false, "setValue:forKey:", async (self, args) => {
      const words = [args(Argument.First), args(Argument.Second)];
      for (const member of [...items(self)]) {
        const result = await ctx.send(member, "setValue:forKey:", words);
        if (typeof result === "object") return result;
      }
      return undefined;
    });
  method("NSObject", false, "setValue:forKeyPath:", async (self, args) => {
    const [value, path] = [args(Argument.First), text(args(Argument.Second))];
    const split = path.lastIndexOf(".");
    const target =
      split < 0
        ? self
        : await ctx.send(self, "valueForKeyPath:", [ctx.string(path.slice(0, split))]);
    if (typeof target !== "number") return target;
    if (target)
      return ctx.send(target, "setValue:forKey:", [value, ctx.string(path.slice(split + 1))]);
    return undefined;
  });
  method("NSObject", false, "valueForKeyPath:", (self, args) =>
    followKeyPath(ctx, self, text(args(Argument.First))),
  );
  installKeyValueOperators(ctx);
}
async function nullObject(ctx: FoundationContext): Promise<number> {
  const value = await ctx.send(ctx.h.classPointer("NSNull"), "null");
  return typeof value === "number" ? value : 0;
}
