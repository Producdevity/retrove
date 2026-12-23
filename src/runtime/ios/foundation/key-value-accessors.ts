import {
  doubleFromBigInt,
  doubleWords,
  floatBits,
  floatFromBits,
  WORD_BYTES,
} from "../abi/scalars";
import { readString } from "../../memory/guest-memory";
import { after, type Eventually } from "../libc/files/eventually";
import type { HostResult } from "../objc/host";
import { instanceVariable, type InstanceVariable } from "../objc/instance-variables";
import { returnsStructure } from "../objc/runtime-types";
import { isScalarCode, readScalar, scalarBytes, scalarSize } from "./archives/objc-types";
import type { FoundationContext } from "./host/types";
import { hostKeyType, type HostKeyType, type StructureType } from "./key-value-types";
import { invocationResult } from "./operations/invocation-result";

const OBJECT_TYPES = "@#";
const STRUCTURE = "{";
const CHAR_SHIFT = 24;
/** Guest objects never live in the first page. */
const FIRST_OBJECT_ADDRESS = 4096;
const WIDE_TYPES = "qQ";
const INTEGER_TYPES = "cCsSiIlLB";
const FIRST_ARGUMENT_INDEX = 2;
/** Room for a CATransform3D, the largest structure key-value coding meets. */
const LARGEST_STRUCTURE = 64;
const LAYER_CLASSES = ["CALayer", "CAAnimation"] as const;

export const capitalized = (key: string): string => key.charAt(0).toUpperCase() + key.slice(1);
export const isObjectType = (type: string): boolean => OBJECT_TYPES.includes(type.charAt(0));
const isStructure = (type: string | StructureType | undefined): type is StructureType =>
  typeof type === "object";
const word = (value: HostResult): number => (typeof value === "number" ? value : 0);

/** The type of a property one of Retrove's own classes declares, or undefined when it varies. */
export function hostType(
  ctx: FoundationContext,
  self: number,
  key: string,
): HostKeyType | undefined {
  return hostKeyType(
    key,
    LAYER_CLASSES.some((name) => ctx.isKind(self, name)),
  );
}
/** Boxes a getter's result by its type, as key-value coding does. */
function boxed(ctx: FoundationContext, result: HostResult, type: string): number {
  if (typeof result === "bigint")
    return ctx.h.number(type === "d" ? doubleFromBigInt(result) : result);
  if (typeof result !== "number") return 0;
  if (isObjectType(type)) return result;
  if (type === "f") return ctx.h.number(floatFromBits(result));
  if (type === "c") return ctx.h.number((result << CHAR_SHIFT) >> CHAR_SHIFT);
  return ctx.h.number("ILSCB".includes(type) ? result >>> 0 : result | 0);
}
async function valueOf(ctx: FoundationContext, bytes: number, encoding: string): Promise<number> {
  const type = ctx.heap.string(encoding);
  try {
    const value = ctx.h.classPointer("NSValue");
    return word(await ctx.send(value, "valueWithBytes:objCType:", [bytes, type]));
  } finally {
    ctx.heap.free(type);
  }
}
/** A message through NSInvocation, for the app's methods that take or return structures. */
async function prepared(ctx: FoundationContext, self: number, selector: string): Promise<number> {
  const name = ctx.selector(selector);
  const signature = word(await ctx.send(self, "methodSignatureForSelector:", [name]));
  const cls = ctx.h.classPointer("NSInvocation");
  const invocation = word(await ctx.send(cls, "invocationWithMethodSignature:", [signature]));
  await ctx.send(invocation, "setSelector:", [name]);
  return invocation;
}

async function hostValue(
  ctx: FoundationContext,
  self: number,
  key: string,
  selector: string,
): Promise<HostResult> {
  const type = hostType(ctx, self, key);
  const implementation = ctx.lookup(ctx.read(self), selector);
  if (isStructure(type) && typeof implementation === "function") {
    if (!returnsStructure(implementation)) return ctx.send(self, selector);
    const buffer = ctx.heap.zero(type.words * WORD_BYTES);
    try {
      await implementation(self, () => 0, buffer);
      return await valueOf(ctx, buffer, type.encoding);
    } finally {
      ctx.heap.free(buffer);
    }
  }
  const result = await ctx.send(self, selector);
  if (typeof type === "string") return boxed(ctx, result, type);
  const object =
    typeof result === "number" &&
    (!result || (result >= FIRST_OBJECT_ADDRESS && ctx.isKind(result, "NSObject")));
  return boxed(ctx, result, object ? "@" : "i");
}
/** What the getter returns as an object. */
export async function gotten(
  ctx: FoundationContext,
  self: number,
  key: string,
  selector: string,
): Promise<HostResult> {
  if (typeof ctx.lookup(ctx.read(self), selector) !== "number")
    return hostValue(ctx, self, key, selector);
  const type = ctx.returnType(self, selector);
  if (type !== STRUCTURE) return boxed(ctx, await ctx.send(self, selector), type);
  const invocation = await prepared(ctx, self, selector);
  await ctx.send(invocation, "invokeWithTarget:", [self]);
  return (await invocationResult(ctx, invocation)) ?? 0;
}

/** What key-value coding asks an object for that is no number, as a string is not. */
const SCALAR_ACCESSORS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ c: "charValue", C: "unsignedCharValue", s: "shortValue", S: "unsignedShortValue" },
    ...{ i: "intValue", I: "unsignedIntValue", l: "longValue", L: "unsignedLongValue" },
    ...{ q: "longLongValue", Q: "unsignedLongLongValue" },
    ...{ f: "floatValue", d: "doubleValue", B: "boolValue" },
  }),
);
type Scalar = number | bigint | boolean;
/** The number to store in a scalar of this type; undefined for an object that has none. */
function scalar(
  ctx: FoundationContext,
  value: number,
  type: string,
): Eventually<Scalar | undefined> {
  const number = ctx.state.numbers.get(value);
  if (number !== undefined) return number;
  const accessor = SCALAR_ACCESSORS.get(type);
  if (!accessor || !ctx.lookup(ctx.read(value), accessor)) return undefined;
  return after(ctx.send(value, accessor), (result) => {
    if (typeof result === "bigint") return type === "d" ? doubleFromBigInt(result) : result;
    if (typeof result !== "number") return undefined;
    return type === "f" ? floatFromBits(result) : result;
  });
}
/** The argument words for a scalar setter of the encoded type. */
function scalarWords(value: Scalar, type: string): number[] {
  if (type === "f") return [floatBits(Number(value))];
  if (type === "d") return doubleWords(Number(value));
  if (WIDE_TYPES.includes(type))
    return [...new Uint32Array(new BigInt64Array([BigInt(value)]).buffer)];
  if (INTEGER_TYPES.includes(type)) return [Number(value) | 0];
  throw new Error(`Key-value coding cannot set a value of type ${type}`);
}
async function structureWords(
  ctx: FoundationContext,
  value: number,
  { words }: StructureType,
): Promise<number[] | undefined> {
  if (!ctx.isKind(value, "NSValue") || ctx.state.numbers.has(value)) return undefined;
  const buffer = ctx.heap.zero(words * WORD_BYTES);
  try {
    await ctx.send(value, "getValue:", [buffer]);
    return Array.from({ length: words }, (_, index) => ctx.read(buffer + index * WORD_BYTES));
  } finally {
    ctx.heap.free(buffer);
  }
}
/** Whether the setter was sent, or what it did instead. */
export type Assignment = "set" | "nil" | "mismatch" | (HostResult & object);
const outcome = (result: HostResult): Assignment => (typeof result === "object" ? result : "set");

/** Sends a setter the contents of an NSValue through NSInvocation. */
async function assignStructure(
  ctx: FoundationContext,
  self: number,
  selector: string,
  value: number,
): Promise<Assignment> {
  if (!ctx.isKind(value, "NSValue") || ctx.state.numbers.has(value)) return "mismatch";
  const invocation = await prepared(ctx, self, selector);
  const contents = ctx.heap.zero(LARGEST_STRUCTURE);
  try {
    await ctx.send(value, "getValue:", [contents]);
    await ctx.send(invocation, "setArgument:atIndex:", [contents, FIRST_ARGUMENT_INDEX]);
  } finally {
    ctx.heap.free(contents);
  }
  return outcome(await ctx.send(invocation, "invokeWithTarget:", [self]));
}
/** Sends a setter the object's contents in the type it takes. */
export function assigned(
  ctx: FoundationContext,
  self: number,
  key: string,
  selector: string,
  value: number,
): Eventually<Assignment> {
  const type = ctx.argumentType(self, selector) ?? hostType(ctx, self, key) ?? "@";
  if (type === "@" || type === "#") return after(ctx.send(self, selector, [value]), outcome);
  if (!value) return "nil";
  if (type === STRUCTURE) return assignStructure(ctx, self, selector, value);
  const words = isStructure(type)
    ? structureWords(ctx, value, type)
    : after(scalar(ctx, value, type), (number) =>
        number === undefined ? undefined : scalarWords(number, type),
      );
  return after(words, (args) =>
    args ? after(ctx.send(self, selector, args), outcome) : "mismatch",
  );
}

/** The variable key-value coding reads and writes when a class has no accessor. */
export function keyVariable(
  ctx: FoundationContext,
  self: number,
  key: string,
): InstanceVariable | undefined {
  const cString = (pointer: number): string => readString(ctx.cpu, pointer);
  const flag = `is${capitalized(key)}`;
  for (const name of [`_${key}`, `_${flag}`, key, flag]) {
    const found = instanceVariable({ read: ctx.read, cString }, self, [name]);
    if (found) return found;
  }
  return undefined;
}
export async function readVariable(
  ctx: FoundationContext,
  self: number,
  { offset, type }: InstanceVariable,
): Promise<number> {
  const address = self + offset;
  if (isObjectType(type)) return ctx.read(address);
  if (!isScalarCode(type)) return valueOf(ctx, address, type);
  const value = readScalar(type, ctx.cpu.read(address, scalarSize(type)));
  return ctx.h.number(value);
}
export async function writeVariable(
  ctx: FoundationContext,
  self: number,
  { offset, type }: InstanceVariable,
  value: number,
): Promise<Assignment> {
  const address = self + offset;
  if (isObjectType(type)) {
    const previous = ctx.read(address);
    ctx.write(address, value && ctx.retain(value));
    await ctx.release(previous);
    return "set";
  }
  if (!value) return "nil";
  if (isScalarCode(type)) {
    const number = await scalar(ctx, value, type);
    if (number === undefined) return "mismatch";
    ctx.cpu.write(address, scalarBytes(type, number));
    return "set";
  }
  if (ctx.state.numbers.has(value) || !ctx.isKind(value, "NSValue")) return "mismatch";
  await ctx.send(value, "getValue:", [address]);
  return "set";
}
