import { Argument } from "../../objc/host";
import { stringHash } from "../content-hash";
import type { FoundationContext } from "../host/types";
import { scopeFor } from "./evaluation";
import { installExpressions } from "./expression-bindings";
import { arrayArguments, listArguments, parsedFormat, variadicArguments } from "./format-arguments";
import { ask, askObject, invalid } from "./guest-calls";
import { BOOL_MASK, PredicateClass, PredicateObjects } from "./objects";
import { installPredicateParts } from "./part-bindings";
import { parsePredicate } from "./syntax";
import type { FormatArguments } from "./tokens";

const { Base } = PredicateClass;

export function installPredicates(ctx: FoundationContext): PredicateObjects {
  ctx.hostClass(Base, "NSObject");
  ctx.hostClass(PredicateClass.Comparison, Base);
  ctx.hostClass(PredicateClass.Compound, Base);
  ctx.hostClass(PredicateClass.Expression, "NSObject");
  const objects = new PredicateObjects(ctx);
  installConstruction(objects);
  installEvaluation(objects);
  installPredicateParts(objects);
  installExpressions(objects);
  for (const className of [Base, PredicateClass.Expression]) installObject(objects, className);
  installFiltering(objects);
  return objects;
}
function installConstruction(objects: PredicateObjects): void {
  const { ctx } = objects;
  const fromFormat = (format: number, args: FormatArguments) =>
    objects.predicate(parsedFormat(ctx, parsePredicate, format, args));
  objects.method(Base, true, "predicateWithFormat:", (_cls, args) =>
    fromFormat(args(Argument.First), variadicArguments(ctx, args)),
  );
  objects.method(Base, true, "predicateWithFormat:arguments:", (_cls, args) =>
    fromFormat(args(Argument.First), listArguments(ctx, args(Argument.Second))),
  );
  objects.method(Base, true, "predicateWithFormat:argumentArray:", (_cls, args) =>
    fromFormat(args(Argument.First), arrayArguments(ctx, args(Argument.Second))),
  );
  objects.method(Base, true, "predicateWithValue:", (_cls, args) =>
    objects.predicate({
      kind: "constant",
      value: Boolean(args(Argument.First) & BOOL_MASK),
    }),
  );
  objects.method(Base, true, "predicateWithBlock:", async (_cls, args) => {
    const block = ctx.autorelease(await askObject(ctx, args(Argument.First), "copy"));
    return objects.predicate({ kind: "test", pointer: block });
  });
}
function installEvaluation(objects: PredicateObjects): void {
  const { ctx } = objects;
  const nodeOf = (self: number) => {
    const node = objects.nodeOf(self);
    if (!node) throw invalid(`${ctx.h.description(self)} does not implement its evaluation`);
    return node;
  };
  objects.method(Base, false, "evaluateWithObject:", async (self, args) =>
    Number(await objects.evaluator.matches(nodeOf(self), scopeFor(ctx, args(Argument.First), 0))),
  );
  objects.method(Base, false, "evaluateWithObject:substitutionVariables:", async (self, args) => {
    const [object, variables] = [args(Argument.First), args(Argument.Second)],
      node = objects.nodeOf(self);
    if (!node) return ask(ctx, self, "evaluateWithObject:", [object]);
    return Number(await objects.evaluator.matches(node, scopeFor(ctx, object, variables)));
  });
  objects.method(Base, false, "predicateWithSubstitutionVariables:", (self, args) => {
    const { variables } = scopeFor(ctx, 0, args(Argument.First));
    return objects.predicate(objects.substituted(nodeOf(self), variables));
  });
  objects.method(Base, false, "predicateFormat", async (self) =>
    ctx.string(await objects.writer.predicate(nodeOf(self))),
  );
}
/** What NSPredicate and NSExpression share as objects; equal ones have the same format. */
function installObject(objects: PredicateObjects, className: string): void {
  const { ctx } = objects;
  const format = async (self: number) => ctx.text(await askObject(ctx, self, "predicateFormat"));
  objects.method(className, false, "description", (self) => ask(ctx, self, "predicateFormat"));
  objects.method(className, false, "isEqual:", async (self, args) => {
    const other = args(Argument.First);
    if (self === other) return 1;
    if (!other || !ctx.isKind(other, className)) return 0;
    return Number((await format(self)) === (await format(other)));
  });
  objects.method(className, false, "hash", async (self) => stringHash(await format(self)));
  ctx.method(className, false, "copy", ctx.retain);
  /** Evaluation is only ever blocked in securely decoded objects, which Retrove does not create. */
  ctx.method(className, false, "allowEvaluation", () => undefined);
  ctx.method(className, false, "dealloc", (self) => objects.forget(self));
}
function installFiltering(objects: PredicateObjects): void {
  const { ctx } = objects,
    { items } = ctx;
  const accepts = async (predicate: number, object: number): Promise<boolean> => {
    if (!predicate) throw invalid("nil predicate is invalid");
    return (Number(await ask(ctx, predicate, "evaluateWithObject:", [object])) & BOOL_MASK) !== 0;
  };
  const filtered = async (self: number, predicate: number): Promise<number[]> => {
    const kept: number[] = [];
    for (const object of [...items(self)]) if (await accepts(predicate, object)) kept.push(object);
    return kept;
  };
  objects.method("NSArray", false, "filteredArrayUsingPredicate:", async (self, args) =>
    ctx.autorelease(ctx.array(await filtered(self, args(Argument.First)))),
  );
  objects.method("NSSet", false, "filteredSetUsingPredicate:", async (self, args) => {
    const kept = await filtered(self, args(Argument.First)),
      set = ctx.autorelease(ctx.alloc(ctx.h.classPointer("NSSet")));
    items(set).push(...kept.map(ctx.retain));
    return set;
  });
  objects.method("NSMutableArray", false, "filterUsingPredicate:", async (self, args) => {
    for (const object of [...items(self)])
      if (!(await accepts(args(Argument.First), object))) {
        items(self).splice(items(self).indexOf(object), 1);
        await ctx.release(object);
      }
  });
}
