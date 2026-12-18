import { doubleBits, doubleFromBits, WORD_BYTES } from "../../abi/scalars";
import { Argument, type GuestArguments } from "../../objc/host";
import { NOT_FOUND } from "../host/constants";
import type { FoundationContext } from "../host/types";
import type { Capture } from "./regular-expression";
import {
  CheckingType,
  FACTORIES,
  ObjectProperty,
  type CheckingObjects,
  type ObjectName,
} from "./text-checking-types";

export { CheckingType };

const RESULT = "NSTextCheckingResult";
const RANGE_WORDS = 2;
const RANGE_BYTES = RANGE_WORDS * WORD_BYTES;
export interface CheckingResult {
  readonly type: bigint;
  readonly ranges: readonly Capture[];
  readonly objects: CheckingObjects;
  readonly duration: number;
}
const DETAILED_DATE = "dateCheckingResultWithRange:date:timeZone:duration:";
const REGEX_FACTORY = "regularExpressionCheckingResultWithRanges:count:regularExpression:";
const Slot = { Location: 0, Length: 1, FirstObject: 2, TimeZone: 3, Duration: 4 } as const;

export function writeRange(ctx: FoundationContext, destination: number, capture: Capture): void {
  ctx.write(destination, capture?.[0] ?? NOT_FOUND);
  ctx.write(destination + WORD_BYTES, capture?.[1] ?? 0);
}

/** Result objects by pointer; the objects they refer to are retained until dealloc. */
export class TextCheckingResults {
  readonly #results = new Map<number, CheckingResult>();
  constructor(readonly ctx: FoundationContext) {}

  create(
    type: bigint,
    ranges: readonly Capture[],
    objects: CheckingObjects = {},
    duration = 0,
  ): number {
    const { ctx } = this;
    const held: Partial<Record<ObjectName, number>> = {};
    for (const name of ObjectProperty) {
      const value = objects[name];
      if (value) held[name] = ctx.retain(value);
    }
    const pointer = ctx.alloc(ctx.h.classPointer(RESULT));
    this.#results.set(pointer, { type, ranges, objects: held, duration });
    return ctx.autorelease(pointer);
  }
  get(self: number): CheckingResult {
    const found = this.#results.get(self);
    if (!found) throw new Error("NSTextCheckingResult is not initialized.");
    return found;
  }
  async destroy(self: number): Promise<void> {
    const result = this.#results.get(self);
    this.#results.delete(self);
    for (const value of Object.values(result?.objects ?? {})) await this.ctx.release(value);
    this.ctx.destroy(self);
  }
}

const rangeIn = (args: GuestArguments, first = 0): Capture => [
  args(first + Slot.Location),
  args(first + Slot.Length),
];
const signed = (value: number) => value | 0;

function installFactories(ctx: FoundationContext, results: TextCheckingResults): void {
  const { method } = ctx;
  for (const factory of FACTORIES)
    method(RESULT, true, factory.selector, (_, args) =>
      results.create(
        factory.type,
        [rangeIn(args)],
        Object.fromEntries(
          factory.objects.map((name, index) => [name, args(Slot.FirstObject + index)]),
        ),
      ),
    );
  method(RESULT, true, DETAILED_DATE, (_, args) =>
    results.create(
      CheckingType.Date,
      [rangeIn(args)],
      { date: args(Slot.FirstObject), timeZone: args(Slot.TimeZone) },
      doubleFromBits(args(Slot.Duration), args(Slot.Duration + 1)),
    ),
  );
  method(RESULT, true, REGEX_FACTORY, (_, args) => {
    const ranges: Capture[] = [];
    for (let index = 0; index < args(Argument.Second); index += 1) {
      const at = args(Argument.First) + index * RANGE_BYTES;
      const location = ctx.read(at);
      ranges.push(location === NOT_FOUND ? undefined : [location, ctx.read(at + WORD_BYTES)]);
    }
    return results.create(CheckingType.RegularExpression, ranges, {
      regularExpression: args(Argument.Third),
    });
  });
}

export function installTextCheckingResults(
  ctx: FoundationContext,
  results: TextCheckingResults,
): void {
  const { method } = ctx;
  ctx.hostClass(RESULT, "NSObject");
  installFactories(ctx, results);
  for (const [selector, group] of [
    ["range", () => 0],
    ["rangeAtIndex:", (args: GuestArguments) => args(Argument.First)],
  ] as const)
    ctx.structureMethod(
      RESULT,
      false,
      selector,
      Object.assign(
        (self: number, args: GuestArguments, destination: number) => {
          const { ranges } = results.get(self);
          if (group(args) >= ranges.length)
            throw new Error("NSTextCheckingResult index outside its ranges");
          writeRange(ctx, destination, ranges[group(args)]);
        },
        { stret: true as const },
      ),
    );
  method(RESULT, false, "numberOfRanges", (self) => results.get(self).ranges.length);
  method(RESULT, false, "resultType", (self) => results.get(self).type);
  method(RESULT, false, "duration", (self) => doubleBits(results.get(self).duration));
  for (const name of ObjectProperty)
    method(RESULT, false, name, (self) => results.get(self).objects[name] ?? 0);
  method(RESULT, false, "resultByAdjustingRangesWithOffset:", (self, args) => {
    const { type, ranges, objects, duration } = results.get(self);
    const offset = signed(args(Argument.First));
    return results.create(
      type,
      ranges.map((range) => (range ? [range[0] + offset, range[1]] : range)),
      objects,
      duration,
    );
  });
  method(RESULT, false, "copy", ctx.retain);
  method(RESULT, false, "dealloc", (self) => results.destroy(self));
}
