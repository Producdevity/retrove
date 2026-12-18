import { Argument, type HostResult } from "../objc/host";
import { ExceptionName } from "./exceptions";
import type { FoundationContext } from "./host/types";

const HEX = 16;
const DEFAULT_MESSAGE = "%@";
type ExceptionKind = (typeof ExceptionName)[keyof typeof ExceptionName];
const capitalized = (key: string): string => `${key.charAt(0).toUpperCase()}${key.slice(1)}`;
/** Raises an NSException from key-value coding; the result must be returned to unwind the guest. */
export async function raiseKeyValueError(
  ctx: FoundationContext,
  name: ExceptionKind,
  reason: string,
): Promise<HostResult> {
  return ctx.send(ctx.h.classPointer("NSException"), "raise:format:", [
    ctx.string(name),
    ctx.string(DEFAULT_MESSAGE),
    ctx.string(reason),
  ]);
}
async function receiver(ctx: FoundationContext, self: number, selector: string): Promise<string> {
  const cls = await ctx.send(self, "class");
  const name = [...ctx.names].find(([, pointer]) => pointer === cls)?.[0] ?? "NSObject";
  return `[<${name} 0x${self.toString(HEX)}> ${selector}]`;
}
/** The nil-valued entries of a collection are NSNull in key-value coding dictionaries. */
async function nullObject(ctx: FoundationContext): Promise<number> {
  const value = await ctx.send(ctx.h.classPointer("NSNull"), "null");
  return typeof value === "number" ? value : 0;
}
async function validateKeyPath(
  ctx: FoundationContext,
  self: number,
  path: string,
  args: (index: number) => number,
): Promise<HostResult> {
  const split = path.lastIndexOf(".");
  const target =
    split < 0 ? self : await ctx.send(self, "valueForKeyPath:", [ctx.string(path.slice(0, split))]);
  if (typeof target !== "number") return target;
  if (!target) return 1;
  return ctx.send(target, "validateValue:forKey:error:", [
    args(Argument.First),
    ctx.string(path.slice(split + 1)),
    args(Argument.Third),
  ]);
}
async function setEntries(
  ctx: FoundationContext,
  self: number,
  source: number,
): Promise<HostResult> {
  const empty = await nullObject(ctx);
  for (const [key, value] of ctx.h.entries(source)) {
    const result = await ctx.send(self, "setValue:forKey:", [value === empty ? 0 : value, key]);
    if (typeof result === "object") return result;
  }
  return undefined;
}
/** NSObject's defaults for undefined keys, nil scalars, validation and bulk access. */
export function installKeyValueDefaults(ctx: FoundationContext): void {
  const { method, text } = ctx;
  method("NSObject", false, "valueForUndefinedKey:", async (self, args) =>
    raiseKeyValueError(
      ctx,
      ExceptionName.UndefinedKey,
      `${await receiver(ctx, self, "valueForUndefinedKey:")}: this class is not key value coding-compliant for the key ${text(args(Argument.First))}.`,
    ),
  );
  method("NSObject", false, "setValue:forUndefinedKey:", async (self, args) =>
    raiseKeyValueError(
      ctx,
      ExceptionName.UndefinedKey,
      `${await receiver(ctx, self, "setValue:forUndefinedKey:")}: this class is not key value coding-compliant for the key ${text(args(Argument.Second))}.`,
    ),
  );
  method("NSObject", false, "setNilValueForKey:", async (self, args) =>
    raiseKeyValueError(
      ctx,
      ExceptionName.InvalidArgument,
      `${await receiver(ctx, self, "setNilValueForKey:")}: could not set nil as the value for the key ${text(args(Argument.First))}.`,
    ),
  );
  method("NSObject", false, "validateValue:forKey:error:", (self, args) => {
    const selector = `validate${capitalized(text(args(Argument.Second)))}:error:`;
    if (!ctx.lookup(ctx.read(self), selector)) return 1;
    return ctx.send(self, selector, [args(Argument.First), args(Argument.Third)]);
  });
  method("NSObject", false, "validateValue:forKeyPath:error:", (self, args) =>
    validateKeyPath(ctx, self, text(args(Argument.Second)), args),
  );
  method("NSObject", false, "dictionaryWithValuesForKeys:", async (self, args) => {
    const pairs: [number, number][] = [];
    const empty = await nullObject(ctx);
    for (const key of ctx.items(args(Argument.First))) {
      const value = await ctx.send(self, "valueForKey:", [key]);
      if (typeof value === "object") return value;
      pairs.push([key, (typeof value === "number" && value) || empty]);
    }
    return ctx.autorelease(ctx.h.dictionary(ctx.h.classPointer("NSDictionary"), pairs));
  });
  method("NSObject", false, "setValuesForKeysWithDictionary:", (self, args) =>
    setEntries(ctx, self, args(Argument.First)),
  );
}
