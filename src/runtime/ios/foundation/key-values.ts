import { after, type Eventually } from "../libc/files/eventually";
import { Argument, type HostResult } from "../objc/host";
import { ExceptionName } from "./exceptions";
import {
  assigned,
  capitalized,
  gotten,
  keyVariable,
  readVariable,
  writeVariable,
  type Assignment,
} from "./key-value-accessors";
import { installKeyValueDefaults } from "./key-value-errors";
import { followKeyPath, installKeyValueOperators } from "./key-value-operators";
import { installObjectCodingDefaults } from "./object-coding-defaults";
import type { FoundationContext } from "./host/types";

const HEX = 16;
const COUNT_KEY = "@count";

const readsVariables = async (ctx: FoundationContext, self: number): Promise<boolean> =>
  Boolean(await ctx.send(ctx.read(self), "accessInstanceVariablesDirectly"));

async function property(ctx: FoundationContext, self: number, key: string): Promise<HostResult> {
  const name = capitalized(key);
  for (const selector of [`get${name}`, key, `is${name}`])
    if (ctx.lookup(ctx.read(self), selector)) return gotten(ctx, self, key, selector);
  const variable = keyVariable(ctx, self, key);
  if (variable && (await readsVariables(ctx, self))) return readVariable(ctx, self, variable);
  return ctx.send(self, "valueForUndefinedKey:", [ctx.string(key)]);
}
function setProperty(
  ctx: FoundationContext,
  self: number,
  key: string,
  value: number,
): Eventually<HostResult> {
  const finish = (result: Assignment): Eventually<HostResult> => {
    if (result === "set") return undefined;
    if (typeof result === "object") return result;
    if (result === "nil") return ctx.send(self, "setNilValueForKey:", [ctx.string(key)]);
    return ctx.h.raise(
      ExceptionName.InvalidArgument,
      `[<0x${self.toString(HEX)}> setValue:forKey:]: could not set a non-number value for the scalar key ${key}`,
    );
  };
  const cls = ctx.read(self),
    name = capitalized(key);
  for (const selector of [`set${name}:`, `_set${name}:`])
    if (ctx.lookup(cls, selector)) return after(assigned(ctx, self, key, selector, value), finish);
  return setVariable(ctx, self, key, value, finish);
}
async function setVariable(
  ctx: FoundationContext,
  self: number,
  key: string,
  value: number,
  finish: (result: Assignment) => Eventually<HostResult>,
): Promise<HostResult> {
  const stored = ctx.string(key),
    variable = keyVariable(ctx, self, key);
  if (!variable || !(await readsVariables(ctx, self)))
    return ctx.send(self, "setValue:forUndefinedKey:", [value, stored]);
  const before = await ctx.send(self, "willChangeValueForKey:", [stored]);
  if (typeof before === "object") return before;
  const result = await finish(await writeVariable(ctx, self, variable, value));
  if (typeof result === "object") return result;
  return ctx.send(self, "didChangeValueForKey:", [stored]);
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
