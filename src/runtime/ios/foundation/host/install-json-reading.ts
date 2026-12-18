import { doubleWords } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { ErrorField } from "../errors";
import { decodeJsonText } from "../json-text";
import {
  isJsonContainer,
  type JsonNumber,
  JsonProblem,
  JsonSyntaxError,
  parseJson,
  type JsonValue,
} from "../json-reader";
import { PropertyMutability } from "../property-lists";
import { DataField, ErrorDomain, JSON_READ_CORRUPT_ERROR, JsonReading } from "./constants";
import type { FoundationContext } from "./types";

const CLASS = "NSJSONSerialization";
const READ_FAILURE = `The operation couldn't be completed. (Cocoa error ${JSON_READ_CORRUPT_ERROR}.)`;
const FRAGMENT_PROBLEM =
  "JSON text did not start with array or object and option to allow fragments not set.";
const DEBUG_DESCRIPTION = "NSDebugDescription";
const DESCRIPTION = "NSLocalizedDescription";

/** An autoreleased NSError in the Cocoa domain whose debug description says what was wrong. */
export function jsonError(ctx: FoundationContext, detail: string): number {
  const error = ctx.alloc(ctx.h.classPointer("NSError"));
  ctx.write(error + ErrorField.Code, JSON_READ_CORRUPT_ERROR);
  ctx.write(error + ErrorField.Domain, ctx.retain(ctx.string(ErrorDomain.Cocoa)));
  const info = ctx.h.property({ [DESCRIPTION]: READ_FAILURE, [DEBUG_DESCRIPTION]: detail });
  ctx.write(error + ErrorField.UserInfo, ctx.retain(info));
  return ctx.autorelease(error);
}

function builder(ctx: FoundationContext, options: number) {
  const { h } = ctx;
  const containers = (options & JsonReading.MutableContainers) !== 0;
  const leaves = (options & JsonReading.MutableLeaves) !== 0;
  const stringMutability = leaves ? PropertyMutability.ContainersAndLeaves : 0;
  const number = async (value: JsonNumber): Promise<number> => {
    if (value.integer || !Number.isInteger(value.value)) return h.number(value.value);
    const [low, high] = doubleWords(Number(value.value));
    return Number(await ctx.send(h.classPointer("NSNumber"), "numberWithDouble:", [low, high]));
  };
  const build = async (value: JsonValue): Promise<number> => {
    if (value === null) return h.singleton("NSNull")();
    if (typeof value === "boolean") return h.number(value);
    if (typeof value === "string") return h.property(value, stringMutability);
    if (value.kind === "number") return number(value);
    if (value.kind === "array") {
      const items: number[] = [];
      for (const item of value.items) items.push(await build(item));
      return ctx.autorelease(ctx.array(items, containers));
    }
    const pairs: [number, number][] = [];
    for (const [key, item] of value.entries) pairs.push([ctx.string(key), await build(item)]);
    const cls = h.classPointer(containers ? "NSMutableDictionary" : "NSDictionary");
    return ctx.autorelease(h.dictionary(cls, pairs));
  };
  return build;
}

type Parsed = { readonly value: JsonValue } | { readonly problem: string };

function parse(ctx: FoundationContext, data: number, options: number): Parsed {
  const bytes = ctx.cpu.read(ctx.read(data + DataField.Bytes), ctx.read(data + DataField.Length));
  const text = decodeJsonText(bytes);
  if (text === undefined)
    return { problem: new JsonSyntaxError(JsonProblem.InvalidValue, 0).message };
  try {
    const value = parseJson(text);
    if (!(options & JsonReading.AllowFragments) && !isJsonContainer(value))
      return { problem: FRAGMENT_PROBLEM };
    return { value };
  } catch (error) {
    if (error instanceof JsonSyntaxError) return { problem: error.message };
    throw error;
  }
}

export function installJsonReading(ctx: FoundationContext): void {
  ctx.method(CLASS, true, "JSONObjectWithData:options:error:", async (_, args) => {
    const [data, options, out] = [args(0), args(1), args(Argument.Third)];
    const fail = (detail: string): number => {
      if (out) ctx.write(out, jsonError(ctx, detail));
      return 0;
    };
    if (!data || !ctx.isKind(data, "NSData")) return fail(JsonProblem.NoValue);
    const parsed = parse(ctx, data, options);
    return "problem" in parsed ? fail(parsed.problem) : builder(ctx, options)(parsed.value);
  });
}
