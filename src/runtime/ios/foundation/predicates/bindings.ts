import { ExceptionName, GuestRaise } from "../exceptions";
import { doubleFromBits } from "../../abi/scalars";
import { Argument, type GuestArguments } from "../../objc/host";
import { invokeBlock } from "../collections/members";
import type { FoundationContext } from "../host/types";
import { PredicateEvaluator } from "./evaluation";
import { parsePredicate, type Expression, type FormatArguments } from "./syntax";

const PREDICATE = "NSPredicate";
const COMPOUND = "NSCompoundPredicate";
const BOOL_MASK = 0xff;
const WORD_BITS = 32n;
interface Predicate {
  /** Predicates built from guest blocks or subpredicates have no parsed format. */
  readonly test: (object: number) => Promise<boolean>;
  readonly held: readonly number[];
}

/** Reads the variadic arguments after the format string. */
function variadicArguments(
  ctx: FoundationContext,
  args: GuestArguments,
  held: number[],
): FormatArguments {
  let next = 1;
  const object = (): number => {
    const value = args(next++);
    if (value) held.push(ctx.retain(value));
    return value;
  };
  return {
    object,
    keyPath: () => ctx.text(args(next++)),
    number: (conversion) => {
      const low = args(next++);
      if (/[feg]$/iu.test(conversion)) return doubleFromBits(low, args(next++));
      const unsigned = /[ux]$/u.test(conversion);
      if (/^(?:ll|q)/u.test(conversion)) {
        const wide = (BigInt(args(next++) >>> 0) << WORD_BITS) | BigInt(low >>> 0);
        return unsigned ? wide : BigInt.asIntN(Number(WORD_BITS + WORD_BITS), wide);
      }
      return unsigned ? low >>> 0 : low | 0;
    },
  };
}
/** Reads an NSArray passed to predicateWithFormat:argumentArray:. */
function arrayArguments(ctx: FoundationContext, array: number, held: number[]): FormatArguments {
  const values = array ? [...ctx.items(array)] : [];
  const object = (): number => {
    const value = values.shift();
    if (value === undefined)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "NSPredicate format has too few arguments",
      );
    held.push(ctx.retain(value));
    return value;
  };
  return {
    object,
    keyPath: () => ctx.text(object()),
    number: () => Number(ctx.h.unbox(object())),
  };
}

export function installPredicates(ctx: FoundationContext): void {
  const { method, items } = ctx;
  ctx.hostClass(PREDICATE, "NSObject");
  ctx.hostClass(COMPOUND, PREDICATE);
  const predicates = new Map<number, Predicate>();
  const evaluator = new PredicateEvaluator(ctx);
  const create = (cls: number, predicate: Predicate): number => {
    const pointer = ctx.alloc(cls);
    predicates.set(pointer, predicate);
    return ctx.autorelease(pointer);
  };
  const fromExpression = (cls: number, expression: Expression, held: readonly number[] = []) =>
    create(cls, { held, test: (object) => evaluator.matches(expression, object) });
  const accepts = async (self: number, object: number): Promise<boolean> =>
    Boolean(Number(await ctx.send(self, "evaluateWithObject:", [object])) & BOOL_MASK);
  method(PREDICATE, true, "predicateWithFormat:", (cls, args) => {
    const held: number[] = [];
    const format = ctx.text(args(Argument.First));
    return fromExpression(cls, parsePredicate(format, variadicArguments(ctx, args, held)), held);
  });
  method(PREDICATE, true, "predicateWithFormat:argumentArray:", (cls, args) => {
    const held: number[] = [];
    const source = arrayArguments(ctx, args(Argument.Second), held);
    return fromExpression(cls, parsePredicate(ctx.text(args(Argument.First)), source), held);
  });
  method(PREDICATE, true, "predicateWithValue:", (cls, args) =>
    fromExpression(cls, { kind: "constant", value: Boolean(args(Argument.First) & BOOL_MASK) }),
  );
  method(PREDICATE, true, "predicateWithBlock:", async (cls, args) => {
    const block = Number(await ctx.send(args(Argument.First), "copy"));
    return create(cls, {
      held: [block],
      test: async (object) =>
        Boolean(Number(await invokeBlock(ctx, block, [object, 0])) & BOOL_MASK),
    });
  });
  method(PREDICATE, false, "evaluateWithObject:", async (self, args) => {
    const predicate = predicates.get(self);
    if (!predicate) throw new Error("NSPredicate is not initialized.");
    return Number(await predicate.test(args(Argument.First)));
  });
  method(PREDICATE, false, "copy", ctx.retain);
  method(PREDICATE, false, "dealloc", async (self) => {
    const predicate = predicates.get(self);
    predicates.delete(self);
    for (const object of predicate?.held ?? []) await ctx.release(object);
    ctx.destroy(self);
  });
  installCompounds(ctx, create, accepts);
  installFiltering(ctx, accepts);
  method("NSMutableArray", false, "filterUsingPredicate:", async (self, args) => {
    for (const object of [...items(self)])
      if (!(await accepts(args(Argument.First), object))) {
        items(self).splice(items(self).indexOf(object), 1);
        await ctx.release(object);
      }
  });
}
type Accepts = (predicate: number, object: number) => Promise<boolean>;

function installCompounds(
  ctx: FoundationContext,
  create: (cls: number, predicate: Predicate) => number,
  accepts: Accepts,
): void {
  for (const [selector, decisive] of [
    ["andPredicateWithSubpredicates:", false],
    ["orPredicateWithSubpredicates:", true],
  ] as const)
    ctx.method(COMPOUND, true, selector, (cls, args) => {
      const held = ctx.items(args(Argument.First)).map(ctx.retain);
      return create(cls, {
        held,
        test: async (object) => {
          for (const child of held)
            if ((await accepts(child, object)) === decisive) return decisive;
          return !decisive;
        },
      });
    });
  ctx.method(COMPOUND, true, "notPredicateWithSubpredicate:", (cls, args) => {
    const child = ctx.retain(args(Argument.First));
    return create(cls, { held: [child], test: async (object) => !(await accepts(child, object)) });
  });
}
function installFiltering(ctx: FoundationContext, accepts: Accepts): void {
  const { method, items } = ctx;
  const filtered = async (self: number, predicate: number): Promise<number[]> => {
    const kept: number[] = [];
    for (const object of [...items(self)]) if (await accepts(predicate, object)) kept.push(object);
    return kept;
  };
  method("NSArray", false, "filteredArrayUsingPredicate:", async (self, args) =>
    ctx.autorelease(ctx.array(await filtered(self, args(Argument.First)))),
  );
  method("NSSet", false, "filteredSetUsingPredicate:", async (self, args) => {
    const set = ctx.autorelease(ctx.alloc(ctx.h.classPointer("NSSet")));
    items(set).push(...(await filtered(self, args(Argument.First))).map(ctx.retain));
    return set;
  });
}
