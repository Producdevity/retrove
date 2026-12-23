import { readString } from "../../../memory/guest-memory";
import { Argument } from "../../objc/host";
import { invalid } from "./guest-calls";
import { PredicateClass, type PredicateObjects } from "./objects";
import {
  Option,
  type Comparison,
  type CompareExpression,
  type Expression,
  type Quantifier,
} from "./nodes";

import {
  comparisonOf,
  CompoundType,
  compoundOf,
  CUSTOM_SELECTOR,
  isModifier,
  modifierOf,
  OperatorType,
  quantifierOf,
} from "./operator-types";

const { Comparison: COMPARISON, Compound: COMPOUND } = PredicateClass;
const ALL_OPTIONS = Option.Case | Option.Diacritic | Option.Normalized | Option.Locale;

function quantifierFor(modifier: number): Quantifier | undefined {
  if (isModifier(modifier)) return quantifierOf(modifier);
  throw invalid(`Bad comparison predicate modifier ${modifier}`);
}
function operatorFor(type: number): Comparison {
  const operator = comparisonOf(type);
  if (!operator) throw invalid(`Bad predicate operator type ${type}`);
  return operator;
}

export function installPredicateParts(objects: PredicateObjects): void {
  installComparisons(objects);
  installCompounds(objects);
}
function installComparisons(objects: PredicateObjects): void {
  const { ctx } = objects;
  const sides = (left: number, right: number) => {
    if (!left || !right) throw invalid("A comparison predicate needs two expressions");
    return { left: objects.operandOf(left), right: objects.operandOf(right) };
  };
  /** Each constructor exists as an initializer and as a class method. */
  const construct = (suffix: string, node: (args: (index: number) => number) => Expression) => {
    objects.method(COMPARISON, false, `initWith${suffix}`, (self, args) =>
      objects.setPredicate(self, node(args)),
    );
    objects.method(COMPARISON, true, `predicateWith${suffix}`, (cls, args) =>
      objects.predicate(node(args), cls),
    );
  };
  construct("LeftExpression:rightExpression:modifier:type:options:", (args) => ({
    kind: "compare",
    ...sides(args(Argument.First), args(Argument.Second)),
    quantifier: quantifierFor(args(Argument.Third)),
    operator: operatorFor(args(Argument.Fourth)),
    options: args(Argument.Fifth) & ALL_OPTIONS,
  }));
  construct("LeftExpression:rightExpression:customSelector:", (args) => ({
    kind: "compare",
    ...sides(args(Argument.First), args(Argument.Second)),
    operator: { selector: readString(ctx.cpu, args(Argument.Third)) },
    options: 0,
  }));
  const accessor = (selector: string, read: (node: CompareExpression) => number) =>
    objects.method(COMPARISON, false, selector, (self) => {
      const node = objects.nodeOf(self);
      if (node?.kind !== "compare") throw invalid("The comparison predicate is not initialized");
      return read(node);
    });
  accessor("leftExpression", (node) => objects.expression(node.left));
  accessor("rightExpression", (node) => objects.expression(node.right));
  accessor("options", (node) => node.options);
  accessor("predicateOperatorType", ({ operator }) =>
    typeof operator === "object" ? CUSTOM_SELECTOR : OperatorType[operator],
  );
  accessor("customSelector", ({ operator }) =>
    typeof operator === "object" ? ctx.selector(operator.selector) : 0,
  );
  accessor("comparisonPredicateModifier", ({ quantifier }) => modifierOf(quantifier));
}
function installCompounds(objects: PredicateObjects): void {
  const { ctx } = objects;
  const compound = (type: number, predicates: readonly number[]): Expression => {
    const children = predicates.map((pointer): Expression => ({ kind: "guest", pointer })),
      node = compoundOf(type, children);
    if (node) return node;
    throw invalid(
      type === CompoundType.Not
        ? "A NOT predicate has one subpredicate"
        : `Bad compound predicate type ${type}`,
    );
  };
  const listed = (array: number) => (array ? ctx.items(array) : []);
  objects.method(COMPOUND, false, "initWithType:subpredicates:", (self, args) =>
    objects.setPredicate(self, compound(args(Argument.First), listed(args(Argument.Second)))),
  );
  for (const [selector, type] of [
    ["andPredicateWithSubpredicates:", CompoundType.And],
    ["orPredicateWithSubpredicates:", CompoundType.Or],
  ] as const)
    objects.method(COMPOUND, true, selector, (cls, args) =>
      objects.predicate(compound(type, listed(args(Argument.First))), cls),
    );
  objects.method(COMPOUND, true, "notPredicateWithSubpredicate:", (cls, args) => {
    const child = args(Argument.First);
    if (!child) throw invalid("nil predicate is invalid");
    return objects.predicate(compound(CompoundType.Not, [child]), cls);
  });
  objects.method(COMPOUND, false, "compoundPredicateType", (self) => {
    const kind = objects.nodeOf(self)?.kind;
    if (kind === "not") return CompoundType.Not;
    return kind === "or" ? CompoundType.Or : CompoundType.And;
  });
  objects.method(COMPOUND, false, "subpredicates", (self) => {
    const node = objects.nodeOf(self),
      children =
        node?.kind === "not"
          ? [node.child]
          : node?.kind === "and" || node?.kind === "or"
            ? node.children
            : [];
    return ctx.autorelease(ctx.array(children.map((child) => objects.predicate(child))));
  });
}
